const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { DEFAULT_NAMESPACE, DEFAULT_PACKAGE_VERSION } = require('../generate-contracts/defaults');
const { generateAllContracts } = require('../generate-contracts/dotnet-generator');
const {
  GENERATED_FILE_MARKER,
  checkGeneratedConsumers,
  findAllEvents,
  generateConsumer,
  generateConsumers,
  generateForService,
  groupEventsByConsumer,
  groupEventsByName,
  initializeTemplates,
  removeConsumerProject,
  removeStaleConsumerProjects
} = require('./consumer-generator');

const repoRoot = path.join(__dirname, '..', '..');
const generator = path.join(__dirname, 'consumer-generator.js');

function fakeEvent(version, status, overrides = {}) {
  return {
    eventName: overrides.eventName || 'OrderCreated',
    domain: overrides.domain || 'orders',
    version,
    metadata: { status },
    schema: { description: overrides.description || 'Order created.' }
  };
}

function consumerSource(outputDir, service, eventName) {
  return fs.readFileSync(
    path.join(outputDir, service, 'Consumers', `${eventName}Consumer.cs`),
    'utf8'
  );
}

function writeFixtureRegistry(root) {
  const versionDir = path.join(root, 'events', 'catalog', 'ParcelNoted', 'v1');
  fs.mkdirSync(versionDir, { recursive: true });
  fs.writeFileSync(path.join(versionDir, 'schema.json'), JSON.stringify({
    title: 'ParcelNoted',
    description: 'A parcel was noted.'
  }));
  fs.writeFileSync(path.join(versionDir, 'metadata.json'), JSON.stringify({
    domain: 'catalog',
    eventName: 'ParcelNoted',
    version: 'v1',
    status: 'active',
    consumers: ['ledger-service']
  }));
  return path.join(root, 'events');
}

