const fs = require('fs');
const os = require('os');
const path = require('path');
const { validateSchema, validateAllSchemas, checkServices } = require('./validate-schema');
const { findAllSchemas } = require('./validate-schema-helpers');

const repositoryRoot = path.join(__dirname, '..');

const DEFAULT_SERVICES = ['orders-service', 'billing-service', 'shipping-service'];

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

/**
 * @param {string} root
 * @param {unknown} services Written as the "services" array
 */
function writeServices(root, services) {
  fs.mkdirSync(path.join(root, 'conventions'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'conventions', 'services.json'),
    JSON.stringify({ services }, null, 2)
  );
}

/**
 * @param {string} schemaPath
 * @returns {string}
 */
function rootOf(schemaPath) {
  return path.resolve(path.dirname(schemaPath), '..', '..', '..', '..');
}

/**
 * @param {object} metadata
 * @param {object} [schemaOverrides]
 * @param {{ services?: string[]|null }} [options] services: names to list, or null to write no services file
 * @returns {string}
 */
function writeEvent(metadata, schemaOverrides = {}, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-'));
  tempDirs.push(root);
  const eventDir = path.join(root, 'events', 'orders', 'OrderCreated', 'v1');
  fs.mkdirSync(path.join(eventDir, 'examples'), { recursive: true });

  const services = options.services === undefined ? DEFAULT_SERVICES : options.services;
  if (services !== null) {
    writeServices(root, services.map(name => ({ name })));
  }

  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'OrderCreated',
    description: 'Event emitted when a new order is created.',
    type: 'object',
    properties: {
      orderId: {
        type: 'string',
        format: 'uuid',
        description: 'Unique identifier of the order.'
      },
      correlationId: {
        type: 'string',
        format: 'uuid',
        description: 'Unique identifier for tracing this operation across services.'
      }
    },
    required: ['orderId'],
    additionalProperties: false,
    ...schemaOverrides
  };

  fs.writeFileSync(path.join(eventDir, 'schema.json'), JSON.stringify(schema, null, 2));
  fs.writeFileSync(path.join(eventDir, 'metadata.json'), JSON.stringify({
    owner: 'orders-service',
    domain: 'orders',
    eventName: 'OrderCreated',
    version: 'v1',
    status: 'active',
    introducedIn: '2026-03-05',
    consumers: ['billing-service'],
    notes: 'Test event.',
    ...metadata
  }, null, 2));
  fs.writeFileSync(
    path.join(eventDir, 'examples', 'basic.json'),
    JSON.stringify({ orderId: '11111111-1111-4111-8111-111111111111' })
  );

  return path.join(eventDir, 'schema.json');
}

test('a schema without correlationId warns and stays valid', () => {
  const schemaPath = writeEvent({}, {
    properties: {
      orderId: {
        type: 'string',
        format: 'uuid',
        description: 'Unique identifier of the order.'
      }
    }
  });

  const result = validateSchema(schemaPath);

  expect(result.valid).toBe(true);
  expect(result.warnings.some(warning => warning.includes('Missing correlationId'))).toBe(true);
});

test('a uuid correlationId does not warn', () => {
  const result = validateSchema(writeEvent({}));

  expect(result.valid).toBe(true);
  expect(result.warnings.some(warning => warning.includes('correlationId'))).toBe(false);
});

test('a non-string correlationId warns', () => {
  const schemaPath = writeEvent({}, {
    properties: {
      orderId: {
        type: 'string',
        format: 'uuid',
        description: 'Unique identifier of the order.'
      },
      correlationId: {
        type: 'number',
        description: 'Trace identifier.'
      }
    }
  });

  const result = validateSchema(schemaPath);

  expect(result.valid).toBe(true);
  expect(result.warnings.some(warning => warning.includes('format "uuid"'))).toBe(true);
});

test('a deprecated event that still lists consumers warns and stays valid', () => {
  const result = validateSchema(writeEvent({
    status: 'deprecated',
    deprecatedAt: '2099-01-01',
    sunsetDate: '2099-07-01'
  }));

  expect(result.valid).toBe(true);
  expect(result.warnings.some(warning => warning.includes('billing-service'))).toBe(true);
});

test('a retired event that still lists consumers fails', () => {
  const result = validateSchema(writeEvent({
    status: 'retired',
    consumers: ['billing-service'],
    deprecatedAt: '2020-01-01',
    sunsetDate: '2020-07-01'
  }));

  expect(result.valid).toBe(false);
  expect(result.errors.some(error => error.includes('cannot list consumers'))).toBe(true);
});

