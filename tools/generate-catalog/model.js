/**
 * Catalog model: everything the pages show, read from events/ and computed once.
 *
 * Rendering takes this model and nothing else, so the HTML can change without touching how
 * fields, diffs and examples are worked out.
 */

const fs = require('fs');
const path = require('path');
const {
  eventSourceFor,
  eventTypeFor,
  findAllSchemas,
  loadJsonFile
} = require('../validate-schema-helpers');
const { describeSchemaFields, unsupportedRootKeywords } = require('./fields');
const { diffSchemas } = require('./diff');
const {
  consumerClassName,
  consumerExample,
  contractExample,
  envelopeExample,
  headersExample
} = require('./snippets');

/**
 * Example files next to a schema. Missing examples/ is an empty list.
 * @param {string} versionDir
 * @returns {string[]}
 */
function listExamples(versionDir) {
  const examplesDir = path.join(versionDir, 'examples');
  if (!fs.existsSync(examplesDir)) {
    return [];
  }

  return fs.readdirSync(examplesDir, { withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => entry.name)
    .sort();
}

/**
 * @param {string} version vN
 * @returns {number}
 */
function versionNumber(version) {
  return Number(String(version).replace(/^v/, ''));
}

/**
 * The envelope and header text for each JSON example of a version.
 * @param {object} version
 * @param {string[]} examplePaths
 * @returns {{ name: string, data: string, envelope: string, headers: string }[]}
 */
function buildExamples(version, examplePaths) {
  return examplePaths
    .filter(examplePath => examplePath.endsWith('.json'))
    .map(examplePath => {
      const data = loadJsonFile(examplePath);
      const { envelope, json } = envelopeExample(version, data);
      return {
        name: path.basename(examplePath),
        data: JSON.stringify(data, null, 2),
        envelope: json,
        headers: headersExample(envelope)
      };
    });
}

/**
 * One record per production schema version. Status is kept as published.
 * @param {string} eventsDir
 * @returns {object[]}
 */
function collectVersions(eventsDir) {
  const resolvedEvents = path.resolve(eventsDir);
  if (!fs.existsSync(resolvedEvents)) {
    throw new Error(`Events directory not found: ${resolvedEvents}`);
  }

  return findAllSchemas(resolvedEvents).map(schemaPath => {
    const versionDir = path.dirname(schemaPath);
    const metadata = loadJsonFile(path.join(versionDir, 'metadata.json'));
    const schema = loadJsonFile(schemaPath);
    const examplePaths = listExamples(versionDir).map(name => path.join(versionDir, 'examples', name));

    const version = {
      domain: metadata.domain,
      eventName: metadata.eventName,
      version: metadata.version,
      status: metadata.status,
      owner: metadata.owner,
      consumers: Array.isArray(metadata.consumers) ? metadata.consumers : [],
      deprecatedAt: metadata.deprecatedAt || '',
      sunsetDate: metadata.sunsetDate || '',
      introducedIn: metadata.introducedIn || '',
      notes: metadata.notes || '',
      schemaPath,
      schema,
      examples: examplePaths
    };

    version.description = typeof schema.description === 'string' ? schema.description : '';
    version.type = eventTypeFor(version);
    version.source = eventSourceFor(version.owner);
    version.fields = describeSchemaFields(schema);
    version.unsupportedKeywords = unsupportedRootKeywords(schema);
    version.envelopeExamples = buildExamples(version, examplePaths);

    try {
      const contract = contractExample(schema, version.domain, version.version);
      version.contractCode = contract.code;
      version.consumerCode = consumerExample(contract.contract);
      version.consumerClassName = consumerClassName(contract.contract);
    } catch (err) {
      throw new Error(`Cannot render C# for ${schemaPath}: ${err.message}`);
    }

    return version;
  });
}

/**
 * Group versions by domain, then event name. Versions stay in numeric order, and each version
 * knows the one before it and carries the field diff from it.
 * @param {object[]} versions
 * @returns {{ domain: string, events: { domain: string, eventName: string, versions: object[] }[] }[]}
 */
function groupVersions(versions) {
  const events = new Map();

  for (const version of versions) {
    const key = `${version.domain}\0${version.eventName}`;
    if (!events.has(key)) {
      events.set(key, { domain: version.domain, eventName: version.eventName, versions: [] });
    }
    events.get(key).versions.push(version);
  }

  const sortedEvents = [...events.values()].sort((left, right) => {
    return left.domain.localeCompare(right.domain)
      || left.eventName.localeCompare(right.eventName);
  });

  for (const event of sortedEvents) {
    event.versions.sort((left, right) => versionNumber(left.version) - versionNumber(right.version));
    event.versions.forEach((version, index) => {
      const previous = index > 0 ? event.versions[index - 1] : null;
      version.previousVersion = previous ? previous.version : '';
      version.diff = previous ? diffSchemas(previous.schema, version.schema, version.schemaPath) : null;
      version.siblings = event.versions.map(sibling => ({
        version: sibling.version,
        status: sibling.status
      }));
    });
  }

  const domains = [];
  for (const event of sortedEvents) {
    let domain = domains.find(item => item.domain === event.domain);
    if (!domain) {
      domain = { domain: event.domain, events: [] };
      domains.push(domain);
    }
    domain.events.push(event);
  }

  return domains;
}

/**
 * @param {string} eventsDir
 * @returns {ReturnType<typeof groupVersions>}
 */
function buildCatalogModel(eventsDir) {
  return groupVersions(collectVersions(eventsDir));
}

module.exports = {
  buildCatalogModel,
  collectVersions,
  groupVersions
};
