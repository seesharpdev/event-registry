const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  bumpVersion,
  classifyDiff,
  readBaselineVersion,
  releasedPackageVersion,
  resolvePackageVersion,
  withPrerelease
} = require('./resolve-package-version');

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

function tagBaseline(dir) {
  writeSchema(dir, 'events/orders/OrderCreated/v1/schema.json', baseSchema());
  commitAll(dir, 'baseline');
  git(dir, ['tag', 'eventcontracts/v2.0.0']);
}

test('baseline in version.props is 2.0.0', () => {
  expect(readBaselineVersion()).toBe('2.0.0');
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
    expect(result.version).toBe('2.0.0');
    expect(result.tag).toBeNull();
    expect(releasedPackageVersion({ repoRoot: dir })).toBe('2.0.0');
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
    expect(result.version).toBe('2.0.0');
    expect(result.tag).toBe('eventcontracts/v2.0.0');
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
    expect(result.version).toBe('2.1.0');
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
    expect(resolvePackageVersion({ repoRoot: dir }).version).toBe('2.1.0');

    fs.rmSync(path.join(dir, 'events', 'orders'), { recursive: true, force: true });
    commitAll(dir, 'remove order');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.bump).toBe('major');
    expect(result.version).toBe('3.0.0');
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
    expect(result.version).toBe('3.0.0');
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
    expect(result.version).toBe('2.0.0');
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
    expect(result.version).toBe('2.0.0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a generator change is a patch and the highest tag wins', () => {
  const dir = makeRepo();
  try {
    tagBaseline(dir);
    git(dir, ['tag', 'eventcontracts/v2.4.1']);
    writeRepoFile(dir, 'tools/generate-contracts/note.txt', 'generator\n');
    commitAll(dir, 'generator');
    const result = resolvePackageVersion({ repoRoot: dir });
    expect(result.previous).toBe('2.4.1');
    expect(result.bump).toBe('patch');
    expect(result.version).toBe('2.4.2');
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
    expect(result.version).toBe('2.0.1');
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
    expect(result.version).toBe('2.0.1');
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
    expect(result.version).toBe('2.0.1');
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
    expect(result.version).toBe('2.0.1');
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
    expect(smoke.version).toBe('2.1.0-pr.17');
    expect(smoke.publish).toBe(false);
    expect(() => withPrerelease(smoke, 'not a label')).toThrow(/prerelease/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
