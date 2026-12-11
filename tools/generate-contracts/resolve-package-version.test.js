const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const {
  RELEASE_PATHS,
  TAG_PREFIX,
  bumpVersion,
  classifyDiff,
  pathAffectsRelease,
  readBaselineVersion,
  releasedPackageVersion,
  resolvePackageVersion,
  withPrerelease,
  writeGithubOutput
} = require('./resolve-package-version');
const { DEFAULT_NAMESPACE } = require('./defaults');

function git(cwd, args) {
  execFileSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', ...args], {
    cwd,
    stdio: 'pipe'
  });
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgver-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' });
  return dir;
}

function writeRepoFile(dir, relativePath, contents) {
  const filePath = path.join(dir, ...relativePath.split('/'));
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
}

function writeSchema(dir, relativePath, schema) {
  writeRepoFile(dir, relativePath, `${JSON.stringify(schema, null, 2)}\n`);
}

function commitAll(dir, message) {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', message]);
}

function baseSchema() {
  return {
    type: 'object',
    properties: {
      orderId: { type: 'string', description: 'Order id' }
    },
    required: ['orderId']
  };
}

// The tests follow version.props, so a new baseline does not break them.
const BASELINE = readBaselineVersion();
const BASELINE_TAG = `${TAG_PREFIX}${BASELINE}`;
const next = kind => bumpVersion(BASELINE, kind);

function tagBaseline(dir) {
  writeSchema(dir, 'events/orders/OrderCreated/v1/schema.json', baseSchema());
  commitAll(dir, 'baseline');
  git(dir, ['tag', BASELINE_TAG]);
}

test('the baseline comes from version.props', () => {
  const props = fs.readFileSync(path.join(__dirname, 'version.props'), 'utf8');
  const match = props.match(/<EventContractsPackageVersion>([^<]+)<\/EventContractsPackageVersion>/);
  expect(match).not.toBeNull();
  expect(BASELINE).toBe(match[1].trim());
  expect(BASELINE).toMatch(/^\d+\.\d+\.\d+$/);
});

test('release paths cover the schemas, the generator, the publish script, and the shared schema helpers', () => {
  expect(pathAffectsRelease('events/orders/OrderCreated/v1/schema.json')).toBe(true);
  expect(pathAffectsRelease('tools/generate-contracts/dotnet-generator.js')).toBe(true);
  expect(pathAffectsRelease('tools/publish-nuget.js')).toBe(true);
  expect(pathAffectsRelease('tools/validate-schema-helpers.js')).toBe(true);
  expect(pathAffectsRelease('tools\\validate-schema-helpers.js')).toBe(true);
});

test('check-compatibility.js and the other non-package files do not release', () => {
  // check-compatibility.js only classifies the bump. It writes nothing into the package.
  expect(pathAffectsRelease('tools/check-compatibility.js')).toBe(false);
  expect(pathAffectsRelease('tools/check-compatibility.test.js')).toBe(false);
  expect(pathAffectsRelease('tools/validate-schema.js')).toBe(false);
  expect(pathAffectsRelease('tools/validate-schema-helpers.test.js')).toBe(false);
  expect(pathAffectsRelease('tools/generate-catalog/catalog-generator.js')).toBe(false);
  expect(pathAffectsRelease('.github/workflows/contract-generation.yml')).toBe(false);
  expect(pathAffectsRelease('README.md')).toBe(false);
});

// Files outside tools/generate-contracts/ that dotnet-generator.js loads but that cannot change
// the package. check-compatibility.js is loaded through defaults.js -> resolve-package-version.js,
// and only decides whether a diff is major, minor, or patch.
const LOADED_BUT_NOT_PACKAGE_CONTENT = new Set(['tools/check-compatibility.js']);

/**
 * Every repository file the generator loads through relative require calls.
 * @param {string} entry
 * @returns {Set<string>}
 */
function loadedFiles(entry) {
  const repoRoot = path.join(__dirname, '..', '..');
  const seen = new Set();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop();
    const relative = path.relative(repoRoot, file).replace(/\\/g, '/');
    if (seen.has(relative)) {
      continue;
    }
    seen.add(relative);
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/require\('(\.[^']*)'\)/g)) {
      const base = path.resolve(path.dirname(file), match[1]);
      const resolved = [base, `${base}.js`].find(candidate => (
        fs.existsSync(candidate) && fs.statSync(candidate).isFile()
      ));
      if (resolved) {
        queue.push(resolved);
      }
    }
  }
  return seen;
}