test('a retired event with no consumers passes', () => {
  const result = validateSchema(writeEvent({
    status: 'retired',
    consumers: [],
    deprecatedAt: '2020-01-01',
    sunsetDate: '2020-07-01'
  }));

  expect(result.valid).toBe(true);
  expect(result.errors).toEqual([]);
});

test('a sunset event that still lists consumers fails', () => {
  const result = validateSchema(writeEvent({
    status: 'sunset',
    deprecatedAt: '2099-01-01',
    sunsetDate: '2099-07-01'
  }));

  expect(result.valid).toBe(false);
  expect(result.errors.some(error => error.includes('cannot list consumers'))).toBe(true);
});

test('a sunset date in the past fails while the event is still deprecated', () => {
  const result = validateSchema(writeEvent({
    status: 'deprecated',
    consumers: [],
    deprecatedAt: '2020-01-01',
    sunsetDate: '2020-07-01'
  }));

  expect(result.valid).toBe(false);
  expect(result.errors.some(error => error.includes('in the past'))).toBe(true);
});

test('a future sunset date at least six months later does not fail on the date', () => {
  const result = validateSchema(writeEvent({
    status: 'deprecated',
    consumers: [],
    deprecatedAt: '2099-01-01',
    sunsetDate: '2099-07-01'
  }));

  expect(result.valid).toBe(true);
  expect(result.errors).toEqual([]);
});

test('a sunset date less than six months after deprecation fails', () => {
  const result = validateSchema(writeEvent({
    status: 'deprecated',
    consumers: [],
    deprecatedAt: '2099-01-01',
    sunsetDate: '2099-06-30'
  }));

  expect(result.valid).toBe(false);
  expect(result.errors.some(error => error.includes('less than 6 months'))).toBe(true);
});

test('a lifecycle date that is not a real calendar date fails', () => {
  const result = validateSchema(writeEvent({
    status: 'deprecated',
    consumers: [],
    deprecatedAt: '2099-01-01',
    sunsetDate: '2099-02-31'
  }));

  expect(result.valid).toBe(false);
  expect(result.errors.some(error => error.includes('YYYY-MM-DD'))).toBe(true);
});

const metadataFile = 'events/orders/OrderCreated/v1/metadata.json';

test('an owner that is not in the services list fails and names the file', () => {
  const result = validateSchema(writeEvent({ owner: 'payments-service' }));

  expect(result.valid).toBe(false);
  expect(result.errors).toContain(
    `${metadataFile}: owner "payments-service" is not in conventions/services.json. `
    + 'Add the service to the list or correct the name.'
  );
});

test('a consumer that is not in the services list fails and names the consumer', () => {
  const result = validateSchema(writeEvent({ consumers: ['billing-service', 'ghost-service'] }));

  expect(result.valid).toBe(false);
  expect(result.errors.some(error => error.startsWith(
    `${metadataFile}: consumers[1] "ghost-service" is not in conventions/services.json`
  ))).toBe(true);
  expect(result.errors.some(error => error.includes('"billing-service"'))).toBe(false);
});

test('an owner and consumers that are all listed pass', () => {
  const result = validateSchema(writeEvent({
    owner: 'orders-service',
    consumers: ['billing-service', 'shipping-service']
  }));

  expect(result.errors).toEqual([]);
});

test('an owner that breaks the service naming rule fails with the naming message', () => {
  const result = validateSchema(writeEvent({ owner: 'Orders_Service' }));

  expect(result.valid).toBe(false);
  expect(result.errors.some(error => error.includes('owner "Orders_Service" must be lowercase kebab-case'))).toBe(true);
});

test('a badly named entry in the services list fails the event check and points at the list', () => {
  const result = validateSchema(writeEvent(
    { owner: 'Orders_Service' },
    {},
    { services: [...DEFAULT_SERVICES, 'Orders_Service'] }
  ));

  expect(result.valid).toBe(false);
  expect(result.errors).toContain(
    `${metadataFile}: cannot check owner and consumers because conventions/services.json service `
    + '"Orders_Service" must be lowercase kebab-case ending in -service. '
    + 'Run "node tools/validate-schema.js --check-services".'
  );
});

test('a consumer without the -service suffix fails the naming rule', () => {
  const result = validateSchema(writeEvent({ consumers: ['billing'] }));

  expect(result.valid).toBe(false);
  expect(result.errors.some(error => error.includes('consumers[0] "billing" must be lowercase kebab-case'))).toBe(true);
});

