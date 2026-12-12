const fs = require('fs');
const path = require('path');

const repoRoot = path.join(__dirname, '..');
const workflowsDir = path.join(repoRoot, '.github', 'workflows');

/** @returns {{ name: string, text: string }[]} */
function workflows() {
  return fs.readdirSync(workflowsDir)
    .filter(name => name.endsWith('.yml'))
    .map(name => ({ name, text: fs.readFileSync(path.join(workflowsDir, name), 'utf8') }));
}

test('CI reads the Node version from .node-version, not from a number in each workflow', () => {
  for (const { name, text } of workflows()) {
    expect({ name, literal: /node-version:\s*['"]?\d/.test(text) }).toEqual({ name, literal: false });
    const setups = (text.match(/actions\/setup-node@/g) || []).length;
    const files = (text.match(/node-version-file:\s*['"]?\.node-version['"]?/g) || []).length;
    expect({ name, files }).toEqual({ name, files: setups });
  }
});

test('.node-version is a supported LTS at or above the engines floor', () => {
  const ci = Number(fs.readFileSync(path.join(repoRoot, '.node-version'), 'utf8').trim());
  expect(ci).toBe(24);
  for (const manifest of ['package.json', path.join('tools', 'package.json')]) {
    const { engines } = JSON.parse(fs.readFileSync(path.join(repoRoot, manifest), 'utf8'));
    const floor = Number(/^>=(\d+)/.exec(engines.node)[1]);
    expect(floor).toBe(22);
    expect(ci).toBeGreaterThanOrEqual(floor);
  }
});

test('a pull request packs the contracts as a prerelease', () => {
  const text = fs.readFileSync(path.join(workflowsDir, 'contract-generation.yml'), 'utf8');
  const generateJob = text.slice(text.indexOf('generate-dotnet-contracts:'), text.indexOf('publish-contracts:'));
  expect(generateJob).toContain("format('pr.{0}', github.event.pull_request.number)");
  expect(generateJob).toContain('--prerelease "$PRERELEASE"');
  const publishJob = text.slice(text.indexOf('publish-contracts:'));
  expect(publishJob).not.toContain('--prerelease');
});

test('the workflows take the package id from the version step', () => {
  for (const name of ['contract-generation.yml', 'consumer-generation.yml']) {
    const text = fs.readFileSync(path.join(workflowsDir, name), 'utf8');
    expect({ name, hardcoded: /generated\/dotnet\/EventContracts\//.test(text) }).toEqual({ name, hardcoded: false });
    expect(text).toContain('steps.version.outputs.package-id');
  }
});

test('the workflows that run the generators also run for the shared schema helpers', () => {
  for (const name of ['contract-generation.yml', 'consumer-generation.yml']) {
    const text = fs.readFileSync(path.join(workflowsDir, name), 'utf8');
    expect((text.match(/'tools\/validate-schema-helpers\.js'/g) || []).length).toBe(2);
  }
});

test('the publish job writes the release notes and CHANGELOG.md before it publishes, and attaches the changelog', () => {
  const text = fs.readFileSync(path.join(workflowsDir, 'contract-generation.yml'), 'utf8');
  const publishJob = text.slice(text.indexOf('publish-contracts:'));
  const notes = publishJob.indexOf('changelog-generator.js --release --out release-notes.md');
  const history = publishJob.indexOf('changelog-generator.js --history --out CHANGELOG.md');
  const publish = publishJob.indexOf('node tools/publish-nuget.js');
  expect(notes).toBeGreaterThan(-1);
  expect(history).toBeGreaterThan(-1);
  expect(Math.max(notes, history)).toBeLessThan(publish);
  expect(publishJob).toContain('--notes-file release-notes.md');
  expect(publishJob).toMatch(/gh release create[\s\S]*CHANGELOG\.md/);
});

test('the workflows that run the changelog generator also run for its files', () => {
  const text = fs.readFileSync(path.join(workflowsDir, 'contract-generation.yml'), 'utf8');
  expect((text.match(/'tools\/generate-changelog\/\*\*'/g) || []).length).toBe(2);
});

test('the notes and changelog step runs only when the version is published', () => {
  const text = fs.readFileSync(path.join(workflowsDir, 'contract-generation.yml'), 'utf8');
  const publishJob = text.slice(text.indexOf('publish-contracts:'));
  const start = publishJob.indexOf('- name: Write release notes and changelog');
  expect(start).toBeGreaterThan(-1);
  const rest = publishJob.slice(start + 1);
  const next = rest.search(/\n {6}- name:/);
  const step = rest.slice(0, next);
  expect(step).toContain("if: steps.version.outputs.publish == 'true'");
  expect(step).toContain('changelog-generator.js --release --out release-notes.md');
  expect(step).toContain('changelog-generator.js --history --out CHANGELOG.md');
});

test('schema validation checks the event envelopes, and runs when the envelope schema changes', () => {
  const text = fs.readFileSync(path.join(workflowsDir, 'schema-validation.yml'), 'utf8');
  expect(text).toContain('node tools/validate-envelope.js --all');
  expect((text.match(/'envelope\/\*\*'/g) || []).length).toBe(2);
});

test('the contract workflow runs when the envelope schema changes, because the sample tests embed it', () => {
  const text = fs.readFileSync(path.join(workflowsDir, 'contract-generation.yml'), 'utf8');
  expect((text.match(/'envelope\/\*\*'/g) || []).length).toBe(2);
  expect(text).toContain('dotnet test samples/masstransit/EventRegistry.Sample.slnx');
});

/**
 * The quoted paths under the `paths:` list of each trigger of a workflow.
 * @param {string} text
 * @returns {{ pull_request: string[], push: string[] }}
 */
function triggerPaths(text) {
  const paths = { pull_request: [], push: [] };
  let trigger = null;
  for (const line of text.split(/\r?\n/)) {
    const header = /^ {2}([a-z_]+):/.exec(line);
    if (header) {
      trigger = header[1];
    } else if (/^\S/.test(line)) {
      trigger = null;
    }
    const entry = /^ {6}- '([^']+)'\s*$/.exec(line);
    if (entry && paths[trigger]) {
      paths[trigger].push(entry[1]);
    }
  }
  return paths;
}

/**
 * The folder or file filters that would match a repo-relative file.
 * @param {string} file
 * @returns {string[]}
 */
function filtersFor(file) {
  const parts = file.split('/');
  const folders = parts.slice(0, -1).map((_, index) => `${parts.slice(0, index + 1).join('/')}/**`);
  return [file, ...folders];
}

const CATALOG_PATHS = [
  'events/**',
  'envelope/**',
  'tools/generate-catalog/**',
  'tools/generate-contracts/**',
  'tools/validate-schema-helpers.js',
  'tools/validate-envelope.js',
  'tools/check-compatibility.js',
  'tools/package.json',
  'package.json',
  '.node-version',
  '.github/workflows/catalog-pages.yml'
];

test('the catalog workflow runs on a pull request and on a push to main for everything the catalog reads', () => {
  const text = fs.readFileSync(path.join(workflowsDir, 'catalog-pages.yml'), 'utf8');
  const triggers = triggerPaths(text);

  expect(triggers.pull_request.slice().sort()).toEqual(CATALOG_PATHS.slice().sort());
  expect(triggers.push.slice().sort()).toEqual(CATALOG_PATHS.slice().sort());
});

test('every module outside tools/generate-catalog that the catalog requires is in the path filters', () => {
  const text = fs.readFileSync(path.join(workflowsDir, 'catalog-pages.yml'), 'utf8');
  const triggers = triggerPaths(text);
  const catalogDir = path.join(repoRoot, 'tools', 'generate-catalog');
  const sources = fs.readdirSync(catalogDir).filter(name => name.endsWith('.js') && !name.endsWith('.test.js'));
  const required = new Set();

  for (const name of sources) {
    const source = fs.readFileSync(path.join(catalogDir, name), 'utf8');
    for (const match of source.matchAll(/require\('(\.\.\/[^']+)'\)/g)) {
      const resolved = path.resolve(catalogDir, match[1]);
      const file = resolved.endsWith('.js') ? resolved : `${resolved}.js`;
      required.add(path.relative(repoRoot, file).split(path.sep).join('/'));
    }
  }

  expect(required.size).toBeGreaterThan(0);
  for (const file of required) {
    for (const trigger of ['pull_request', 'push']) {
      const covered = filtersFor(file).some(filter => triggers[trigger].includes(filter));
      expect({ trigger, file, covered }).toEqual({ trigger, file, covered: true });
    }
  }
});

test('the catalog workflow runs every catalog test, not one file', () => {
  const text = fs.readFileSync(path.join(workflowsDir, 'catalog-pages.yml'), 'utf8');
  expect(text).toMatch(/run: npm test -- generate-catalog\s*$/m);
  expect(text).not.toContain('catalog-generator.test.js');
});