test('every shared file the generator loads is a release path, unless it cannot change the package', () => {
  const loaded = loadedFiles(path.join(__dirname, 'dotnet-generator.js'));
  expect(loaded.has('tools/validate-schema-helpers.js')).toBe(true);
  const missing = [...loaded].filter(file => (
    !pathAffectsRelease(file) && !LOADED_BUT_NOT_PACKAGE_CONTENT.has(file)
  ));
  expect(missing).toEqual([]);
  for (const excluded of LOADED_BUT_NOT_PACKAGE_CONTENT) {
    expect(RELEASE_PATHS).not.toContain(excluded);
  }
});

test('the GitHub output carries the package id and the release tag', () => {
  const file = path.join(os.tmpdir(), `pkgver-output-${process.pid}.txt`);
  try {
    writeGithubOutput(file, { version: '2.3.4', publish: true, bump: 'minor', released: '2.3.3' }, 'Example.Contracts');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toContain('package-id=Example.Contracts');
    expect(lines).toContain(`release-tag=${TAG_PREFIX}2.3.4`);
    expect(lines).toContain('version=2.3.4');
  } finally {
    fs.rmSync(file, { force: true });
  }
});
test('bumpVersion increments one component and resets the lower ones', () => {
  expect(bumpVersion('2.0.0', 'major')).toBe('3.0.0');
  expect(bumpVersion('2.1.4', 'minor')).toBe('2.2.0');
  expect(bumpVersion('2.1.4', 'patch')).toBe('2.1.5');
  expect(bumpVersion('2.0.0', 'none')).toBe('2.0.0');
});

test('classifyDiff prefers major over minor over patch', () => {
  expect(classifyDiff({
    breaking: ['break'],
    removed: [],
    added: ['add'],
    nonBreaking: [],
    otherChanged: true
  })).toBe('major');
  expect(classifyDiff({
    breaking: [],
    removed: ['gone'],
    added: [],
    nonBreaking: [],
    otherChanged: false
  })).toBe('major');
  expect(classifyDiff({
    breaking: [],
    removed: [],
    added: ['add'],
    nonBreaking: [],
    otherChanged: true
  })).toBe('minor');
  expect(classifyDiff({
    breaking: [],
    removed: [],
    added: [],
    nonBreaking: ['edit'],
    otherChanged: false
  })).toBe('minor');
  expect(classifyDiff({
    breaking: [],
    removed: [],
    added: [],
    nonBreaking: [],
    otherChanged: true
  })).toBe('patch');
  expect(classifyDiff({
    breaking: [],
    removed: [],
    added: [],
    nonBreaking: [],
    otherChanged: false
  })).toBe('none');
});