test('a consumer that is not a string fails', () => {
  const result = validateSchema(writeEvent({ consumers: [42] }));

  expect(result.valid).toBe(false);
  expect(result.errors).toContain(`${metadataFile}: consumers[0] must be a string service name`);
});

test('a missing services list fails the event instead of skipping the check', () => {
  const result = validateSchema(writeEvent({}, {}, { services: null }));

  expect(result.valid).toBe(false);
  expect(result.errors.some(error => error.includes('conventions/services.json is missing'))).toBe(true);
});

test('a malformed services list fails the event', () => {
  const schemaPath = writeEvent({});
  fs.writeFileSync(path.join(rootOf(schemaPath), 'conventions', 'services.json'), '{ not json');

  const result = validateSchema(schemaPath);

  expect(result.valid).toBe(false);
  expect(result.errors.some(error => error.includes('conventions/services.json cannot be read'))).toBe(true);
});

/**
 * @param {{ domains: string[], codeowners: string|null, services?: unknown }} options
 * @returns {string} registry root
 */
function writeRegistry({ domains, codeowners, services }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-'));
  tempDirs.push(root);

  for (const domain of domains) {
    fs.mkdirSync(path.join(root, 'events', domain), { recursive: true });
  }

  writeServices(root, services === undefined ? [{ name: 'orders-service' }] : services);

  if (codeowners !== null) {
    fs.mkdirSync(path.join(root, '.github'), { recursive: true });
    fs.writeFileSync(path.join(root, '.github', 'CODEOWNERS'), codeowners);
  }

  return root;
}

test('checkServices passes when every domain folder has a CODEOWNERS entry', () => {
  const root = writeRegistry({
    domains: ['orders', 'billing'],
    codeowners: '* @maintainer\n/events/orders/ @maintainer\n/events/billing/ @maintainer\n'
  });

  expect(checkServices(root).errors).toEqual([]);
});

test('checkServices fails for a domain folder with no CODEOWNERS entry', () => {
  const root = writeRegistry({
    domains: ['orders', 'inventory'],
    codeowners: '/events/orders/ @maintainer\n'
  });

  expect(checkServices(root).errors).toEqual([
    '.github/CODEOWNERS has no owner for events/inventory/. Add a line such as "/events/inventory/ @owner".'
  ]);
});

test('checkServices reads domains from the folders, so a new folder is caught', () => {
  const codeowners = '/events/orders/ @maintainer\n';
  const root = writeRegistry({ domains: ['orders'], codeowners });
  expect(checkServices(root).errors).toEqual([]);

  fs.mkdirSync(path.join(root, 'events', 'payments'));
  expect(checkServices(root).errors).toHaveLength(1);
});

test('checkServices does not count a catch-all entry as a domain entry', () => {
  const root = writeRegistry({ domains: ['orders'], codeowners: '* @maintainer\n' });

  expect(checkServices(root).errors).toHaveLength(1);
});

test('checkServices ignores comments, and a commented-out entry does not count', () => {
  const root = writeRegistry({
    domains: ['orders', 'billing'],
    codeowners: '# /events/billing/ @maintainer\n/events/orders/ @maintainer # the orders team\n'
  });

  expect(checkServices(root).errors).toEqual([
    '.github/CODEOWNERS has no owner for events/billing/. Add a line such as "/events/billing/ @owner".'
  ]);
});

test('checkServices requires an owner on the entry', () => {
  const root = writeRegistry({ domains: ['orders'], codeowners: '/events/orders/\n' });

  expect(checkServices(root).errors).toHaveLength(1);
});

test('checkServices accepts /events/{domain} without a trailing slash and /** forms', () => {
  const root = writeRegistry({
    domains: ['orders', 'billing'],
    codeowners: '/events/orders @maintainer\n/events/billing/** @maintainer\n'
  });

  expect(checkServices(root).errors).toEqual([]);
});

test('checkServices fails when CODEOWNERS is missing', () => {
  const root = writeRegistry({ domains: ['orders'], codeowners: null });

  expect(checkServices(root).errors).toEqual(['.github/CODEOWNERS is missing']);
});

test('checkServices fails on a duplicate service name', () => {
  const root = writeRegistry({
    domains: [],
    codeowners: '',
    services: [{ name: 'orders-service' }, { name: 'orders-service' }]
  });

  expect(checkServices(root).errors).toEqual([
    'conventions/services.json lists "orders-service" more than once'
  ]);
});

