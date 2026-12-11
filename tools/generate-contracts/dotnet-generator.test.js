const fs = require('fs');
const os = require('os');
const path = require('path');
const { eventsDirectory, findAllSchemas, loadJsonFile, parseEventPath } = require('../validate-schema-helpers');
const { toCSharpNamespace } = require('./type-mapper');
const { DEFAULT_NAMESPACE, DEFAULT_PACKAGE_VERSION } = require('./defaults');
const {
  assertProjectInsideOutput,
  clearGeneratedSources,
  contractOutputPath,
  generateAllContracts,
  generateContract,
  generatedProject
} = require('./dotnet-generator');

const repoRoot = path.join(__dirname, '..', '..');
const orderCreatedV1 = path.join(repoRoot, 'events', 'orders', 'OrderCreated', 'v1', 'schema.json');
const orderCreatedV2 = path.join(repoRoot, 'events', 'orders', 'OrderCreated', 'v2', 'schema.json');

/** @type {string[]} */
const tempDirs = [];

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempOutputDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contracts-'));
  tempDirs.push(dir);
  return dir;
}

test('each schema version maps to its own output file', () => {
  const { projectDir } = generatedProject(path.join('generated'), {});
  const outputPaths = findAllSchemas(eventsDirectory()).map(schemaPath => {
    const schema = loadJsonFile(schemaPath);
    const { domain, version } = parseEventPath(schemaPath);
    return path.resolve(contractOutputPath(projectDir, {
      domain,
      className: schema.title,
      version
    })).toLowerCase();
  });

  expect(outputPaths.length).toBeGreaterThan(1);
  expect(new Set(outputPaths).size).toBe(outputPaths.length);

  const orderCreated = outputPaths.filter(outputPath => outputPath.endsWith(
    `${path.sep}ordercreated.cs`.toLowerCase()
  ));
  expect(orderCreated).toHaveLength(2);
  expect(orderCreated.some(outputPath => outputPath.includes(`${path.sep}v1${path.sep}`))).toBe(true);
  expect(orderCreated.some(outputPath => outputPath.includes(`${path.sep}v2${path.sep}`))).toBe(true);
});

test('OrderCreated v1 and v2 generate distinct compiling types', () => {
  const outputDir = tempOutputDir();
  const v1 = generateContract(orderCreatedV1, outputDir, { version: '9.9.9' });
  const v2 = generateContract(orderCreatedV2, outputDir, { version: '9.9.9' });

  expect(v1.success).toBe(true);
  expect(v2.success).toBe(true);
  expect(path.resolve(v1.outputPath).toLowerCase())
    .not.toBe(path.resolve(v2.outputPath).toLowerCase());
  expect(v1.namespace).toBe(`${DEFAULT_NAMESPACE}.Orders.V1`);
  expect(v2.namespace).toBe(`${DEFAULT_NAMESPACE}.Orders.V2`);
  expect(v1.version).toBe('v1');
  expect(v2.version).toBe('v2');

  const v1Code = fs.readFileSync(v1.outputPath, 'utf8');
  const v2Code = fs.readFileSync(v2.outputPath, 'utf8');
  expect(v1Code).toContain(`namespace ${DEFAULT_NAMESPACE}.Orders.V1;`);
  expect(v2Code).toContain(`namespace ${DEFAULT_NAMESPACE}.Orders.V2;`);
  expect(v1Code).toContain('public record OrderCreated(');
  expect(v2Code).toContain('public record OrderCreated(');
  expect(v1Code).not.toContain('ShippingAddress');
  expect(v2Code).toContain('OrderCreatedShippingAddress? ShippingAddress');
  expect(fs.existsSync(v1.outputPath)).toBe(true);
  expect(fs.existsSync(v2.outputPath)).toBe(true);
});

test('a custom base namespace still keeps the schema version', () => {
  expect(toCSharpNamespace('orders', DEFAULT_NAMESPACE, 'v1')).toBe(`${DEFAULT_NAMESPACE}.Orders.V1`);
  expect(toCSharpNamespace('orders', DEFAULT_NAMESPACE, 'v2')).toBe(`${DEFAULT_NAMESPACE}.Orders.V2`);
  expect(toCSharpNamespace('billing', 'Acme.Events', 'v1')).toBe('Acme.Events.Billing.V1');

  const outputDir = tempOutputDir();
  const result = generateContract(orderCreatedV1, outputDir, { namespace: 'Acme.Events' });
  expect(result.success).toBe(true);
  expect(result.namespace).toBe('Acme.Events.Orders.V1');
  expect(result.outputPath).toContain(path.join('Acme.Events', 'Orders', 'V1', 'OrderCreated.cs'));
});

