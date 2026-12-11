const fs = require('fs');
const os = require('os');
const path = require('path');
const { validateSchema } = require('./validate-schema');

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
 * @param {object} metadata
 * @param {object} [schemaOverrides]
 * @returns {string}
 */
function writeEvent(metadata, schemaOverrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-'));
  tempDirs.push(root);
  const eventDir = path.join(root, 'events', 'orders', 'OrderCreated', 'v1');
  fs.mkdirSync(path.join(eventDir, 'examples'), { recursive: true });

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
