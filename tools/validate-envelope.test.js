const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  EXAMPLE_ATTRIBUTES,
  buildEnvelope,
  compileEnvelopeSchema,
  validateEventEnvelope,
  validateAllEnvelopes
} = require('./validate-envelope');
const { eventTypeFor, eventSourceFor, EVENT_TYPE_PATTERN } = require('./validate-schema-helpers');

const repositoryRoot = path.join(__dirname, '..');

/** @type {string[]} */
const tempDirs = [];

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Writes a one-event registry. The envelope schema is copied from the real one.
 * @param {{ metadata?: object, example?: object, services?: string[] }} [overrides]
 * @returns {{ root: string, schemaPath: string }}
 */
function writeRegistry(overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'envelope-'));
  tempDirs.push(root);

  fs.mkdirSync(path.join(root, 'envelope', 'v1'), { recursive: true });
  fs.copyFileSync(
    path.join(repositoryRoot, 'envelope', 'v1', 'envelope.schema.json'),
    path.join(root, 'envelope', 'v1', 'envelope.schema.json')
  );

  fs.mkdirSync(path.join(root, 'conventions'), { recursive: true });
  const services = overrides.services || ['orders-service'];
  fs.writeFileSync(
    path.join(root, 'conventions', 'services.json'),
    JSON.stringify({ services: services.map(name => ({ name })) })
  );

  const versionDir = path.join(root, 'events', 'orders', 'OrderCreated', 'v1');
  fs.mkdirSync(path.join(versionDir, 'examples'), { recursive: true });
  fs.writeFileSync(path.join(versionDir, 'schema.json'), JSON.stringify({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'OrderCreated',
    description: 'Event emitted when a new order is created.',
    type: 'object',
    properties: {
      orderId: { type: 'string', format: 'uuid', description: 'Unique identifier of the order.' }
    },
    required: ['orderId'],
    additionalProperties: false
  }));
  fs.writeFileSync(path.join(versionDir, 'metadata.json'), JSON.stringify({
    owner: 'orders-service',
    domain: 'orders',
    eventName: 'OrderCreated',
    version: 'v1',
    status: 'active',
    introducedIn: '2026-03-05',
    consumers: [],
    ...overrides.metadata
  }));
  fs.writeFileSync(
    path.join(versionDir, 'examples', 'sample.json'),
    JSON.stringify(overrides.example || { orderId: '11111111-1111-4111-8111-111111111111' })
  );

  return { root, schemaPath: path.join(versionDir, 'schema.json') };
}

function check(registry) {
  return validateEventEnvelope(registry.schemaPath, {
    validateEnvelope: compileEnvelopeSchema(registry.root)
  });
}

test('type is domain, event name and version, and equals the routing key format', () => {
  const type = eventTypeFor({ domain: 'orders', eventName: 'OrderCreated', version: 'v1' });
  expect(type).toBe('orders.OrderCreated.v1');
  expect(type).toMatch(EVENT_TYPE_PATTERN);
  expect(eventTypeFor({ domain: 'customer-support', eventName: 'TicketOpened', version: 'v12' }))
    .toMatch(EVENT_TYPE_PATTERN);
});

test('the type pattern rejects a prefix, a missing version and the wrong case', () => {
  for (const bad of ['com.acme.orders.OrderCreated.v1', 'orders.OrderCreated', 'Orders.OrderCreated.v1',
    'orders.orderCreated.v1', 'orders.OrderCreated.V1', 'orders.OrderCreated.v1.0']) {
    expect(bad).not.toMatch(EVENT_TYPE_PATTERN);
  }
});

test('source is /services/{owner}', () => {
  expect(eventSourceFor('orders-service')).toBe('/services/orders-service');
});

test('every example in the registry is a valid envelope', () => {
  const result = validateAllEnvelopes(repositoryRoot);

  expect(result.errors).toEqual([]);
  expect(result.failed).toEqual([]);
  expect(result.total).toBeGreaterThan(1);
});

test('the built envelope carries the CloudEvents attributes and the payload as data', () => {
  const data = { orderId: '11111111-1111-4111-8111-111111111111' };
  const envelope = buildEnvelope(
    { domain: 'orders', eventName: 'OrderCreated', version: 'v1', owner: 'orders-service' },
    data
  );

  expect(envelope).toEqual({
    specversion: '1.0',
    id: EXAMPLE_ATTRIBUTES.id,
    source: '/services/orders-service',
    type: 'orders.OrderCreated.v1',
    time: EXAMPLE_ATTRIBUTES.time,
    datacontenttype: 'application/json',
    correlationid: EXAMPLE_ATTRIBUTES.correlationid,
    traceparent: EXAMPLE_ATTRIBUTES.traceparent,
    data
  });
});

test('an override replaces an example attribute but never the payload', () => {
  const envelope = buildEnvelope(
    { domain: 'orders', eventName: 'OrderCreated', version: 'v2', owner: 'orders-service' },
    { orderId: 'x' },
    { id: 'custom', data: 'ignored' }
  );

  expect(envelope.id).toBe('custom');
  expect(envelope.data).toEqual({ orderId: 'x' });
  expect(envelope.type).toBe('orders.OrderCreated.v2');
});

