/**
 * Event Envelope Validation Tool
 *
 * The registry uses the CloudEvents 1.0 attributes as its envelope. On the wire they are
 * message headers and the body is the payload (conventions/envelope.md). The structured
 * form in envelope/v1/envelope.schema.json is for documentation and the event catalog.
 *
 * For every event version this tool wraps each file in examples/ in the structured envelope
 * and checks that:
 * - the envelope validates against envelope/v1/envelope.schema.json
 * - type is {domain}.{EventName}.{version} and matches the events/ folder path
 * - source is /services/{owner}, and the owner is in conventions/services.json
 * - data validates against the event's own schema.json
 *
 * Usage:
 *   node validate-envelope.js --all
 *   node validate-envelope.js <path-to-schema.json>
 */

const path = require('path');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');
const {
  loadJsonFile,
  fileExists,
  parseEventPath,
  eventTypeFor,
  eventSourceFor,
  repositoryRoot,
  registryRootForSchema,
  loadServices,
  findAllSchemas,
  findJsonFiles
} = require('./validate-schema-helpers');

const ENVELOPE_SCHEMA_RELATIVE_PATH = path.join('envelope', 'v1', 'envelope.schema.json');

/** Fixed attribute values so a generated example is the same on every run. */
const EXAMPLE_ATTRIBUTES = Object.freeze({
  id: '3f2b8c1e-7a4d-4e9b-9c6a-2d5e8f1a4b7c',
  time: '2026-03-05T22:15:31Z',
  correlationid: '9a1d4c7e-2b6f-4d3a-8e5c-1f7b0a3d6e92',
  traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
});

/**
 * Wrap a payload in the structured CloudEvents envelope.
 * Also used by the event catalog to show an example payload as it travels.
 * @param {{ domain: string, eventName: string, version: string, owner: string }} event
 * @param {object} data The event payload, for example examples/sample.json
 * @param {object} [overrides] Replaces an example attribute, for example { id }
 * @returns {object}
 */
function buildEnvelope(event, data, overrides = {}) {
  return {
    specversion: '1.0',
    id: EXAMPLE_ATTRIBUTES.id,
    source: eventSourceFor(event.owner),
    type: eventTypeFor(event),
    time: EXAMPLE_ATTRIBUTES.time,
    datacontenttype: 'application/json',
    correlationid: EXAMPLE_ATTRIBUTES.correlationid,
    traceparent: EXAMPLE_ATTRIBUTES.traceparent,
    ...overrides,
    data
  };
}

function createAjv() {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);
  return ajv;
}

/**
 * @param {string} [root]
 * @returns {import('ajv').ValidateFunction}
 */
function compileEnvelopeSchema(root = repositoryRoot()) {
  const schemaPath = path.join(root, ENVELOPE_SCHEMA_RELATIVE_PATH);
  if (!fileExists(schemaPath)) {
    throw new Error(`${ENVELOPE_SCHEMA_RELATIVE_PATH} is missing`);
  }
  return createAjv().compile(loadJsonFile(schemaPath));
}

/**
 * @param {import('ajv').ErrorObject[] | null | undefined} errors
 * @returns {string[]}
 */
function describeErrors(errors) {
  return (errors || []).map(error => `${error.instancePath || 'root'}: ${error.message}`);
}

/**
 * Check one event version. Problems are returned, not thrown.
 * @param {string} schemaPath Path to events/{domain}/{EventName}/{version}/schema.json
 * @param {{
 *   validateEnvelope: import('ajv').ValidateFunction,
 *   services?: ReturnType<typeof loadServices>
 * }} options
 * @returns {{ errors: string[], examples: number }}
 */
