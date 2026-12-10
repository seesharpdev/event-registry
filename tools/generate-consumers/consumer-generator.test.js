const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { DEFAULT_NAMESPACE, DEFAULT_PACKAGE_VERSION } = require('../generate-contracts/defaults');
const { generateAllContracts } = require('../generate-contracts/dotnet-generator');
const {
  findAllEvents,
  generateConsumer,
  generateForService,
  groupEventsByConsumer,
  groupEventsByName,
  initializeTemplates,
  removeConsumerProject,
  removeStaleConsumerProjects
} = require('./consumer-generator');

const repoRoot = path.join(__dirname, '..', '..');
const generator = path.join(__dirname, 'consumer-generator.js');

function fakeEvent(version, status) {
  return {
    eventName: 'OrderCreated',
    domain: 'orders',
    version,
    metadata: { status },
    schema: { description: 'Order created.' }
  };
}

function consumerSource(outputDir, service, eventName) {
  return fs.readFileSync(
    path.join(outputDir, service, 'Consumers', `${eventName}Consumer.cs`),
    'utf8'
  );
}

test('generated consumer project uses the contracts package version from defaults.js', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));

  try {
    execFileSync(process.execPath, [
      generator,
      '--output',
      outputDir,
      '--service',
      'billing-service'
    ], { cwd: repoRoot, stdio: 'pipe' });

    const reference =
      `Include="${DEFAULT_NAMESPACE}" Version="${DEFAULT_PACKAGE_VERSION}"`;
    const csproj = fs.readFileSync(
      path.join(outputDir, 'billing-service', 'BillingService.Consumers.csproj'),
      'utf8'
    );
    const readme = fs.readFileSync(path.join(outputDir, 'billing-service', 'README.md'), 'utf8');

    expect(csproj).toContain(reference);
    expect(csproj).toContain(`../${DEFAULT_NAMESPACE}/${DEFAULT_NAMESPACE}.csproj`);
    expect(readme).toContain(
      `<PackageReference Include="${DEFAULT_NAMESPACE}" Version="${DEFAULT_PACKAGE_VERSION}" />`
    );
    expect(DEFAULT_PACKAGE_VERSION).toBe('2.0.0');
    expect(csproj).not.toContain('Version="1.0.0"');
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test('v1 and v2 both become consumer interfaces', () => {
  const [group] = groupEventsByName([
    fakeEvent('v2', 'active'),
    fakeEvent('v1', 'active')
  ]);
  const code = generateConsumer(group, 'BillingService.Consumers', initializeTemplates());

  expect(code).toContain('IConsumer<V1.OrderCreated>');
  expect(code).toContain('IConsumer<V2.OrderCreated>');
  expect(code).toContain('Consume(ConsumeContext<V1.OrderCreated> context)');
  expect(code).toContain('Consume(ConsumeContext<V2.OrderCreated> context)');
  expect(code.indexOf('IConsumer<V1.OrderCreated>'))
    .toBeLessThan(code.indexOf('IConsumer<V2.OrderCreated>'));
});

test('v10 is ordered after v2', () => {
  const [group] = groupEventsByName([
    fakeEvent('v10', 'active'),
    fakeEvent('v2', 'active')
  ]);
  const code = generateConsumer(group, 'BillingService.Consumers', initializeTemplates());

  expect(group.versions.map(event => event.version)).toEqual(['v2', 'v10']);
  expect(code.indexOf('IConsumer<V2.OrderCreated>'))
    .toBeLessThan(code.indexOf('IConsumer<V10.OrderCreated>'));
});

test('regeneration drops a consumer whose version is now retired', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
  const templates = initializeTemplates();
  const options = { output: outputDir };
  const consumerPath = path.join(
    outputDir,
    'billing-service',
    'Consumers',
    'OrderCreatedConsumer.cs'
  );
  const stalePath = path.join(
    outputDir,
    'billing-service',
    'Consumers',
    'ObsoleteConsumer.cs'
  );

  try {
    generateForService('billing-service', [fakeEvent('v1', 'active')], options, templates);
    expect(fs.existsSync(consumerPath)).toBe(true);
    fs.writeFileSync(stalePath, 'stale');
    generateForService('billing-service', [fakeEvent('v1', 'retired')], options, templates);
    expect(fs.existsSync(consumerPath)).toBe(false);
    expect(fs.existsSync(stalePath)).toBe(false);
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test('stale service projects are removed and the contracts project is kept', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
  const stale = path.join(outputDir, 'old-service');
  const contracts = path.join(outputDir, 'EventContracts');
  fs.mkdirSync(stale);
  fs.writeFileSync(path.join(stale, 'OldService.Consumers.csproj'), '<Project />');
  fs.mkdirSync(contracts);
  fs.writeFileSync(path.join(contracts, 'EventContracts.csproj'), '<Project />');

  try {
    removeStaleConsumerProjects(outputDir, new Set(['billing-service']));
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(path.join(contracts, 'EventContracts.csproj'))).toBe(true);

    fs.mkdirSync(stale);
    fs.writeFileSync(path.join(stale, 'OldService.Consumers.csproj'), '<Project />');
    expect(removeConsumerProject(outputDir, 'old-service')).toBe(true);
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(contracts)).toBe(true);
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test('a service name that leaves the output directory is rejected', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
  const escaped = path.resolve(outputDir, '..', 'outside-consumer');

  try {
    expect(() => generateForService(
      '../outside-consumer',
      [fakeEvent('v1', 'active')],
      { output: outputDir },
      initializeTemplates()
    )).toThrow(/strictly inside/);
    expect(fs.existsSync(escaped)).toBe(false);
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test('retired and sunset versions are skipped', () => {
  const [group] = groupEventsByName([
    fakeEvent('v1', 'retired'),
    fakeEvent('v2', 'sunset'),
    fakeEvent('v3', 'deprecated'),
    fakeEvent('v4', 'active')
  ]);

  expect(group.versions.map(event => event.version)).toEqual(['v3', 'v4']);
});

describe('consumers generated from the registry', () => {
  let outputDir;

  beforeAll(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));

    const contracts = generateAllContracts(outputDir, { build: false });
    if (!contracts) {
      throw new Error('contract generation failed');
    }

    const templates = initializeTemplates();
    for (const [service, events] of groupEventsByConsumer(findAllEvents())) {
      const result = generateForService(service, events, { output: outputDir }, templates);
      if (result.errors.length > 0) {
        throw new Error(result.errors.map(error => error.error).join('; '));
      }
    }
  }, 30000);

  afterAll(() => {
    jest.restoreAllMocks();
    if (outputDir) {
      fs.rmSync(outputDir, { recursive: true, force: true });
    }
  });

  test('billing-service implements OrderCreated v1 and v2', () => {
    const code = consumerSource(outputDir, 'billing-service', 'OrderCreated');
    const readme = fs.readFileSync(path.join(outputDir, 'billing-service', 'README.md'), 'utf8');

    expect(code).toContain('IConsumer<V1.OrderCreated>');
    expect(code).toContain('IConsumer<V2.OrderCreated>');
    expect(readme).toContain(
      'One Consume method per version: V1.OrderCreated, V2.OrderCreated.'
    );
  });

  test('notification-service implements OrderCreated v2 only', () => {
    const code = consumerSource(outputDir, 'notification-service', 'OrderCreated');
    const readme = fs.readFileSync(
      path.join(outputDir, 'notification-service', 'README.md'),
      'utf8'
    );

    expect(code).toContain('IConsumer<V2.OrderCreated>');
    expect(code).not.toContain('IConsumer<V1.OrderCreated>');
    expect(readme).toContain('One Consume method per version: V2.OrderCreated.');
  });

  test('all generated consumer projects build against the generated contracts', () => {
    const projects = fs.readdirSync(outputDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .flatMap(entry => {
        const dir = path.join(outputDir, entry.name);
        return fs.readdirSync(dir)
          .filter(name => name.endsWith('.csproj'))
          .map(name => path.join(dir, name));
      });

    expect(projects.length).toBeGreaterThan(1);
    for (const project of projects) {
      try {
        execFileSync('dotnet', ['build', project, '-c', 'Release', '--nologo'], {
          stdio: 'pipe',
          encoding: 'utf8'
        });
      } catch (error) {
        const detail = `${error.stdout || ''}\n${error.stderr || ''}`;
        throw new Error(`${path.basename(project)} failed to build:\n${detail}`);
      }
    }
  }, 180000);
});
