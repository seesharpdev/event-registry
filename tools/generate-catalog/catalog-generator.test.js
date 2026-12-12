const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const {
  eventsDirectory,
  isExcludedFixture,
  loadJsonFile,
  repositoryRoot
} = require('../validate-schema-helpers');
const { buildEnvelope, compileEnvelopeSchema } = require('../validate-envelope');
const { generateContract } = require('../generate-contracts/dotnet-generator');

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
 * Catalog for the real events, generated once.
 * @type {string|null}
 */
let realOutput = null;

function generateReal() {
  if (!realOutput) {
    realOutput = tempDir();
    const result = run(['--events', eventsDirectory(), '--output', realOutput]);
    expect(result.status).toBe(0);
  }
  return realOutput;
}

/**
 * @param {string} output
 * @param {{ domain: string, eventName: string, version: string }} metadata
 * @returns {string}
 */
function pageFile(output, metadata) {
  return path.join(output, metadata.domain, metadata.eventName, metadata.version, 'index.html');
}

/**
 * @param {string} output
 * @param {object} metadata
 * @returns {string}
 */
function readPage(output, metadata) {
  return fs.readFileSync(pageFile(output, metadata), 'utf8');
}

/**
 * @param {string} html
 * @returns {string}
 */
function unescapeHtml(html) {
  return html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Plain text of a code panel in the examples pane.
 * @param {string} html
 * @param {string} panelId envelope-0, headers, contract, or consumer
 * @returns {string}
 */
function panelCode(html, panelId) {
  const panel = html.match(new RegExp(`<section[^>]*id="panel-${panelId}"[\\s\\S]*?</section>`));
  if (!panel) {
    throw new Error(`Missing panel ${panelId}`);
  }
  const code = panel[0].match(/<code class="lang-[a-z]+">([\s\S]*?)<\/code>/);
  return unescapeHtml(code[1].replace(/<[^>]+>/g, ''));
}

/**
 * Production metadata files. This walk is independent of the generator.
 * @param {string} eventsDir
 * @returns {{ metadata: object, versionDir: string }[]}
 */
function publishedMetadata(eventsDir) {
  const versions = [];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (isExcludedFixture(fullPath)) {
        continue;
      }
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name === 'metadata.json') {
        versions.push({
          metadata: loadJsonFile(fullPath),
          versionDir: path.dirname(fullPath)
        });
      }
    }
  }

  walk(eventsDir);
  return versions;
}

/**
 * Blob prefix from origin, matching the generator's source rather than a fixed owner.
 * @returns {string}
 */
function blobBase() {
  const remote = execFileSync('git', ['remote', 'get-url', 'origin'], {
    cwd: repositoryRoot(),
    encoding: 'utf8'
  }).trim();
  const match = remote.match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/);
  if (!match) {
    throw new Error(`Origin remote is not a GitHub repository: ${remote}`);
  }
  return `https://github.com/${match[1]}/${match[2]}/blob/main`;
}

/**
 * @param {string} root
 * @param {string} domain
 * @param {string} eventName
 * @param {string} version
 * @param {object} metadata
 * @param {object} [schema]
 */
