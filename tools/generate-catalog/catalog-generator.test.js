const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { eventsDirectory } = require('../validate-schema-helpers');

const script = path.join(__dirname, 'catalog-generator.js');

/** @type {string[]} */
const tempDirs = [];

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
  tempDirs.push(dir);
  return dir;
}

/**
 * @param {string[]} args
 */
function run(args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
}

/**
 * @param {string} html
 * @param {string} id
 */
function article(html, id) {
  const match = html.match(new RegExp(`<article id="${id}">[\\s\\S]*?</article>`));
  if (!match) {
    throw new Error(`Missing article ${id}`);
  }
  return match[0];
}

/**
 * @param {string} root
 * @param {string} domain
 * @param {string} eventName
 * @param {string} version
 * @param {object} metadata
 */
function writeVersion(root, domain, eventName, version, metadata) {
  const versionDir = path.join(root, 'events', domain, eventName, version);
  fs.mkdirSync(path.join(versionDir, 'examples'), { recursive: true });
  fs.writeFileSync(path.join(versionDir, 'schema.json'), '{}\n');
  fs.writeFileSync(path.join(versionDir, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`);
  fs.writeFileSync(path.join(versionDir, 'examples', 'sample.json'), '{}\n');
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the catalog lists every production version with status, owner, and consumers', () => {
  const output = tempDir();
  const result = run(['--events', eventsDirectory(), '--output', output]);
  expect(result.status).toBe(0);

  const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  expect(html).not.toContain('InvalidTestEvent');

  const expected = [
    {
      id: 'billing-InvoiceIssued-v1',
      owner: 'billing-service',
      consumers: ['notification-service', 'accounting-service', 'analytics-service'],
      schema: 'events/billing/InvoiceIssued/v1/schema.json',
      example: 'events/billing/InvoiceIssued/v1/examples/sample.json'
    },
    {
      id: 'orders-OrderCancelled-v1',
      owner: 'orders-service',
      consumers: ['billing-service', 'inventory-service', 'analytics-service'],
      schema: 'events/orders/OrderCancelled/v1/schema.json',
      example: 'events/orders/OrderCancelled/v1/examples/sample.json'
    },
    {
      id: 'orders-OrderCreated-v1',
      owner: 'orders-service',
      consumers: ['billing-service', 'shipping-service', 'analytics-service'],
      schema: 'events/orders/OrderCreated/v1/schema.json',
      example: 'events/orders/OrderCreated/v1/examples/sample.json'
    },
    {
      id: 'orders-OrderCreated-v2',
      owner: 'orders-service',
      consumers: ['billing-service', 'shipping-service', 'analytics-service', 'notification-service'],
      schema: 'events/orders/OrderCreated/v2/schema.json',
      example: 'events/orders/OrderCreated/v2/examples/sample.json'
    },
    {
      id: 'shipping-ShipmentDispatched-v1',
      owner: 'shipping-service',
      consumers: ['notification-service', 'orders-service', 'analytics-service'],
      schema: 'events/shipping/ShipmentDispatched/v1/schema.json',
      example: 'events/shipping/ShipmentDispatched/v1/examples/sample.json'
    }
  ];

  for (const version of expected) {
    const block = article(html, version.id);
    expect(block).toContain('<dd>active</dd>');
    expect(block).toContain(`<dd>${version.owner}</dd>`);
    for (const consumer of version.consumers) {
      expect(block).toContain(`<dd>${consumer}</dd>`);
    }
    expect(block).toContain(
      `https://github.com/seesharpdev/event-registry/blob/main/${version.schema}`
    );
    expect(block).toContain(
      `https://github.com/seesharpdev/event-registry/blob/main/${version.example}`
    );
  }
});

test('retired and sunset versions stay listed, and the test fixture does not', () => {
  const root = tempDir();
  const output = tempDir();
  writeVersion(root, 'orders', 'OrderArchived', 'v1', {
    owner: 'archive-service',
    domain: 'orders',
    eventName: 'OrderArchived',
    version: 'v1',
    status: 'retired',
    consumers: ['audit-service']
  });
  writeVersion(root, 'billing', 'InvoiceClosed', 'v1', {
    owner: 'billing-service',
    domain: 'billing',
    eventName: 'InvoiceClosed',
    version: 'v1',
    status: 'sunset',
    consumers: ['accounting-service']
  });
  writeVersion(root, 'test', 'InvalidTestEvent', 'v1', {
    owner: 'test-owner',
    domain: 'test',
    eventName: 'InvalidTestEvent',
    version: 'v1',
    status: 'active',
    consumers: ['nobody']
  });

  const result = run(['--events', path.join(root, 'events'), '--output', output]);
  expect(result.status).toBe(0);

  const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const retired = article(html, 'orders-OrderArchived-v1');
  expect(retired).toContain('<dd>retired</dd>');
  expect(retired).toContain('<dd>archive-service</dd>');
  expect(retired).toContain('<dd>audit-service</dd>');

  const sunset = article(html, 'billing-InvoiceClosed-v1');
  expect(sunset).toContain('<dd>sunset</dd>');
  expect(sunset).toContain('<dd>billing-service</dd>');
  expect(sunset).toContain('<dd>accounting-service</dd>');

  expect(html).not.toContain('InvalidTestEvent');
  expect(html).not.toContain('test-owner');
});