test('a registry event passes', () => {
  const result = check(writeRegistry());

  expect(result.errors).toEqual([]);
  expect(result.examples).toBe(1);
});

test('an owner that is not a listed service fails because source would be wrong', () => {
  const result = check(writeRegistry({ metadata: { owner: 'ghost-service' } }));

  expect(result.errors.some(message => message.includes('/services/ghost-service'))).toBe(true);
});

test('an owner that breaks the service name rule fails the envelope schema', () => {
  const result = check(writeRegistry({ metadata: { owner: 'Orders' }, services: ['Orders'] }));

  expect(result.errors.some(message => message.includes('/source'))).toBe(true);
});

test('metadata that disagrees with the folder fails because type would not match the path', () => {
  const result = check(writeRegistry({ metadata: { version: 'v2' } }));

  expect(result.errors.some(message => message.includes('orders.OrderCreated.v2')
    && message.includes('orders.OrderCreated.v1'))).toBe(true);
});

test('a domain the type pattern cannot express fails', () => {
  const registry = writeRegistry();
  const versionDir = path.dirname(registry.schemaPath);
  const renamed = path.join(registry.root, 'events', 'order_management');
  fs.renameSync(path.join(registry.root, 'events', 'orders'), renamed);
  const schemaPath = path.join(renamed, 'OrderCreated', 'v1', 'schema.json');
  expect(fs.existsSync(path.join(versionDir, 'schema.json'))).toBe(false);

  const result = validateEventEnvelope(schemaPath, {
    validateEnvelope: compileEnvelopeSchema(registry.root)
  });

  expect(result.errors.some(message => message.includes('/type'))).toBe(true);
});

test('an example that does not match the event schema fails as data', () => {
  const result = check(writeRegistry({ example: { orderId: 'not-a-uuid' } }));

  expect(result.errors.some(message => message.includes('as data of orders.OrderCreated.v1'))).toBe(true);
});

const REQUIRED_ATTRIBUTES = ['specversion', 'id', 'source', 'type', 'time', 'datacontenttype', 'data'];

function validEnvelope() {
  return buildEnvelope(
    { domain: 'orders', eventName: 'OrderCreated', version: 'v1', owner: 'orders-service' },
    { orderId: 'x' }
  );
}

test.each(REQUIRED_ATTRIBUTES)('the envelope schema rejects an envelope without %s', attribute => {
  const validate = compileEnvelopeSchema(repositoryRoot);
  const envelope = validEnvelope();
  expect(validate(envelope)).toBe(true);

  delete envelope[attribute];

  expect(validate(envelope)).toBe(false);
  expect((validate.errors || []).some(error => error.keyword === 'required'
    && error.params.missingProperty === attribute)).toBe(true);
});

test('the envelope schema requires exactly the attributes CloudEvents requires, plus the ones the registry fixes', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'envelope', 'v1', 'envelope.schema.json'), 'utf8'));

  expect([...schema.required].sort()).toEqual([...REQUIRED_ATTRIBUTES].sort());
});

test('the envelope schema accepts an envelope without the optional attributes', () => {
  const validate = compileEnvelopeSchema(repositoryRoot);
  const envelope = validEnvelope();
  delete envelope.correlationid;
  delete envelope.traceparent;

  expect(validate(envelope)).toBe(true);
});

test('tracestate is only valid together with traceparent', () => {
  const validate = compileEnvelopeSchema(repositoryRoot);
  const traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';

  const both = { ...validEnvelope(), traceparent, tracestate: 'vendor=value' };
  expect(validate(both)).toBe(true);

  const withoutTraceparent = { ...validEnvelope(), tracestate: 'vendor=value' };
  delete withoutTraceparent.traceparent;
  expect(validate(withoutTraceparent)).toBe(false);
  expect((validate.errors || []).some(error => error.keyword === 'dependentRequired'
    && error.params.missingProperty === 'traceparent')).toBe(true);

  const traceparentOnly = { ...validEnvelope(), traceparent };
  expect(validate(traceparentOnly)).toBe(true);
});

test('the envelope schema rejects an unknown attribute and malformed values', () => {
  const validate = compileEnvelopeSchema(repositoryRoot);
  const valid = validEnvelope();
  expect(validate(valid)).toBe(true);

  expect(validate({ ...valid, correlationId: 'camelCase is not a CloudEvents attribute name' })).toBe(false);
  expect(validate({ ...valid, specversion: '0.3' })).toBe(false);
  expect(validate({ ...valid, correlationid: 'not-a-uuid' })).toBe(false);
  expect(validate({ ...valid, traceparent: 'not-a-traceparent' })).toBe(false);
  expect(validate({ ...valid, id: 'not-a-uuid' })).toBe(false);
  expect(validate({ ...valid, time: 'yesterday' })).toBe(false);
  expect(validate({ ...valid, source: 'orders-service' })).toBe(false);
});

test('a missing envelope schema is reported, not thrown, by the whole-registry check', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'envelope-'));
  tempDirs.push(root);

  const result = validateAllEnvelopes(root);

  expect(result.errors).toEqual(['envelope\\v1\\envelope.schema.json is missing'.replace(/\\/g, path.sep)]);
});