test('no tag publishes the version.props baseline', () => {
  const dir = makeRepo();
  try {
    writeSchema(dir, 'events/orders/OrderCreated/v1/schema.json', baseSchema());
    commitAll(dir, 'initial');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.publish).toBe(true);
    expect(result.bump).toBe('baseline');
    expect(result.version).toBe(BASELINE);
    expect(result.tag).toBeNull();
    expect(releasedPackageVersion({ repoRoot: dir })).toBe(BASELINE);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an empty diff since the tag does not publish', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.publish).toBe(false);
    expect(result.bump).toBe('none');
    expect(result.version).toBe(BASELINE);
    expect(result.tag).toBe(BASELINE_TAG);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an optional field is a minor bump', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    const schema = baseSchema();
    schema.properties.note = { type: 'string', description: 'Note' };
    writeSchema(dir, 'events/orders/OrderCreated/v1/schema.json', schema);
    commitAll(dir, 'add note');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.bump).toBe('minor');
    expect(result.version).toBe(next('minor'));
    expect(result.publish).toBe(true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a new schema is a minor bump and a removed schema is a major bump', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    writeSchema(dir, 'events/billing/InvoiceIssued/v1/schema.json', baseSchema());
    commitAll(dir, 'add invoice');
    expect(resolvePackageVersion({ repoRoot: dir }).version).toBe(next('minor'));

    fs.rmSync(path.join(dir, 'events', 'orders'), { recursive: true, force: true });
    commitAll(dir, 'remove order');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.bump).toBe('major');
    expect(result.version).toBe(next('major'));
    expect(result.removed).toContain('events/orders/OrderCreated/v1/schema.json');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('removing a required field is a major bump', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    writeSchema(dir, 'events/orders/OrderCreated/v1/schema.json', {
      type: 'object',
      properties: {},
      required: []
    });
    commitAll(dir, 'break v1');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.bump).toBe('major');
    expect(result.version).toBe(next('major'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a docs-only change does not publish', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    writeRepoFile(dir, 'README.md', 'notes\n');
    commitAll(dir, 'docs');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.publish).toBe(false);
    expect(result.bump).toBe('none');
    expect(result.version).toBe(BASELINE);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a workflow-only change does not publish', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    writeRepoFile(dir, '.github/workflows/contract-generation.yml', 'name: test\n');
    commitAll(dir, 'workflow');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.publish).toBe(false);
    expect(result.bump).toBe('none');
    expect(result.version).toBe(BASELINE);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a generator change is a patch and the highest tag wins', () => {
  const higher = bumpVersion(next('minor'), 'patch');
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    git(dir, ['tag', `${TAG_PREFIX}${higher}`]);
    writeRepoFile(dir, 'tools/generate-contracts/note.txt', 'generator\n');
    commitAll(dir, 'generator');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.previous).toBe(higher);
    expect(result.bump).toBe('patch');
    expect(result.version).toBe(bumpVersion(higher, 'patch'));
    expect(result.publish).toBe(true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a publish-script change is a patch', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    writeRepoFile(dir, 'tools/publish-nuget.js', 'console.log("publish");\n');
    commitAll(dir, 'publish script');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.bump).toBe('patch');
    expect(result.version).toBe(next('patch'));
    expect(result.publish).toBe(true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a publish-script test change does not publish', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    writeRepoFile(dir, 'tools/publish-nuget.test.js', 'test("x", () => {});\n');
    commitAll(dir, 'publish tests');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.publish).toBe(false);
    expect(result.bump).toBe('none');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('moving a generator file out of the release path is a patch', () => {
  const dir = makeRepo();
  try {
    writeRepoFile(dir, 'tools/generate-contracts/templates/enum.hbs', 'template\n');
    tagBaseline(dir);
    const from = path.join(dir, 'tools', 'generate-contracts', 'templates', 'enum.hbs');
    const toDir = path.join(dir, 'docs');
    fs.mkdirSync(toDir, { recursive: true });
    fs.renameSync(from, path.join(toDir, 'enum.hbs'));
    commitAll(dir, 'move template');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.bump).toBe('patch');
    expect(result.publish).toBe(true);
    expect(result.version).toBe(next('patch'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('event metadata is a patch', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    writeRepoFile(dir, 'events/orders/OrderCreated/v1/metadata.json', '{}\n');
    commitAll(dir, 'metadata');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.bump).toBe('patch');
    expect(result.version).toBe(next('patch'));
    expect(result.publish).toBe(true);
    expect(result.added).toEqual([]);
    expect(result.nonBreaking).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the invalid fixture is not a schema bump', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    writeSchema(dir, 'events/test/InvalidTestEvent/v1/schema.json', { title: 'nope' });
    commitAll(dir, 'fixture');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.bump).toBe('patch');
    expect(result.added).toEqual([]);
    expect(result.version).toBe(next('patch'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a prerelease label is local and is not published', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    const schema = baseSchema();
    schema.properties.note = { type: 'string' };
    writeSchema(dir, 'events/orders/OrderCreated/v1/schema.json', schema);
    commitAll(dir, 'add note');
    const smoke = withPrerelease(resolvePackageVersion({ repoRoot: dir }), 'pr.17');
    expect(smoke.version).toBe(`${next('minor')}-pr.17`);
    expect(smoke.publish).toBe(false);
    expect(() => withPrerelease(smoke, 'not a label')).toThrow(/prerelease/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the command line writes the package id and release tag for the workflows', () => {
  const dir = makeRepo();
  const output = path.join(dir, 'github-output.txt');
  try {
    writeSchema(dir, 'events/orders/OrderCreated/v1/schema.json', baseSchema());
    commitAll(dir, 'initial');
    execFileSync(process.execPath, [
      path.join(__dirname, 'resolve-package-version.js'),
      '--repo', dir,
      '--prerelease', 'pr.7',
      '--github-output', output
    ], { stdio: 'pipe' });
    const lines = fs.readFileSync(output, 'utf8').trim().split('\n');
    expect(lines).toContain(`version=${BASELINE}-pr.7`);
    expect(lines).toContain('publish=false');
    expect(lines).toContain(`package-id=${DEFAULT_NAMESPACE}`);
    expect(lines).toContain(`release-tag=${TAG_PREFIX}${BASELINE}-pr.7`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--notes is gone: release notes come from the changelog generator', () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'resolve-package-version.js'), '--notes'], {
    encoding: 'utf8'
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Unknown option: --notes');
});