test('generated consumer project uses the contracts package version from defaults.js', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'events-'));

  try {
    const eventsDir = writeFixtureRegistry(fixtureRoot);
    execFileSync(process.execPath, [
      generator,
      '--output',
      outputDir,
      '--events',
      eventsDir,
      '--service',
      'ledger-service',
      '--version',
      DEFAULT_PACKAGE_VERSION
    ], { cwd: repoRoot, stdio: 'pipe' });

    const reference =
      `Include="${DEFAULT_NAMESPACE}" Version="${DEFAULT_PACKAGE_VERSION}"`;
    const csproj = fs.readFileSync(
      path.join(outputDir, 'ledger-service', 'LedgerService.Consumers.csproj'),
      'utf8'
    );
    const readme = fs.readFileSync(path.join(outputDir, 'ledger-service', 'README.md'), 'utf8');

    expect(csproj).toContain(reference);
    expect(csproj).toContain(`Condition="'$(UseLocalContracts)' == 'true'"`);
    expect(csproj).toContain(`Condition="'$(UseLocalContracts)' != 'true'"`);
    expect(csproj).not.toContain('Exists(');
    expect(readme).toContain(
      `<PackageReference Include="${DEFAULT_NAMESPACE}" Version="${DEFAULT_PACKAGE_VERSION}" />`
    );
    expect(readme).toContain('UseLocalContracts=true');
    const props = fs.readFileSync(path.join(repoRoot, 'tools', 'generate-contracts', 'version.props'), 'utf8');
    expect(DEFAULT_PACKAGE_VERSION).toBe(
      props.match(/<EventContractsPackageVersion>([^<]+)</)[1].trim()
    );
    expect(csproj).not.toContain('Version="1.0.0"');
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('v1 and v2 both become consumer interfaces', () => {
  const [group] = groupEventsByName([
    fakeEvent('v2', 'active'),
    fakeEvent('v1', 'active')
  ]);
  const code = generateConsumer(group, 'BillingService.Consumers', initializeTemplates());

  expect(code).toContain('class OrderCreatedConsumer');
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
  const helperPath = path.join(
    outputDir,
    'billing-service',
    'Consumers',
    'Helper.cs'
  );

  try {
    generateForService('billing-service', [fakeEvent('v1', 'active')], options, templates);
    expect(fs.readFileSync(consumerPath, 'utf8')).toContain(GENERATED_FILE_MARKER);
    fs.writeFileSync(helperPath, 'hand-written helper');
    const notesPath = path.join(
      outputDir,
      'billing-service',
      'Consumers',
      'Notes.cs'
    );
    fs.writeFileSync(notesPath, '// <auto-generated>\nhand-written notes');
    const headerOnlyPath = path.join(
      outputDir,
      'billing-service',
      'Consumers',
      'HeaderOnlyConsumer.cs'
    );
    fs.writeFileSync(headerOnlyPath, '// <auto-generated>\npublic class HeaderOnlyConsumer {}');
    generateForService('billing-service', [fakeEvent('v1', 'retired')], options, templates);
    expect(fs.existsSync(consumerPath)).toBe(false);
    expect(fs.existsSync(path.join(
      outputDir,
      'billing-service',
      'BillingService.Consumers.csproj'
    ))).toBe(false);
    expect(fs.readFileSync(helperPath, 'utf8')).toBe('hand-written helper');
    expect(fs.readFileSync(notesPath, 'utf8')).toContain('hand-written notes');
    expect(fs.readFileSync(headerOnlyPath, 'utf8')).toContain('HeaderOnlyConsumer');
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test('regeneration keeps consumers written before the marker existed', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
  const templates = initializeTemplates();
  const consumersDir = path.join(outputDir, 'billing-service', 'Consumers');
  const preMarker = [
    'using MassTransit;',
    'using Microsoft.Extensions.Logging;',
    '',
    'public class ObsoleteConsumer : IConsumer<ObsoleteEvent> {}'
  ].join('\n');

  try {
    fs.mkdirSync(consumersDir, { recursive: true });
    fs.writeFileSync(path.join(consumersDir, 'ObsoleteConsumer.cs'), preMarker);
    fs.writeFileSync(path.join(consumersDir, 'Helper.cs'), 'hand-written helper');

    generateForService('billing-service', [fakeEvent('v1', 'active')], { output: outputDir }, templates);
    generateForService('billing-service', [fakeEvent('v1', 'active')], { output: outputDir }, templates);

    expect(fs.readFileSync(path.join(consumersDir, 'ObsoleteConsumer.cs'), 'utf8')).toBe(preMarker);
    expect(fs.readFileSync(path.join(consumersDir, 'Helper.cs'), 'utf8')).toBe('hand-written helper');
    expect(consumerSource(outputDir, 'billing-service', 'OrderCreated'))
      .toContain(GENERATED_FILE_MARKER);
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test('the same event name in two domains gets a distinct class file', () => {
  const events = [
    fakeEvent('v1', 'active', { domain: 'orders' }),
    fakeEvent('v2', 'active', { domain: 'orders' }),
    fakeEvent('v1', 'active', { domain: 'billing' })
  ];
  const groups = groupEventsByName(events);
  const classNames = groups.map(group => group.className).sort();
  expect(classNames).toEqual([
    'BillingOrderCreatedConsumer',
    'OrdersOrderCreatedConsumer'
  ]);

  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
  const consumersDir = path.join(outputDir, 'billing-service', 'Consumers');
  try {
    generateForService(
      'billing-service',
      events,
      { output: outputDir },
      initializeTemplates()
    );
    const orders = fs.readFileSync(
      path.join(consumersDir, 'OrdersOrderCreatedConsumer.cs'),
      'utf8'
    );
    const billing = fs.readFileSync(
      path.join(consumersDir, 'BillingOrderCreatedConsumer.cs'),
      'utf8'
    );
    expect(orders).toContain(`using V1 = ${DEFAULT_NAMESPACE}.Orders.V1`);
    expect(orders).toContain('IConsumer<V1.OrderCreated>');
    expect(orders).toContain('IConsumer<V2.OrderCreated>');
    expect(billing).toContain(`using V1 = ${DEFAULT_NAMESPACE}.Billing.V1`);
    expect(billing).not.toContain('IConsumer<V2.OrderCreated>');
    expect(fs.existsSync(path.join(consumersDir, 'OrderCreatedConsumer.cs'))).toBe(false);
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test('stale generated projects are removed and hand-written projects are kept', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
  const stale = path.join(outputDir, 'old-service');
  const handWritten = path.join(outputDir, 'custom-tool');
  const contracts = path.join(outputDir, DEFAULT_NAMESPACE);
  const marker = `<!-- ${GENERATED_FILE_MARKER} -->`;
  fs.mkdirSync(stale);
  fs.writeFileSync(path.join(stale, 'OldService.Consumers.csproj'), `<Project>${marker}</Project>`);
  fs.mkdirSync(handWritten);
  fs.writeFileSync(path.join(handWritten, 'CustomTool.Consumers.csproj'), '<Project />');
  fs.mkdirSync(contracts);
  fs.writeFileSync(path.join(contracts, `${DEFAULT_NAMESPACE}.csproj`), '<Project />');

  try {
    removeStaleConsumerProjects(outputDir, new Set(['billing-service']));
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(path.join(handWritten, 'CustomTool.Consumers.csproj'))).toBe(true);
    expect(fs.existsSync(path.join(contracts, `${DEFAULT_NAMESPACE}.csproj`))).toBe(true);

    expect(removeConsumerProject(outputDir, 'custom-tool')).toBe(false);
    expect(fs.existsSync(handWritten)).toBe(true);

    fs.mkdirSync(stale);
    fs.writeFileSync(path.join(stale, 'OldService.Consumers.csproj'), `<Project>${marker}</Project>`);
    expect(removeConsumerProject(outputDir, 'old-service')).toBe(true);
    expect(fs.existsSync(stale)).toBe(false);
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

test('all-services keeps hand-written files when every version is retired', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
  const templates = initializeTemplates();
  const options = { output: outputDir, allServices: true };
  const serviceDir = path.join(outputDir, 'billing-service');
  const helperPath = path.join(serviceDir, 'Consumers', 'Helper.cs');
  const notesPath = path.join(serviceDir, 'NOTES.md');
  const active = {
    ...fakeEvent('v1', 'active'),
    metadata: { status: 'active', consumers: ['billing-service'] }
  };
  const retired = {
    ...fakeEvent('v1', 'retired'),
    metadata: { status: 'retired', consumers: ['billing-service'] }
  };

  try {
    generateConsumers(options, [active], templates);
    expect(fs.existsSync(path.join(serviceDir, 'BillingService.Consumers.csproj'))).toBe(true);
    fs.writeFileSync(helperPath, 'hand-written helper');
    fs.writeFileSync(notesPath, 'keep me');

    generateConsumers(options, [retired], templates);
    expect(fs.existsSync(path.join(serviceDir, 'BillingService.Consumers.csproj'))).toBe(false);
    expect(fs.existsSync(path.join(
      serviceDir,
      'Consumers',
      'OrderCreatedConsumer.cs'
    ))).toBe(false);
    expect(fs.readFileSync(helperPath, 'utf8')).toBe('hand-written helper');
    expect(fs.readFileSync(notesPath, 'utf8')).toBe('keep me');

    expect(removeConsumerProject(outputDir, 'billing-service')).toBe(false);
    expect(fs.readFileSync(helperPath, 'utf8')).toBe('hand-written helper');
    expect(fs.readFileSync(notesPath, 'utf8')).toBe('keep me');
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test('a consumer class documents the event rather than one version', () => {
  const [group] = groupEventsByName([
    fakeEvent('v1', 'active', { description: 'Version one only.' }),
    fakeEvent('v2', 'active', { description: 'Version two replaced the total.' })
  ]);
  const code = generateConsumer(group, 'BillingService.Consumers', initializeTemplates());

  expect(code).toContain('Consumes OrderCreated events.');
  expect(code).not.toContain('Version two replaced the total.');
});

test('a version folder that is not numeric is rejected', () => {
  expect(() => groupEventsByName([
    fakeEvent('vNaN', 'active'),
    fakeEvent('v2', 'active')
  ])).toThrow(/numeric version/);
});

test('a symlinked service folder outside the output directory is rejected', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
  const link = path.join(outputDir, 'linked-service');

  try {
    fs.symlinkSync(outside, link, 'junction');
    expect(() => generateForService(
      'linked-service',
      [fakeEvent('v1', 'active')],
      { output: outputDir },
      initializeTemplates()
    )).toThrow(/strictly inside/);
    expect(fs.readdirSync(outside)).toEqual([]);
  } finally {
    try {
      fs.rmdirSync(link);
    } catch {
      // The link was not created.
    }
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('a service name that is not a child prints one line', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));

  try {
    const result = spawnSync(process.execPath, [
      generator,
      '--output',
      outputDir,
      '--service',
      '.'
    ], { encoding: 'utf8' });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/strictly inside/);
    expect(result.stderr).not.toMatch(/\n\s+at /);
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test('check reports a consumer that drops a deliverable version', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
  const templates = initializeTemplates();
  const ledger = {
    ...fakeEvent('v1', 'active', { eventName: 'ParcelNoted', domain: 'catalog' }),
    metadata: { status: 'active', consumers: ['ledger-service'] }
  };
  const ledgerV2 = {
    ...fakeEvent('v2', 'active', { eventName: 'ParcelNoted', domain: 'catalog' }),
    metadata: { status: 'active', consumers: ['ledger-service', 'audit-service'] }
  };
  const events = [ledger, ledgerV2];

  try {
    generateConsumers(
      { output: outputDir, allServices: true },
      events,
      templates
    );
    expect(checkGeneratedConsumers(outputDir, events)).toEqual([]);

    const consumerPath = path.join(
      outputDir,
      'ledger-service',
      'Consumers',
      'ParcelNotedConsumer.cs'
    );
    const stripped = fs.readFileSync(consumerPath, 'utf8')
      .replace('IConsumer<V1.ParcelNoted>', 'IConsumer<V1.Removed>');
    fs.writeFileSync(consumerPath, stripped);

    const errors = checkGeneratedConsumers(outputDir, events);
    expect(errors.some(error =>
      error.includes('ledger-service/Consumers/ParcelNotedConsumer.cs')
      && error.includes('IConsumer<V1.ParcelNoted>')
    )).toBe(true);
    expect(errors.some(error => error.includes('audit-service'))).toBe(false);
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

test('check reports a consumer interface the registry does not expect', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
  const templates = initializeTemplates();
  const ledger = {
    ...fakeEvent('v1', 'active', { eventName: 'ParcelNoted', domain: 'catalog' }),
    metadata: { status: 'active', consumers: ['ledger-service'] }
  };
  const ledgerV2 = {
    ...fakeEvent('v2', 'active', { eventName: 'ParcelNoted', domain: 'catalog' }),
    metadata: { status: 'active', consumers: ['ledger-service', 'audit-service'] }
  };
  const events = [ledger, ledgerV2];

  try {
    generateConsumers({ output: outputDir, allServices: true }, events, templates);
    expect(checkGeneratedConsumers(outputDir, events)).toEqual([]);

    const auditPath = path.join(
      outputDir,
      'audit-service',
      'Consumers',
      'ParcelNotedConsumer.cs'
    );
    const original = fs.readFileSync(auditPath, 'utf8');
    expect(original).not.toContain('IConsumer<V1.ParcelNoted>');

    fs.writeFileSync(
      auditPath,
      original.replace(
        'IConsumer<V2.ParcelNoted>',
        'IConsumer<V1.ParcelNoted>,\n    IConsumer<V2.ParcelNoted>'
      )
    );

    expect(checkGeneratedConsumers(outputDir, events)).toEqual([
      'audit-service/Consumers/ParcelNotedConsumer.cs implements unexpected IConsumer<V1.ParcelNoted>'
    ]);

    fs.writeFileSync(
      auditPath,
      original.replace('/// <summary>', '/// <summary>\n/// Mentions IConsumer<V1.ParcelNoted> in a comment.')
    );
    expect(checkGeneratedConsumers(outputDir, events)).toEqual([]);

    fs.writeFileSync(auditPath, `${original}\n// IConsumer<V1.ParcelNoted>\n`);
    expect(checkGeneratedConsumers(outputDir, events)).toEqual([]);

    fs.writeFileSync(auditPath, '// event-registry:generated-consumer\nnot a class');
    expect(checkGeneratedConsumers(outputDir, events)).toContain(
      'audit-service/Consumers/ParcelNotedConsumer.cs has no readable class declaration'
    );
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

describe('--check does not regenerate', () => {
  let outputDir;
  let fixtureRoot;
  let eventsDir;
  let consumerPath;

  function run(...args) {
    return spawnSync(process.execPath, [
      generator,
      '--output',
      outputDir,
      '--events',
      eventsDir,
      ...args
    ], { cwd: repoRoot, encoding: 'utf8' });
  }

  beforeEach(() => {
    outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));
    fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'events-'));
    eventsDir = writeFixtureRegistry(fixtureRoot);
    const generated = run('--service', 'ledger-service', '--version', DEFAULT_PACKAGE_VERSION);
    expect(generated.status).toBe(0);
    consumerPath = path.join(outputDir, 'ledger-service', 'Consumers', 'ParcelNotedConsumer.cs');
  });

  afterEach(() => {
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  });

  test('check on its own passes for clean output and fails for drift without repairing it', () => {
    expect(run('--check').status).toBe(0);

    const drifted = fs.readFileSync(consumerPath, 'utf8')
      .replace('IConsumer<V1.ParcelNoted>', 'IConsumer<V1.Other>');
    fs.writeFileSync(consumerPath, drifted);

    const result = run('--check');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('is missing IConsumer<V1.ParcelNoted>');
    expect(result.stderr).toContain('implements unexpected IConsumer<V1.Other>');
    expect(fs.readFileSync(consumerPath, 'utf8')).toBe(drifted);
  });

  test.each([
    ['--all-services'],
    ['--service', 'ledger-service']
  ])('check combined with %s is rejected and writes nothing', (...flags) => {
    const drifted = fs.readFileSync(consumerPath, 'utf8')
      .replace('IConsumer<V1.ParcelNoted>', 'IConsumer<V1.Other>');
    fs.writeFileSync(consumerPath, drifted);
    const before = fs.readdirSync(path.join(outputDir, 'ledger-service'));

    const result = run('--check', ...flags);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/--check is read-only and cannot be combined/);
    expect(result.stderr).not.toMatch(/\n\s+at /);
    expect(fs.readFileSync(consumerPath, 'utf8')).toBe(drifted);
    expect(fs.readdirSync(path.join(outputDir, 'ledger-service'))).toEqual(before);
  });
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

    const contractsDir = path.join(outputDir, 'dotnet');
    const contracts = generateAllContracts(contractsDir, { build: false });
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
        execFileSync('dotnet', [
          'build',
          project,
          '-c',
          'Release',
          '--nologo',
          '-p:UseLocalContracts=true'
        ], {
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
