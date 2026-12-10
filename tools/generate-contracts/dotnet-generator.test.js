const fs = require('fs');
const os = require('os');
const path = require('path');
const { eventsDirectory, findAllSchemas, loadJsonFile, parseEventPath } = require('../validate-schema-helpers');
const { toCSharpNamespace } = require('./type-mapper');
const {
  clearGeneratedSources,
  contractOutputPath,
  generateContract,
  generatedProject
} = require('./dotnet-generator');

const repoRoot = path.join(__dirname, '..', '..');
const orderCreatedV1 = path.join(repoRoot, 'events', 'orders', 'OrderCreated', 'v1', 'schema.json');
const orderCreatedV2 = path.join(repoRoot, 'events', 'orders', 'OrderCreated', 'v2', 'schema.json');

/** @type {string[]} */
const tempDirs = [];

afterEach(() => {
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
  expect(v1.namespace).toBe('EventContracts.Orders.V1');
  expect(v2.namespace).toBe('EventContracts.Orders.V2');
  expect(v1.version).toBe('v1');
  expect(v2.version).toBe('v2');

  const v1Code = fs.readFileSync(v1.outputPath, 'utf8');
  const v2Code = fs.readFileSync(v2.outputPath, 'utf8');
  expect(v1Code).toContain('namespace EventContracts.Orders.V1;');
  expect(v2Code).toContain('namespace EventContracts.Orders.V2;');
  expect(v1Code).toContain('public record OrderCreated(');
  expect(v2Code).toContain('public record OrderCreated(');
  expect(v1Code).not.toContain('ShippingAddress');
  expect(v2Code).toContain('OrderCreatedShippingAddress? ShippingAddress');
  expect(fs.existsSync(v1.outputPath)).toBe(true);
  expect(fs.existsSync(v2.outputPath)).toBe(true);
});

test('a custom base namespace still keeps the schema version', () => {
  expect(toCSharpNamespace('orders', 'EventContracts', 'v1')).toBe('EventContracts.Orders.V1');
  expect(toCSharpNamespace('orders', 'EventContracts', 'v2')).toBe('EventContracts.Orders.V2');
  expect(toCSharpNamespace('billing', 'Acme.Events', 'v1')).toBe('Acme.Events.Billing.V1');

  const outputDir = tempOutputDir();
  const result = generateContract(orderCreatedV1, outputDir, { namespace: 'Acme.Events' });
  expect(result.success).toBe(true);
  expect(result.namespace).toBe('Acme.Events.Orders.V1');
  expect(result.outputPath).toContain(path.join('Acme.Events', 'Orders', 'V1', 'OrderCreated.cs'));
});

test('regeneration drops contracts left at the old unversioned path', () => {
  const projectDir = path.join(tempOutputDir(), 'EventContracts');
  const stale = path.join(projectDir, 'Orders', 'OrderCreated.cs');
  const projectFile = path.join(projectDir, 'EventContracts.csproj');
  fs.mkdirSync(path.dirname(stale), { recursive: true });
  fs.writeFileSync(stale, 'public record OrderCreated(string Stale);');
  fs.writeFileSync(projectFile, '<Project />');

  clearGeneratedSources(projectDir);

  expect(fs.existsSync(stale)).toBe(false);
  expect(fs.existsSync(path.join(projectDir, 'Orders'))).toBe(false);
  expect(fs.existsSync(projectFile)).toBe(true);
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
  expect(code).toContain('namespace EventContracts.Orders.V1;');
  expect(code).not.toContain('ShippingAddress');
});