test('checkServices fails on a service name that breaks the naming rule', () => {
  const root = writeRegistry({
    domains: [],
    codeowners: '',
    services: [{ name: 'orders-service' }, { name: 'Billing' }, { name: 'shipping' }]
  });

  const errors = checkServices(root).errors;
  expect(errors).toHaveLength(2);
  expect(errors[0]).toContain('"Billing" must be lowercase kebab-case ending in -service');
  expect(errors[1]).toContain('"shipping" must be lowercase kebab-case ending in -service');
});

test('checkServices fails on an entry without a name and on a missing services array', () => {
  const noName = writeRegistry({ domains: [], codeowners: '', services: [{ description: 'x' }] });
  expect(checkServices(noName).errors[0]).toContain('services[0] must have a "name" string');

  const notArray = writeRegistry({ domains: [], codeowners: '', services: { name: 'orders-service' } });
  expect(checkServices(notArray).errors).toEqual([
    'conventions/services.json must contain a "services" array'
  ]);
});

test('the real registry has a valid services list, CODEOWNERS coverage, and known owners and consumers', () => {
  expect(checkServices(repositoryRoot).errors).toEqual([]);

  const schemas = findAllSchemas(path.join(repositoryRoot, 'events'));
  expect(schemas.length).toBeGreaterThan(0);

  for (const schemaPath of schemas) {
    const { errors } = validateSchema(schemaPath);
    expect(errors.filter(error => error.includes('services.json') || error.includes('kebab-case'))).toEqual([]);
  }
});

/**
 * Run validateAllSchemas against a temp registry. It finds the registry from the
 * working directory, and it writes a report next to the validator, which is stubbed.
 * @param {string} root
 */
function runAllSchemas(root) {
  const originalCwd = process.cwd();
  const realWrite = fs.writeFileSync;
  jest.spyOn(fs, 'writeFileSync').mockImplementation((file, ...rest) => {
    if (String(file).endsWith('validation-report.json')) {
      return undefined;
    }
    return realWrite(file, ...rest);
  });

  process.chdir(root);
  try {
    return validateAllSchemas();
  } finally {
    process.chdir(originalCwd);
  }
}

/**
 * Two events in one registry, so a per-event repeat would show up twice.
 * @param {{ services: string[]|null }} options
 * @returns {string} registry root
 */
function writeTwoEventRegistry(options) {
  const schemaPath = writeEvent({}, {}, options);
  const root = rootOf(schemaPath);
  fs.cpSync(
    path.dirname(schemaPath),
    path.join(root, 'events', 'orders', 'OrderCreated', 'v2'),
    { recursive: true }
  );
  return root;
}

test('--all reports a missing services list once, not once per event', () => {
  const result = runAllSchemas(writeTwoEventRegistry({ services: null }));

  expect(result.totalSchemas).toBe(2);
  expect(result.servicesErrors).toEqual(['conventions/services.json is missing']);

  const announcements = console.log.mock.calls
    .filter(([message]) => String(message).includes('The services list is broken'));
  expect(announcements).toHaveLength(1);

  for (const failed of result.errors) {
    expect(failed.errors.filter(error => error.includes('services.json'))).toEqual([]);
  }
});

test('--all names each broken entry in the services list once', () => {
  const result = runAllSchemas(writeTwoEventRegistry({
    services: [...DEFAULT_SERVICES, 'Bad_Service']
  }));

  expect(result.servicesErrors).toHaveLength(1);
  expect(result.servicesErrors[0]).toContain('"Bad_Service"');

  for (const failed of result.errors) {
    expect(failed.errors.filter(error => error.includes('services.json'))).toEqual([]);
  }
});

test('--all still checks owners and consumers when the list is fine', () => {
  const root = writeTwoEventRegistry({ services: DEFAULT_SERVICES });
  const metadataPath = path.join(root, 'events', 'orders', 'OrderCreated', 'v1', 'metadata.json');
  const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  fs.writeFileSync(metadataPath, JSON.stringify({ ...metadata, consumers: ['ghost-service'] }));

  const result = runAllSchemas(root);

  expect(result.servicesErrors).toEqual([]);
  const messages = result.errors.flatMap(failed => failed.errors);
  expect(messages.filter(error => error.includes('"ghost-service" is not in conventions/services.json'))).toHaveLength(1);
});