test('clearGeneratedSources removes only version folders', () => {
  const projectDir = path.join(tempOutputDir(), DEFAULT_NAMESPACE);
  const generated = path.join(projectDir, 'Orders', 'V1', 'OrderCreated.cs');
  const handwritten = path.join(projectDir, 'Orders', 'Notes.cs');
  const binFile = path.join(projectDir, 'bin', 'Debug', `${DEFAULT_NAMESPACE}.dll`);
  fs.mkdirSync(path.dirname(generated), { recursive: true });
  fs.mkdirSync(path.dirname(binFile), { recursive: true });
  fs.writeFileSync(generated, 'generated');
  fs.writeFileSync(handwritten, 'hand written');
  fs.writeFileSync(binFile, 'dll');
  fs.writeFileSync(path.join(projectDir, `${DEFAULT_NAMESPACE}.csproj`), '<Project />');

  clearGeneratedSources(projectDir);

  expect(fs.existsSync(generated)).toBe(false);
  expect(fs.existsSync(path.join(projectDir, 'Orders', 'V1'))).toBe(false);
  expect(fs.readFileSync(handwritten, 'utf8')).toBe('hand written');
  expect(fs.existsSync(binFile)).toBe(true);
  expect(fs.existsSync(path.join(projectDir, `${DEFAULT_NAMESPACE}.csproj`))).toBe(true);
});

test('the project folder must sit strictly inside the output folder', () => {
  const outputDir = tempOutputDir();
  expect(() => assertProjectInsideOutput(outputDir, outputDir)).toThrow(/strictly inside/);
  expect(() => assertProjectInsideOutput(outputDir, path.resolve(outputDir, '..', 'sibling')))
    .toThrow(/strictly inside/);
  expect(() => assertProjectInsideOutput(outputDir, path.join(outputDir, DEFAULT_NAMESPACE)))
    .not.toThrow();
});

test('a namespace that escapes the output folder is refused', () => {
  const outputDir = tempOutputDir();
  const outsideName = `sibling-${path.basename(outputDir)}`;
  const outside = path.resolve(outputDir, '..', outsideName);
  const outsideContract = path.join(outside, 'Orders', 'V1', 'keep.cs');
  const insideContract = path.join(outputDir, 'Orders', 'V1', 'secret.cs');
  fs.mkdirSync(path.dirname(outsideContract), { recursive: true });
  fs.mkdirSync(path.dirname(insideContract), { recursive: true });
  tempDirs.push(outside);
  fs.writeFileSync(outsideContract, 'keep');
  fs.writeFileSync(insideContract, 'secret');

  for (const namespace of [`../${outsideName}`, '.', 'Acme/Events', 'Acme..Events', '..']) {
    expect(() => generateAllContracts(outputDir, { namespace, build: false }))
      .toThrow(/identifier|strictly inside/);
  }

  expect(fs.readFileSync(outsideContract, 'utf8')).toBe('keep');
  expect(fs.readFileSync(insideContract, 'utf8')).toBe('secret');
});

test('regeneration keeps hand-written files and writes both OrderCreated versions', () => {
  const outputDir = tempOutputDir();
  const projectDir = path.join(outputDir, DEFAULT_NAMESPACE);
  const handwritten = path.join(projectDir, 'Orders', 'Notes.cs');
  fs.mkdirSync(path.dirname(handwritten), { recursive: true });
  fs.writeFileSync(handwritten, 'hand written');

  const ok = generateAllContracts(outputDir, { build: false });

  expect(ok).toBe(true);
  expect(fs.readFileSync(handwritten, 'utf8')).toBe('hand written');
  expect(fs.readFileSync(path.join(projectDir, `${DEFAULT_NAMESPACE}.csproj`), 'utf8'))
    .toContain(`<Version>${DEFAULT_PACKAGE_VERSION}</Version>`);
  expect(fs.existsSync(path.join(projectDir, 'Orders', 'V1', 'OrderCreated.cs'))).toBe(true);
  expect(fs.existsSync(path.join(projectDir, 'Orders', 'V2', 'OrderCreated.cs'))).toBe(true);
});

test('generateAllContracts fails when two schemas map to the same file', () => {
  const root = tempOutputDir();
  const outputDir = tempOutputDir();
  const first = path.join(root, 'events', 'orders', 'OrderCreated', 'v1', 'schema.json');
  const second = path.join(root, 'events', 'orders', 'OrderAlias', 'v1', 'schema.json');
  fs.mkdirSync(path.dirname(first), { recursive: true });
  fs.mkdirSync(path.dirname(second), { recursive: true });
  fs.writeFileSync(first, JSON.stringify({
    title: 'OrderCreated',
    description: 'First schema.',
    type: 'object',
    properties: {
      orderId: { type: 'string', description: 'Order id.' }
    },
    required: ['orderId']
  }));
  fs.writeFileSync(second, JSON.stringify({
    title: 'OrderCreated',
    description: 'Second schema with the same title.',
    type: 'object',
    properties: {
      orderId: { type: 'string', description: 'Order id.' },
      nickname: { type: 'string', description: 'Extra name.' }
    },
    required: ['orderId']
  }));

  const ok = generateAllContracts(outputDir, { schemas: [first, second], build: false });
  const written = path.join(outputDir, DEFAULT_NAMESPACE, 'Orders', 'V1', 'OrderCreated.cs');

  expect(ok).toBe(false);
  expect(fs.existsSync(written)).toBe(true);
  expect(fs.readFileSync(written, 'utf8')).not.toContain('Nickname');
});