function writeVersion(root, domain, eventName, version, metadata, schema) {
  const versionDir = path.join(root, 'events', domain, eventName, version);
  fs.mkdirSync(path.join(versionDir, 'examples'), { recursive: true });
  fs.writeFileSync(path.join(versionDir, 'schema.json'), `${JSON.stringify(schema || {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: eventName,
    description: `${eventName} happened.`,
    type: 'object',
    properties: { id: { type: 'string', format: 'uuid', description: 'Identifier.' } },
    required: ['id'],
    additionalProperties: false
  }, null, 2)}\n`);
  fs.writeFileSync(path.join(versionDir, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`);
  fs.writeFileSync(
    path.join(versionDir, 'examples', 'sample.json'),
    '{ "id": "11111111-2222-3333-4444-555555555555" }\n'
  );
}

// The catalog of the real events is shared by the tests above, so it is removed at the end.
afterAll(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every production version has a page with status, owner, and consumers', () => {
  const output = generateReal();
  const eventsDir = eventsDirectory();
  const versions = publishedMetadata(eventsDir);
  const prefix = blobBase();
  const repoRoot = path.dirname(path.resolve(eventsDir));

  expect(versions.length).toBeGreaterThan(0);
  expect(fs.existsSync(path.join(output, 'test'))).toBe(false);

  const index = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  expect(index).not.toContain('InvalidTestEvent');

  for (const { metadata, versionDir } of versions) {
    const html = readPage(output, metadata);
    const schemaPath = path.relative(repoRoot, path.join(versionDir, 'schema.json'))
      .split(path.sep)
      .join('/');
    const exampleDir = path.join(versionDir, 'examples');
    const examples = fs.readdirSync(exampleDir).filter(name => fs.statSync(path.join(exampleDir, name)).isFile());

    expect(html).toContain(`<dd>${metadata.status}</dd>`);
    expect(html).toContain(`<dd>${metadata.owner}</dd>`);
    for (const consumer of metadata.consumers) {
      expect(html).toContain(`<dd>${consumer}</dd>`);
    }
    expect(html).toContain(`${prefix}/${schemaPath}`);
    for (const example of examples) {
      const examplePath = path.relative(repoRoot, path.join(exampleDir, example))
        .split(path.sep)
        .join('/');
      expect(html).toContain(`${prefix}/${examplePath}`);
    }
    if (metadata.deprecatedAt) {
      expect(html).toContain(`<dd>${metadata.deprecatedAt}</dd>`);
    } else {
      expect(html).not.toContain('<dt>Deprecated</dt>');
    }
    if (metadata.sunsetDate) {
      expect(html).toContain(`<dd>${metadata.sunsetDate}</dd>`);
    } else {
      expect(html).not.toContain('<dt>Sunset</dt>');
    }

    // The landing page and the navigation of every page link to this version.
    const href = `${metadata.domain}/${metadata.eventName}/${metadata.version}/index.html`;
    expect(index).toContain(`href="${href}"`);
    expect(html).toContain(`href="../../../${href}"`);
    expect(html).toContain('href="../../../catalog.css"');
  }
});

test('the stylesheet and the script are published next to the pages', () => {
  const output = generateReal();
  expect(fs.readFileSync(path.join(output, 'catalog.css'), 'utf8')).toBe(
    fs.readFileSync(path.join(__dirname, 'assets', 'catalog.css'), 'utf8')
  );
  expect(fs.readFileSync(path.join(output, 'catalog.js'), 'utf8')).toBe(
    fs.readFileSync(path.join(__dirname, 'assets', 'catalog.js'), 'utf8')
  );
});

test('the field table lists every property of the schema with its required flag', () => {
  const output = generateReal();
  const metadata = { domain: 'orders', eventName: 'OrderCreated', version: 'v2' };
  const schema = loadJsonFile(path.join(eventsDirectory(), 'orders', 'OrderCreated', 'v2', 'schema.json'));
  const html = readPage(output, metadata);
  const table = html.match(/<table class="fields">[\s\S]*?<\/table>/)[0];
  const rows = table.match(/<tr>[\s\S]*?<\/tr>/g).slice(1);

  for (const name of Object.keys(schema.properties)) {
    const row = rows.find(candidate => candidate.includes(`<code>${name}</code>`));
    expect(row).toBeDefined();
    const required = schema.required.includes(name);
    expect(row).toContain(required ? 'tag required' : 'tag optional');
  }

  expect(table).toContain('<code>items[].productId</code>');
  expect(table).toContain('<code>shippingAddress.country</code>');
  expect(table).toContain('pattern: ^[A-Z]{2}$');
});

test('enum values are listed on the field', () => {
  const output = generateReal();
  const html = readPage(output, { domain: 'orders', eventName: 'OrderCancelled', version: 'v1' });
  expect(html).toContain('<code>fraud_detected</code>');
  expect(html).toContain('<code>admin</code>');
});

test('the example is shown inside a CloudEvents envelope that validates', () => {
  const output = generateReal();
  const validateEnvelope = compileEnvelopeSchema();

  for (const { metadata, versionDir } of publishedMetadata(eventsDirectory())) {
    const html = readPage(output, metadata);
    const shown = JSON.parse(panelCode(html, 'envelope-0'));
    const sample = loadJsonFile(path.join(versionDir, 'examples', 'sample.json'));

    expect(shown).toEqual(buildEnvelope(metadata, sample));
    expect(validateEnvelope(shown)).toBe(true);
    expect(shown.type).toBe(`${metadata.domain}.${metadata.eventName}.${metadata.version}`);
    expect(shown.source).toBe(`/services/${metadata.owner}`);
    expect(shown.data).toEqual(sample);
  }
});

test('the headers panel shows the attributes as cloudEvents_ headers without the payload', () => {
  const output = generateReal();
  const html = readPage(output, { domain: 'orders', eventName: 'OrderCreated', version: 'v1' });
  const headers = panelCode(html, 'headers');

  expect(headers).toContain('cloudEvents_type: orders.OrderCreated.v1');
  expect(headers).toContain('cloudEvents_source: /services/orders-service');
  expect(headers).not.toContain('cloudEvents_data:');
  expect(headers).not.toContain('orderId');

  // The wording follows conventions/envelope.md: headers on MassTransit's own envelope.
  const panel = html.match(/<section[^>]*id="panel-headers"[\s\S]*?<\/section>/)[0];
  expect(panel).toContain("CloudEvents-style headers on MassTransit's own envelope");
  expect(panel).toContain('not a CloudEvents binary-mode message');
  expect(panel).not.toContain('message body');
});

test('the search data of each event holds its fields, owner, consumers and status in lower case', () => {
  const output = generateReal();
  const html = readPage(output, { domain: 'orders', eventName: 'OrderCreated', version: 'v2' });
  const entries = [...html.matchAll(/<li class="nav-event" data-search="([^"]*)">/g)]
    .map(match => unescapeHtml(match[1]));
  const entry = entries.find(text => text.startsWith('orders ordercreated '));

  expect(entries).toHaveLength(publishedMetadata(eventsDirectory())
    .map(({ metadata }) => `${metadata.domain}/${metadata.eventName}`)
    .filter((name, index, all) => all.indexOf(name) === index).length);
  expect(entry).toBeDefined();
  expect(entry).toBe(entry.toLowerCase());

  // Top-level fields of every version, nested paths, producer, consumers and status.
  const orderCreated = publishedMetadata(eventsDirectory())
    .filter(({ metadata }) => metadata.eventName === 'OrderCreated');
  for (const { metadata, versionDir } of orderCreated) {
    const schema = loadJsonFile(path.join(versionDir, 'schema.json'));
    for (const name of Object.keys(schema.properties)) {
      expect(entry).toContain(name.toLowerCase());
    }
    expect(entry).toContain(metadata.owner);
    expect(entry).toContain(metadata.status);
    for (const consumer of metadata.consumers) {
      expect(entry).toContain(consumer);
    }
  }
  expect(entry).toContain('shippingaddress.country');
  expect(entry).toContain('items[].productid');
});

test('a diff with a nested change is not reported as backward compatible', () => {
  const root = tempDir();
  const output = tempDir();
  const metadata = version => ({
    owner: 'orders-service',
    domain: 'orders',
    eventName: 'OrderMoved',
    version,
    status: 'active',
    consumers: []
  });
  const schema = zipType => ({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'OrderMoved',
    type: 'object',
    properties: {
      address: {
        type: 'object',
        properties: { zip: { type: zipType } },
        required: ['zip']
      }
    },
    required: ['address'],
    additionalProperties: false
  });
  writeVersion(root, 'orders', 'OrderMoved', 'v1', metadata('v1'), schema('string'));
  writeVersion(root, 'orders', 'OrderMoved', 'v2', metadata('v2'), schema('integer'));

  const result = run(['--events', path.join(root, 'events'), '--output', output]);
  expect(result.status).toBe(0);

  const v2 = readPage(output, { domain: 'orders', eventName: 'OrderMoved', version: 'v2' });
  expect(v2).toContain('class="verdict-unknown"');
  expect(v2).toContain('Compatibility with v1 is not fully known');
  expect(v2).not.toContain('Backward compatible');
  expect(v2).not.toContain('Breaking changes from');
  expect(v2).toContain('<code>address.zip</code>');
  expect(v2).not.toContain('tag compatible');
  expect(v2).not.toContain('tag breaking');
});

test('a breaking top-level change is reported as breaking', () => {
  const root = tempDir();
  const output = tempDir();
  const metadata = version => ({
    owner: 'orders-service',
    domain: 'orders',
    eventName: 'OrderShrunk',
    version,
    status: 'active',
    consumers: []
  });
  const schema = fields => ({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'OrderShrunk',
    type: 'object',
    properties: Object.fromEntries(fields.map(name => [name, { type: 'string' }])),
    required: fields,
    additionalProperties: false
  });
  writeVersion(root, 'orders', 'OrderShrunk', 'v1', metadata('v1'), schema(['id', 'note']));
  writeVersion(root, 'orders', 'OrderShrunk', 'v2', metadata('v2'), schema(['id']));

  expect(run(['--events', path.join(root, 'events'), '--output', output]).status).toBe(0);

  const v2 = readPage(output, { domain: 'orders', eventName: 'OrderShrunk', version: 'v2' });
  expect(v2).toContain('class="verdict-breaking"');
  expect(v2).toContain('Breaking changes from v1.');
  expect(v2).not.toContain('Backward compatible');
});

describe('writePage', () => {
  const { writePage } = require('./catalog-generator');

  test('writes a nested page inside the output directory', () => {
    const output = tempDir();
    writePage(output, { path: 'orders/OrderCreated/v1/index.html', html: 'ok' });
    expect(fs.readFileSync(path.join(output, 'orders', 'OrderCreated', 'v1', 'index.html'), 'utf8')).toBe('ok');
  });

  test('accepts a folder whose name only starts with two dots', () => {
    const output = tempDir();
    writePage(output, { path: '..notes/index.html', html: 'ok' });
    expect(fs.existsSync(path.join(output, '..notes', 'index.html'))).toBe(true);
  });

  test.each([
    ['a parent directory', '../escape.html'],
    ['a parent reached through a folder', 'orders/../../escape.html'],
    ['the output directory itself', '.'],
    ['a deeper parent', '../../escape.html']
  ])('refuses %s', (label, pagePath) => {
    const parent = tempDir();
    const output = path.join(parent, 'site');
    fs.mkdirSync(output);

    expect(() => writePage(output, { path: pagePath, html: 'x' }))
      .toThrow(/Refusing to write a page outside the output directory/);
    expect(fs.readdirSync(parent)).toEqual(['site']);
    expect(fs.readdirSync(output)).toEqual([]);
  });

  test('refuses an absolute path outside the output directory', () => {
    const parent = tempDir();
    const output = path.join(parent, 'site');
    fs.mkdirSync(output);
    const outside = path.join(parent, 'elsewhere.html');

    expect(() => writePage(output, { path: outside, html: 'x' }))
      .toThrow(/Refusing to write a page outside the output directory/);
    expect(fs.existsSync(outside)).toBe(false);
  });

  test('refuses a sibling folder that shares the output directory name as a prefix', () => {
    const parent = tempDir();
    const output = path.join(parent, 'site');
    fs.mkdirSync(output);

    expect(() => writePage(output, { path: '../site-other/index.html', html: 'x' }))
      .toThrow(/Refusing to write a page outside the output directory/);
    expect(fs.existsSync(path.join(parent, 'site-other'))).toBe(false);
  });
});

test('the C# contract on the page is the file the generator writes', () => {
  const output = generateReal();
  const metadata = { domain: 'orders', eventName: 'OrderCreated', version: 'v2' };
  const schemaPath = path.join(eventsDirectory(), 'orders', 'OrderCreated', 'v2', 'schema.json');
  const generated = tempDir();

  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  let result;
  try {
    result = generateContract(schemaPath, generated, {});
  } finally {
    log.mockRestore();
  }
  expect(result.success).toBe(true);

  const written = fs.readFileSync(result.outputPath, 'utf8').replace(/\r\n?/g, '\n').trim();
  expect(panelCode(readPage(output, metadata), 'contract')).toBe(written);
});

test('the consumer snippet names the contract and its namespace', () => {
  const output = generateReal();
  const html = readPage(output, { domain: 'orders', eventName: 'OrderCreated', version: 'v2' });
  const consumer = panelCode(html, 'consumer');

  expect(consumer).toContain('using EventContracts.Orders.V2;');
  expect(consumer).toContain('public class OrderCreatedConsumer : IConsumer<OrderCreated>');
  expect(consumer).toContain('orders.OrderCreated.v2');
});

test('the consumer tab says what the snippet needs and how to register it, outside the code', () => {
  const output = generateReal();

  for (const { metadata } of publishedMetadata(eventsDirectory())) {
    const html = readPage(output, metadata);
    const panel = html.match(/<section[^>]*id="panel-consumer"[\s\S]*?<\/section>/)[0];
    const notes = panel.match(/<div class="prereq">[\s\S]*?<\/div>/)[0];

    expect(notes).toContain('Prerequisites and registration');
    expect(notes).toContain('EventContracts</code> package and <code>MassTransit');
    expect(notes).toContain('implicit usings');
    expect(notes).toContain(`<code>x.AddConsumer&lt;${metadata.eventName}Consumer&gt;();</code>`);
    expect(notes).toContain('npm run generate-consumers');

    // The notes come after the code block and are not part of it, so Copy leaves them out.
    const code = panel.match(/<div class="code">[\s\S]*?<\/pre>\s*<\/div>/)[0];
    expect(code).not.toContain('Prerequisites');
    expect(panel.indexOf(code)).toBeLessThan(panel.indexOf(notes));
    expect(panelCode(html, 'consumer')).not.toContain('AddConsumer');
  }
});

test('a later version lists what changed from the one before it', () => {
  const output = generateReal();
  const v2 = readPage(output, { domain: 'orders', eventName: 'OrderCreated', version: 'v2' });
  const v1 = readPage(output, { domain: 'orders', eventName: 'OrderCreated', version: 'v1' });

  expect(v2).toContain('Changes from v1');
  expect(v2).toMatch(/diff-added"><span class="kind">added<\/span> <code>shippingAddress<\/code>/);
  expect(v2).toMatch(/diff-added"><span class="kind">added<\/span> <code>customerEmail<\/code>/);
  expect(v2).not.toMatch(/<code>shippingAddress\.street<\/code> \(/);
  expect(v2).toContain('Backward compatible with v1.');
  expect(v1).toContain('First version of this event.');
});

test('the version switcher links the sibling versions and marks the current one', () => {
  const output = generateReal();
  const html = readPage(output, { domain: 'orders', eventName: 'OrderCreated', version: 'v2' });
  const switcher = html.match(/<nav class="switcher"[\s\S]*?<\/nav>/)[0];

  expect(switcher).toContain('href="../../../orders/OrderCreated/v1/index.html"');
  expect(switcher).toMatch(/href="..\/..\/..\/orders\/OrderCreated\/v2\/index.html" aria-current="page"/);
});

test('links from the first catalog still reach the page of that version', () => {
  const output = generateReal();
  const index = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const attribute = index.match(/<body data-redirects="([^"]*)"/);
  const redirects = JSON.parse(unescapeHtml(attribute[1]));

  expect(redirects['orders-OrderCreated-v2']).toBe('orders/OrderCreated/v2/index.html');
  for (const { metadata } of publishedMetadata(eventsDirectory())) {
    const id = `${metadata.domain}-${metadata.eventName}-${metadata.version}`;
    expect(fs.existsSync(path.join(output, redirects[id]))).toBe(true);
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
    deprecatedAt: '2026-01-01',
    consumers: ['audit-service']
  });
  writeVersion(root, 'billing', 'InvoiceClosed', 'v1', {
    owner: 'billing-service',
    domain: 'billing',
    eventName: 'InvoiceClosed',
    version: 'v1',
    status: 'sunset',
    sunsetDate: '2026-12-01',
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

  const retired = readPage(output, { domain: 'orders', eventName: 'OrderArchived', version: 'v1' });
  expect(retired).toContain('<dd>retired</dd>');
  expect(retired).toContain('tag status-retired');
  expect(retired).toContain('<dd>archive-service</dd>');
  expect(retired).toContain('<dd>audit-service</dd>');
  expect(retired).toContain('<dt>Deprecated</dt>');
  expect(retired).toContain('<dd>2026-01-01</dd>');
  expect(retired).not.toContain('<dt>Sunset</dt>');

  const sunset = readPage(output, { domain: 'billing', eventName: 'InvoiceClosed', version: 'v1' });
  expect(sunset).toContain('<dd>sunset</dd>');
  expect(sunset).toContain('<dd>billing-service</dd>');
  expect(sunset).toContain('<dd>accounting-service</dd>');
  expect(sunset).toContain('<dt>Sunset</dt>');
  expect(sunset).toContain('<dd>2026-12-01</dd>');
  expect(sunset).not.toContain('<dt>Deprecated</dt>');

  expect(fs.existsSync(path.join(output, 'test'))).toBe(false);
  const index = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  expect(index).toContain('OrderArchived');
  expect(index).not.toContain('InvalidTestEvent');
  expect(index).not.toContain('test-owner');
});

test('text from metadata and schemas is escaped', () => {
  const root = tempDir();
  const output = tempDir();
  writeVersion(root, 'orders', 'OrderNoted', 'v1', {
    owner: 'orders-service',
    domain: 'orders',
    eventName: 'OrderNoted',
    version: 'v1',
    status: 'active',
    consumers: ['<img src=x onerror=alert(1)>'],
    notes: '<script>alert(2)</script>'
  }, {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'OrderNoted',
    description: 'Says <b>hello</b>.',
    type: 'object',
    properties: {
      note: { type: 'string', enum: ['<i>a</i>'], description: '<u>note</u>' }
    },
    required: ['note'],
    additionalProperties: false
  });
  fs.writeFileSync(
    path.join(root, 'events', 'orders', 'OrderNoted', 'v1', 'examples', 'sample.json'),
    '{ "note": "<script>alert(3)</script>" }\n'
  );

  const result = run(['--events', path.join(root, 'events'), '--output', output]);
  expect(result.status).toBe(0);

  const html = readPage(output, { domain: 'orders', eventName: 'OrderNoted', version: 'v1' });
  expect(html).not.toContain('<img src=x');
  expect(html).not.toContain('<script>alert');
  expect(html).not.toContain('<b>hello</b>');
  expect(html).not.toContain('<u>note</u>');
  expect(html).not.toContain('<i>a</i>');
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(html).toContain('&lt;script&gt;alert(3)&lt;/script&gt;');
});

test('a schema keyword the table cannot follow is flagged, not dropped', () => {
  const root = tempDir();
  const output = tempDir();
  writeVersion(root, 'orders', 'OrderTagged', 'v1', {
    owner: 'orders-service',
    domain: 'orders',
    eventName: 'OrderTagged',
    version: 'v1',
    status: 'active',
    consumers: []
  }, {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'OrderTagged',
    type: 'object',
    properties: {
      tag: { oneOf: [{ type: 'string' }, { type: 'integer' }], description: 'Either.' }
    },
    required: ['tag'],
    additionalProperties: false
  });
  fs.writeFileSync(
    path.join(root, 'events', 'orders', 'OrderTagged', 'v1', 'examples', 'sample.json'),
    '{ "tag": "a" }\n'
  );

  const result = run(['--events', path.join(root, 'events'), '--output', output]);
  expect(result.status).toBe(0);

  const html = readPage(output, { domain: 'orders', eventName: 'OrderTagged', version: 'v1' });
  expect(html).toContain('<code>tag</code>');
  expect(html).toContain('Uses schema keywords this table does not show');
});

test('an object with properties and oneOf is flagged once and its fields are listed, with no change in an identical next version', () => {
  const root = tempDir();
  const output = tempDir();
  const metadata = version => ({
    owner: 'orders-service',
    domain: 'orders',
    eventName: 'OrderPaid',
    version,
    status: 'active',
    consumers: []
  });
  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'OrderPaid',
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      payment: {
        type: 'object',
        description: 'Card or bank transfer.',
        oneOf: [{ required: ['card'] }, { required: ['iban'] }],
        properties: {
          card: { type: 'string', description: 'Card token.' },
          iban: { type: 'string', description: 'Bank account.' },
          reference: { type: 'string' }
        },
        required: ['reference']
      }
    },
    required: ['id', 'payment'],
    additionalProperties: false
  };
  writeVersion(root, 'orders', 'OrderPaid', 'v1', metadata('v1'), schema);
  writeVersion(root, 'orders', 'OrderPaid', 'v2', metadata('v2'), schema);
  for (const version of ['v1', 'v2']) {
    fs.writeFileSync(
      path.join(root, 'events', 'orders', 'OrderPaid', version, 'examples', 'sample.json'),
      '{ "id": "11111111-2222-3333-4444-555555555555", "payment": { "card": "tok", "reference": "r" } }\n'
    );
  }

  expect(run(['--events', path.join(root, 'events'), '--output', output]).status).toBe(0);

  const v1 = readPage(output, { domain: 'orders', eventName: 'OrderPaid', version: 'v1' });
  const rows = v1.match(/<table class="fields">[\s\S]*?<\/table>/)[0].match(/<tr>[\s\S]*?<\/tr>/g).slice(1);
  const row = path => rows.find(candidate => candidate.includes(`<code>${path}</code>`));

  expect(rows).toHaveLength(5);
  expect(row('payment')).toContain('tag required');
  expect(row('payment')).toContain('Uses schema keywords this table does not show');
  expect(row('payment.card')).toContain('tag optional');
  expect(row('payment.iban')).toContain('tag optional');
  expect(row('payment.reference')).toContain('tag required');
  // Only the flagged object carries the note, not its children.
  expect(v1.match(/Uses schema keywords this table does not show/g)).toHaveLength(1);

  const v2 = readPage(output, { domain: 'orders', eventName: 'OrderPaid', version: 'v2' });
  expect(v2).toContain('No field changes.');
  expect(v2).toContain('Backward compatible with v1.');
  expect(v2).not.toContain('class="diff"');
});

test('an unknown argument fails', () => {
  const result = run(['--nope']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Unknown argument');
});
