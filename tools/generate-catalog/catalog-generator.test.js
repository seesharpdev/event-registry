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
 * @param {object} metadata
 * @returns {string}
 */
function articleId(metadata) {
  return `${metadata.domain}-${metadata.eventName}-${metadata.version}`
    .replace(/[^A-Za-z0-9-]/g, '');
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
  const eventsDir = eventsDirectory();
  const versions = publishedMetadata(eventsDir);
  const prefix = blobBase();
  const repoRoot = path.dirname(path.resolve(eventsDir));

  expect(versions.length).toBeGreaterThan(0);
  expect(html.match(/<article /g)).toHaveLength(versions.length);
  expect(html).not.toContain('InvalidTestEvent');

  for (const version of versions) {
    const { metadata, versionDir } = version;
    const block = article(html, articleId(metadata));
    const schemaPath = path.relative(repoRoot, path.join(versionDir, 'schema.json'))
      .split(path.sep)
      .join('/');
    const exampleDir = path.join(versionDir, 'examples');
    const examples = fs.readdirSync(exampleDir).filter(name => {
      return fs.statSync(path.join(exampleDir, name)).isFile();
    });

    expect(block).toContain(`<dd>${metadata.status}</dd>`);
    expect(block).toContain(`<dd>${metadata.owner}</dd>`);
    for (const consumer of metadata.consumers) {
      expect(block).toContain(`<dd>${consumer}</dd>`);
    }
    expect(block).toContain(`${prefix}/${schemaPath}`);
    for (const example of examples) {
      const examplePath = path.relative(repoRoot, path.join(exampleDir, example))
        .split(path.sep)
        .join('/');
      expect(block).toContain(`${prefix}/${examplePath}`);
    }
    if (metadata.deprecatedAt) {
      expect(block).toContain(`<dd>${metadata.deprecatedAt}</dd>`);
    } else {
      expect(block).not.toContain('<dt>Deprecated</dt>');
    }
    if (metadata.sunsetDate) {
      expect(block).toContain(`<dd>${metadata.sunsetDate}</dd>`);
    } else {
      expect(block).not.toContain('<dt>Sunset</dt>');
    }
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

  const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const retired = article(html, 'orders-OrderArchived-v1');
  expect(retired).toContain('<dd>retired</dd>');
  expect(retired).toContain('<dd>archive-service</dd>');
  expect(retired).toContain('<dd>audit-service</dd>');
  expect(retired).toContain('<dt>Deprecated</dt>');
  expect(retired).toContain('<dd>2026-01-01</dd>');
  expect(retired).not.toContain('<dt>Sunset</dt>');

  const sunset = article(html, 'billing-InvoiceClosed-v1');
  expect(sunset).toContain('<dd>sunset</dd>');
  expect(sunset).toContain('<dd>billing-service</dd>');
  expect(sunset).toContain('<dd>accounting-service</dd>');
  expect(sunset).toContain('<dt>Sunset</dt>');
  expect(sunset).toContain('<dd>2026-12-01</dd>');
  expect(sunset).not.toContain('<dt>Deprecated</dt>');

  expect(html).not.toContain('InvalidTestEvent');
  expect(html).not.toContain('test-owner');
});