test('enum members include xml documentation', () => {
  const outputDir = tempOutputDir();
  const schemaDir = path.join(outputDir, 'events', 'catalog', 'ParcelNoted', 'v1');
  fs.mkdirSync(schemaDir, { recursive: true });
  const schemaPath = path.join(schemaDir, 'schema.json');
  fs.writeFileSync(schemaPath, JSON.stringify({
    title: 'ParcelNoted',
    description: 'A parcel was noted.',
    type: 'object',
    properties: {
      reason: {
        type: 'string',
        description: 'Why the parcel was noted.',
        enum: ['late', 'damaged']
      }
    },
    required: ['reason']
  }));

  const result = generateContract(schemaPath, outputDir, {});
  expect(result.success).toBe(true);

  const code = fs.readFileSync(result.outputPath, 'utf8');
  expect(code).toContain('/// Schema value late.');
  expect(code).toContain('/// Unset value.');
});

test('a second write to the same output path is rejected', () => {
  const outputDir = tempOutputDir();
  const writtenPaths = new Map();
  const first = generateContract(orderCreatedV1, outputDir, {}, writtenPaths);
  expect(first.success).toBe(true);

  writtenPaths.set(path.resolve(first.outputPath).toLowerCase(), orderCreatedV2);
  const blocked = generateContract(orderCreatedV1, outputDir, {}, writtenPaths);
  expect(blocked.success).toBe(false);
  expect(blocked.errors.join('\n')).toContain('same output file');

  const code = fs.readFileSync(first.outputPath, 'utf8');
  expect(code).toContain(`namespace ${DEFAULT_NAMESPACE}.Orders.V1;`);
  expect(code).not.toContain('ShippingAddress');
});

test('every contract carries its CloudEvents type, taken from its folder', () => {
  const outputDir = tempOutputDir();
  const v1 = generateContract(orderCreatedV1, outputDir, {});
  const v2 = generateContract(orderCreatedV2, outputDir, {});

  const v1Code = fs.readFileSync(v1.outputPath, 'utf8');
  const v2Code = fs.readFileSync(v2.outputPath, 'utf8');
  expect(v1Code).toMatch(/\[EventType\("orders\.OrderCreated\.v1"\)\]\r?\npublic record OrderCreated\(/);
  expect(v2Code).toMatch(/\[EventType\("orders\.OrderCreated\.v2"\)\]\r?\npublic record OrderCreated\(/);
});

test('the generated types are the same ones the envelope convention names', () => {
  const outputDir = tempOutputDir();
  const projectDir = path.join(outputDir, DEFAULT_NAMESPACE);

  expect(generateAllContracts(outputDir, { build: false })).toBe(true);

  const attribute = fs.readFileSync(path.join(projectDir, 'EventTypeAttribute.cs'), 'utf8');
  const headers = fs.readFileSync(path.join(projectDir, 'CloudEventsHeaders.cs'), 'utf8');
  const envelope = fs.readFileSync(path.join(projectDir, 'EventEnvelope.cs'), 'utf8');

  for (const code of [attribute, headers, envelope]) {
    expect(code).toContain(`namespace ${DEFAULT_NAMESPACE};`);
  }
  expect(headers).toContain('public const string Prefix = "cloudEvents_";');
  expect(headers).toContain('CorrelationId = Prefix + "correlationid"');
  expect(headers).toContain('TraceParent = Prefix + "traceparent"');
  expect(envelope).toContain('[property: JsonPropertyName("specversion")]');
  expect(envelope).toContain('[JsonPropertyName("correlationid")]');
});

test('a custom base namespace puts the shared types in that namespace', () => {
  const outputDir = tempOutputDir();
  const projectDir = path.join(outputDir, 'Acme.Events');

  expect(generateAllContracts(outputDir, { namespace: 'Acme.Events', build: false })).toBe(true);

  expect(fs.readFileSync(path.join(projectDir, 'EventTypeAttribute.cs'), 'utf8'))
    .toContain('namespace Acme.Events;');
  expect(fs.readFileSync(path.join(projectDir, 'Orders', 'V1', 'OrderCreated.cs'), 'utf8'))
    .toContain('namespace Acme.Events.Orders.V1;');
});

test('the shared types survive regeneration', () => {
  const outputDir = tempOutputDir();
  const projectDir = path.join(outputDir, DEFAULT_NAMESPACE);

  expect(generateAllContracts(outputDir, { build: false })).toBe(true);
  fs.writeFileSync(path.join(projectDir, 'EventTypeAttribute.cs'), 'stale');
  expect(generateAllContracts(outputDir, { build: false })).toBe(true);

  expect(fs.readFileSync(path.join(projectDir, 'EventTypeAttribute.cs'), 'utf8')).toContain('class EventTypeAttribute');
});