function validateEventEnvelope(schemaPath, options) {
  const errors = [];
  const { validateEnvelope } = options;
  const services = options.services || loadServices(registryRootForSchema(schemaPath));
  const versionDir = path.dirname(schemaPath);

  let pathInfo;
  let metadata;
  let eventSchema;
  try {
    pathInfo = parseEventPath(schemaPath);
    metadata = loadJsonFile(path.join(versionDir, 'metadata.json'));
    eventSchema = loadJsonFile(schemaPath);
  } catch (err) {
    return { errors: [err.message], examples: 0 };
  }

  const event = {
    domain: pathInfo.domain,
    eventName: pathInfo.eventName,
    version: pathInfo.version,
    owner: metadata.owner
  };

  if (metadata.domain !== pathInfo.domain
    || metadata.eventName !== pathInfo.eventName
    || metadata.version !== pathInfo.version) {
    errors.push(
      `metadata.json describes ${eventTypeFor(metadata)} but the folder is ${eventTypeFor(pathInfo)}, `
      + 'so type would not match the folder'
    );
  }

  if (services.errors.length === 0 && !services.names.has(metadata.owner)) {
    errors.push(
      `source would be ${eventSourceFor(metadata.owner)}, but "${metadata.owner}" is not in conventions/services.json`
    );
  }

  let validateData;
  try {
    validateData = createAjv().compile(eventSchema);
  } catch (err) {
    return { errors: [...errors, `Cannot compile schema.json: ${err.message}`], examples: 0 };
  }

  const exampleFiles = findJsonFiles(path.join(versionDir, 'examples'));
  for (const exampleFile of exampleFiles) {
    const name = path.basename(exampleFile);
    let data;
    try {
      data = loadJsonFile(exampleFile);
    } catch (err) {
      errors.push(`examples/${name}: ${err.message}`);
      continue;
    }

    const envelope = buildEnvelope(event, data);
    if (!validateEnvelope(envelope)) {
      describeErrors(validateEnvelope.errors)
        .filter(message => !message.startsWith('/data:'))
        .forEach(message => errors.push(`examples/${name} as an envelope, ${message}`));
    }

    if (!validateData(data)) {
      describeErrors(validateData.errors)
        .forEach(message => errors.push(`examples/${name} as data of ${envelope.type}, ${message}`));
    }
  }

  return { errors, examples: exampleFiles.length };
}

/**
 * Check every production event version.
 * @param {string} [root]
 * @returns {{ total: number, failed: { schema: string, errors: string[] }[], errors: string[] }}
 */
function validateAllEnvelopes(root = repositoryRoot()) {
  console.log('🔍 Validating event envelopes...\n');

  let validateEnvelope;
  try {
    validateEnvelope = compileEnvelopeSchema(root);
  } catch (err) {
    console.log(`❌ ${err.message}`);
    return { total: 0, failed: [], errors: [err.message] };
  }

  const services = loadServices(root);
  if (services.errors.length > 0) {
    console.log('⚠️  The services list is broken, so source owners were not checked. '
      + 'Run "node tools/validate-schema.js --check-services".\n');
  }

  const eventsDir = path.join(root, 'events');
  const schemas = fileExists(eventsDir) ? findAllSchemas(eventsDir) : [];
  const failed = [];

  for (const schemaPath of schemas) {
    const relative = path.relative(root, schemaPath);
    const { errors, examples } = validateEventEnvelope(schemaPath, { validateEnvelope, services });
    if (errors.length === 0) {
      console.log(`✅ ${relative} (${examples} example${examples === 1 ? '' : 's'})`);
    } else {
      console.log(`❌ ${relative}`);
      errors.forEach(message => console.log(`   - ${message}`));
      failed.push({ schema: relative, errors });
    }
  }

  console.log('\n' + '='.repeat(60));
  console.log('📊 Envelope Validation Summary');
  console.log('='.repeat(60));
  console.log(`Total event versions: ${schemas.length}`);
  console.log(`Valid: ${schemas.length - failed.length} ✅`);
  console.log(`Failed: ${failed.length} ❌`);

  return { total: schemas.length, failed, errors: [] };
}

if (require.main === module) {
  const args = process.argv.slice(2);

  if (args.includes('--all')) {
    const result = validateAllEnvelopes();
    process.exit(result.failed.length > 0 || result.errors.length > 0 || result.total === 0 ? 1 : 0);
  }

  if (args.length === 1 && !args[0].startsWith('--')) {
    const schemaPath = path.resolve(args[0]);
    if (!fileExists(schemaPath)) {
      console.log(`❌ File not found: ${schemaPath}`);
      process.exit(1);
    }

    const validateEnvelope = compileEnvelopeSchema(registryRootForSchema(schemaPath));
    const { errors } = validateEventEnvelope(schemaPath, { validateEnvelope });
    errors.forEach(message => console.log(`❌ ${message}`));
    if (errors.length === 0) {
      console.log('✅ Envelope is valid');
    }
    process.exit(errors.length > 0 ? 1 : 0);
  }

  console.log('');
  console.log('📋 Event Registry Envelope Validator');
  console.log('');
  console.log('Usage:');
  console.log('  node validate-envelope.js <path-to-schema.json>  Validate one event version');
  console.log('  node validate-envelope.js --all                  Validate all event versions');
  console.log('');
  process.exit(1);
}

module.exports = {
  EXAMPLE_ATTRIBUTES,
  buildEnvelope,
  compileEnvelopeSchema,
  validateEventEnvelope,
  validateAllEnvelopes
};
