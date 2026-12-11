const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { analyzeSchemaChange } = require('../check-compatibility');
const { TAG_PREFIX, resolvePackageVersion } = require('../generate-contracts/resolve-package-version');
const {
  RELEASE_BODY_LIMIT,
  buildHistory,
  buildRelease,
  hasUnclassifiedEdits,
  renderChangelog,
  renderPendingRelease,
  renderRelease,
  run,
  truncateForRelease,
  unresolvableCompareRefs
} = require('./changelog-generator');

const OTHER_EDITS = 'Other edits that the compatibility check does not classify, such as descriptions or nested properties.';

const REPO_URL = 'https://github.com/example-org/event-registry';
const ORDER_V1 = 'events/orders/OrderCreated/v1/schema.json';
const ORDER_V2 = 'events/orders/OrderCreated/v2/schema.json';
const INVOICE_V1 = 'events/billing/InvoiceIssued/v1/schema.json';

function git(cwd, args) {
  execFileSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', ...args], {
    cwd,
    stdio: 'pipe'
  });
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'changelog-'));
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

function tag(dir, version) {
  git(dir, ['tag', `${TAG_PREFIX}${version}`]);
}

function orderSchema() {
  return {
    type: 'object',
    properties: {
      orderId: { type: 'string', description: 'Order id' },
      legacyId: { type: 'string', description: 'Legacy id' }
    },
    required: ['orderId']
  };
}

/** Repository with OrderCreated v1 released as 2.0.0. */
function releasedRepo() {
  const dir = makeRepo();
  writeSchema(dir, ORDER_V1, orderSchema());
  commitAll(dir, 'initial');
  tag(dir, '2.0.0');
  return dir;
}

function withRepo(body) {
  const dir = releasedRepo();
  try {
    body(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function render(dir, from, to, version) {
  const release = buildRelease(dir, { from, to, version });
  return renderRelease(release, { repoUrl: REPO_URL, withTitle: true });
}

test('a non-breaking change is listed under its event and schema version', () => {
  withRepo(dir => {
    const schema = orderSchema();
    schema.properties.note = { type: 'string', description: 'Note' };
    writeSchema(dir, ORDER_V1, schema);
    commitAll(dir, 'add note');

    const text = render(dir, `${TAG_PREFIX}2.0.0`, 'HEAD', '2.1.0');
    expect(text).toContain('## 2.1.0 - ');
    expect(text).toContain('### orders/OrderCreated');
    expect(text).toContain('#### v1 (changed)');
    expect(text).toContain('- Non-breaking: Added optional field: note');
    expect(text).not.toContain('Breaking:**');
    expect(text).not.toContain('This release contains breaking changes');
  });
});

test('a breaking change is flagged and the release says it has breaking changes', () => {
  withRepo(dir => {
    const schema = orderSchema();
    delete schema.properties.legacyId;
    writeSchema(dir, ORDER_V1, schema);
    commitAll(dir, 'remove legacy id');

    const text = render(dir, `${TAG_PREFIX}2.0.0`, 'HEAD', '3.0.0');
    expect(text).toContain('**This release contains breaking changes.**');
    expect(text).toContain('- **Breaking:** Removed property: legacyId');
  });
});

test('the entries match what the compatibility check reports for the same schemas', () => {
  withRepo(dir => {
    const oldSchema = orderSchema();
    const newSchema = orderSchema();
    delete newSchema.properties.legacyId;
    newSchema.properties.note = { type: 'string', description: 'Note' };
    newSchema.required = ['orderId', 'note'];
    writeSchema(dir, ORDER_V1, newSchema);
    commitAll(dir, 'mixed change');

    const expected = analyzeSchemaChange(oldSchema, newSchema, ORDER_V1);
    const release = buildRelease(dir, { from: `${TAG_PREFIX}2.0.0`, to: 'HEAD', version: '3.0.0' });
    const entry = release.schemas[0];

    const breaking = entry.changes.filter(change => change.breaking).map(change => change.description);
    const nonBreaking = entry.changes.filter(change => !change.breaking).map(change => change.description);
    expect(breaking).toEqual(expected.breakingChanges.map(change => change.description));
    expect(nonBreaking).toEqual(expected.nonBreakingChanges.map(change => change.description));
    expect(expected.breakingChanges.length).toBeGreaterThan(0);
  });
});

test('a property that is new and required reads as added, not as previously optional', () => {
  const change = analyzeSchemaChange(
    { type: 'object', properties: {}, required: [] },
    { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    ORDER_V1
  ).breakingChanges[0];
  expect(change.description).toBe('Added required field: id');
});

test('a new schema version lists its fields and the old version is untouched', () => {
  withRepo(dir => {
    writeSchema(dir, ORDER_V2, {
      type: 'object',
      properties: {
        orderId: { type: 'string' },
        total: { type: 'number' },
        note: { type: 'string' }
      },
      required: ['orderId', 'total']
    });
    commitAll(dir, 'add v2');

    const text = render(dir, `${TAG_PREFIX}2.0.0`, 'HEAD', '2.1.0');
    expect(text).toContain('#### v2 (added)');
    expect(text).toContain('- Required fields: `orderId`, `total`');
    expect(text).toContain('- Optional fields: `note`');
    expect(text).not.toContain('#### v1');
  });
});

test('a removed schema is breaking', () => {
  withRepo(dir => {
    fs.rmSync(path.join(dir, 'events', 'orders'), { recursive: true, force: true });
    commitAll(dir, 'remove orders');

    const text = render(dir, `${TAG_PREFIX}2.0.0`, 'HEAD', '3.0.0');
    expect(text).toContain('#### v1 (removed)');
    expect(text).toContain('- **Breaking:** Removed schema.');
    expect(text).toContain('**This release contains breaking changes.**');
  });
});

test('events and schema versions are ordered by name and version number', () => {
  withRepo(dir => {
    writeSchema(dir, INVOICE_V1, orderSchema());
    writeSchema(dir, 'events/orders/OrderCreated/v10/schema.json', orderSchema());
    writeSchema(dir, ORDER_V2, orderSchema());
    commitAll(dir, 'add schemas');

    const text = render(dir, `${TAG_PREFIX}2.0.0`, 'HEAD', '2.1.0');
    const order = [
      text.indexOf('### billing/InvoiceIssued'),
      text.indexOf('### orders/OrderCreated'),
      text.indexOf('#### v2 (added)'),
      text.indexOf('#### v10 (added)')
    ];
    expect(order.every(index => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

test('the first release lists every schema as added and has no compare link', () => {
  withRepo(dir => {
    const release = buildRelease(dir, { from: null, to: `${TAG_PREFIX}2.0.0`, version: '2.0.0' });
    const text = renderRelease(release, { repoUrl: REPO_URL, withTitle: true });
    expect(text).toContain('Initial release.');
    expect(text).toContain('#### v1 (added)');
    expect(text).not.toContain('Full diff');
  });
});

test('a release that only changes the generator says there are no schema changes', () => {
  withRepo(dir => {
    writeRepoFile(dir, 'tools/generate-contracts/dotnet-generator.js', '// changed\n');
    commitAll(dir, 'generator');

    const text = render(dir, `${TAG_PREFIX}2.0.0`, 'HEAD', '2.0.1');
    expect(text).toContain('No schema changes. Event metadata, the generator, or the publish script changed.');
  });
});

test('the release ends with a compare link from the previous tag to the new tag', () => {
  withRepo(dir => {
    const schema = orderSchema();
    schema.properties.note = { type: 'string' };
    writeSchema(dir, ORDER_V1, schema);
    commitAll(dir, 'add note');

    const resolved = resolvePackageVersion({ repoRoot: dir });
    expect(resolved.version).toBe('2.1.0');
    const body = renderPendingRelease(dir, resolved, { repoUrl: REPO_URL });
    expect(body).toContain(
      `Full diff: [${TAG_PREFIX}2.0.0...${TAG_PREFIX}2.1.0](${REPO_URL}/compare/${TAG_PREFIX}2.0.0...${TAG_PREFIX}2.1.0)`
    );
    expect(body.trimEnd().split('\n').pop()).toContain('Full diff');
    expect(body).not.toMatch(/^## 2\.1\.0/m);
  });
});

test('nothing to release gives a one-line body', () => {
  withRepo(dir => {
    const resolved = resolvePackageVersion({ repoRoot: dir });
    expect(resolved.bump).toBe('none');
    expect(renderPendingRelease(dir, resolved, { repoUrl: REPO_URL }))
      .toBe('No release changes since the last tag.\n');
  });
});

test('the history lists the pending release first, then each tag from newest to oldest', () => {
  withRepo(dir => {
    writeRepoFile(dir, 'tools/generate-contracts/dotnet-generator.js', '// changed\n');
    commitAll(dir, 'generator');
    tag(dir, '2.0.1');

    const schema = orderSchema();
    schema.properties.note = { type: 'string' };
    writeSchema(dir, ORDER_V1, schema);
    commitAll(dir, 'add note');

    const resolved = resolvePackageVersion({ repoRoot: dir });
    const text = renderChangelog(buildHistory(dir, resolved), { repoUrl: REPO_URL });
    const headings = text.split('\n').filter(line => /^## /.test(line)).map(line => line.split(' ')[1]);
    expect(headings).toEqual(['2.1.0', '2.0.1', '2.0.0']);
    expect(text.startsWith('# Changelog\n')).toBe(true);
    expect(text).toContain(`compare/${TAG_PREFIX}2.0.0...${TAG_PREFIX}2.0.1`);
    expect(text).toContain(`compare/${TAG_PREFIX}2.0.1...${TAG_PREFIX}2.1.0`);
  });
});

test('the history is the same when it is generated twice', () => {
  withRepo(dir => {
    const resolved = resolvePackageVersion({ repoRoot: dir });
    const first = renderChangelog(buildHistory(dir, resolved), { repoUrl: REPO_URL });
    const second = renderChangelog(buildHistory(dir, resolved), { repoUrl: REPO_URL });
    expect(second).toBe(first);
  });
});

test('a release body past the GitHub limit is cut at a line break with a pointer to CHANGELOG.md', () => {
  const long = `${'a line of release notes\n'.repeat(10000)}`;
  const cut = truncateForRelease(long);
  expect(cut.length).toBeLessThanOrEqual(RELEASE_BODY_LIMIT);
  expect(cut).toContain('CHANGELOG.md release asset');
  expect(truncateForRelease('short\n')).toBe('short\n');
});

test('the command line writes the changelog for two refs to a file', () => {
  withRepo(dir => {
    const schema = orderSchema();
    delete schema.properties.legacyId;
    writeSchema(dir, ORDER_V1, schema);
    commitAll(dir, 'break');

    const out = path.join(dir, 'CHANGELOG.out.md');
    const warn = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      run(['--repo', dir, '--repo-url', REPO_URL, '--from', `${TAG_PREFIX}2.0.0`, '--version', '3.0.0', '--out', out]);
    } finally {
      warn.mockRestore();
    }
    const text = fs.readFileSync(out, 'utf8');
    expect(text).toContain('# Changelog');
    expect(text).toContain('## 3.0.0 - ');
    expect(text).toContain('- **Breaking:** Removed property: legacyId');
    expect(text).toContain(`${REPO_URL}/compare/${TAG_PREFIX}2.0.0...HEAD`);
  });
});

test('a description-only change is listed as an edit the compatibility check does not classify', () => {
  withRepo(dir => {
    const schema = orderSchema();
    schema.properties.orderId.description = 'The order identifier';
    writeSchema(dir, ORDER_V1, schema);
    commitAll(dir, 'reword description');

    const text = render(dir, `${TAG_PREFIX}2.0.0`, 'HEAD', '2.0.1');
    expect(text).toContain('#### v1 (changed)');
    expect(text).toContain(`- ${OTHER_EDITS}`);
    expect(text).not.toContain('Breaking:**');
    expect(text).not.toContain('Non-breaking:');
  });
});

test('a nested-property change is listed as an edit the compatibility check does not classify', () => {
  withRepo(dir => {
    const withAddress = orderSchema();
    withAddress.properties.address = { type: 'object', properties: { street: { type: 'string' } } };
    writeSchema(dir, ORDER_V1, withAddress);
    commitAll(dir, 'add address');
    tag(dir, '2.1.0');

    const nested = orderSchema();
    nested.properties.address = {
      type: 'object',
      properties: { street: { type: 'string' }, postalCode: { type: 'string' } }
    };
    writeSchema(dir, ORDER_V1, nested);
    commitAll(dir, 'add nested postal code');

    const text = render(dir, `${TAG_PREFIX}2.1.0`, 'HEAD', '2.2.0');
    expect(text).toContain('#### v1 (changed)');
    expect(text).toContain(`- ${OTHER_EDITS}`);
    expect(text).not.toContain('Non-breaking:');
  });
});

/**
 * What the changelog sees for one schema edit: the classified changes and whether anything is left over.
 * @param {object} oldSchema
 * @param {object} newSchema
 * @returns {{ changes: object[], other: boolean }}
 */
function classify(oldSchema, newSchema) {
  const analysis = analyzeSchemaChange(oldSchema, newSchema, ORDER_V1);
  const changes = [...analysis.breakingChanges, ...analysis.nonBreakingChanges];
  return { changes, other: hasUnclassifiedEdits(oldSchema, newSchema, changes) };
}

function copy(schema) {
  return JSON.parse(JSON.stringify(schema));
}

test('a classified change plus a description edit lists both', () => {
  withRepo(dir => {
    const schema = orderSchema();
    schema.properties.note = { type: 'string' };
    schema.properties.orderId.description = 'The order identifier';
    writeSchema(dir, ORDER_V1, schema);
    commitAll(dir, 'add note and reword');

    const text = render(dir, `${TAG_PREFIX}2.0.0`, 'HEAD', '2.1.0');
    expect(text).toContain('- Non-breaking: Added optional field: note');
    expect(text).toContain(`- ${OTHER_EDITS}`);
  });
});

test('a breaking change plus a nested-property edit lists both', () => {
  withRepo(dir => {
    const withAddress = orderSchema();
    withAddress.properties.address = { type: 'object', properties: { street: { type: 'string' } } };
    writeSchema(dir, ORDER_V1, withAddress);
    commitAll(dir, 'add address');
    tag(dir, '2.1.0');

    const next = copy(withAddress);
    delete next.properties.legacyId;
    next.properties.address.properties.postalCode = { type: 'string' };
    writeSchema(dir, ORDER_V1, next);
    commitAll(dir, 'remove legacy id, add nested postal code');

    const text = render(dir, `${TAG_PREFIX}2.1.0`, 'HEAD', '3.0.0');
    expect(text).toContain('- **Breaking:** Removed property: legacyId');
    expect(text).toContain(`- ${OTHER_EDITS}`);
  });
});

test('a description edit on the same property as a classified change is still reported', () => {
  const oldSchema = orderSchema();
  const newSchema = copy(oldSchema);
  newSchema.properties.orderId.type = 'integer';
  expect(classify(oldSchema, newSchema)).toMatchObject({ other: false });

  newSchema.properties.orderId.description = 'The order identifier';
  const result = classify(oldSchema, newSchema);
  expect(result.changes.map(change => change.type)).toEqual(['TYPE_CHANGE']);
  expect(result.other).toBe(true);
});

test('edits the check classifies leave nothing over, whatever their order in the file', () => {
  const oldSchema = {
    type: 'object',
    properties: {
      orderId: { type: 'string', format: 'uuid', minLength: 1, maxLength: 40, enum: ['a', 'b'] },
      legacyId: { type: 'string' },
      status: { type: 'string', enum: ['open', 'closed'] }
    },
    required: ['orderId', 'legacyId']
  };
  const newSchema = {
    type: 'object',
    properties: {
      status: { type: 'string', enum: ['open', 'closed', 'void'] },
      orderId: { type: 'integer', format: 'date', minLength: 1, enum: ['a'], pattern: '^x', minimum: 0 },
      total: { type: 'number' },
      note: { type: 'string' }
    },
    required: ['total', 'orderId']
  };
  const result = classify(oldSchema, newSchema);
  expect(result.changes.map(change => change.type)).toEqual(expect.arrayContaining([
    'REMOVED_REQUIRED_FIELD',
    'ADDED_REQUIRED_FIELD',
    'REMOVED_PROPERTY',
    'TYPE_CHANGE',
    'FORMAT_CHANGE',
    'CONSTRAINT_ADDED',
    'CONSTRAINT_REMOVED',
    'ENUM_VALUE_REMOVED',
    'ENUM_VALUE_ADDED',
    'ADDED_OPTIONAL_FIELD'
  ]));
  expect(result.other).toBe(false);
});

test('a constraint change the check does not compare is reported as unclassified', () => {
  const oldSchema = orderSchema();
  oldSchema.properties.orderId.minLength = 5;
  const newSchema = copy(oldSchema);
  newSchema.properties.orderId.minLength = 10;
  const result = classify(oldSchema, newSchema);
  expect(result.changes).toEqual([]);
  expect(result.other).toBe(true);

  newSchema.properties.legacyId.maxLength = 30;
  newSchema.properties.note = { type: 'string' };
  expect(classify(oldSchema, newSchema)).toMatchObject({ other: true });
});

test('an edit that only reorders keys is reported as unclassified', () => {
  const oldSchema = orderSchema();
  const newSchema = { required: oldSchema.required, properties: oldSchema.properties, type: oldSchema.type };
  expect(JSON.stringify(newSchema)).not.toBe(JSON.stringify(oldSchema));
  expect(classify(oldSchema, newSchema)).toEqual({ changes: [], other: true });
});

test('an edit the check does classify does not also get the unclassified line', () => {
  withRepo(dir => {
    const schema = orderSchema();
    schema.properties.note = { type: 'string' };
    writeSchema(dir, ORDER_V1, schema);
    commitAll(dir, 'add note');

    expect(render(dir, `${TAG_PREFIX}2.0.0`, 'HEAD', '2.1.0')).not.toContain(OTHER_EDITS);
  });
});

test('the oldest release in the history is the initial release and has no previous tag', () => {
  withRepo(dir => {
    writeRepoFile(dir, 'tools/generate-contracts/dotnet-generator.js', '// changed\n');
    commitAll(dir, 'generator');
    tag(dir, '2.0.1');

    const releases = buildHistory(dir);
    expect(releases.map(release => release.version)).toEqual(['2.0.1', '2.0.0']);
    const oldest = releases[releases.length - 1];
    expect(oldest.initial).toBe(true);
    expect(oldest.compareFrom).toBeNull();
    expect(releases[0].initial).toBe(false);
    expect(releases[0].compareFrom).toBe(`${TAG_PREFIX}2.0.0`);

    const sections = renderChangelog(releases, { repoUrl: REPO_URL }).split(/^## /m).slice(1);
    const initial = sections.find(section => section.startsWith('2.0.0 '));
    expect(initial).toContain('Initial release.');
    expect(initial).toContain('#### v1 (added)');
    expect(initial).not.toContain('Full diff');
  });
});

test('the release body is cut at the limit and the changelog asset is not', () => {
  withRepo(dir => {
    for (let index = 0; index < 20; index += 1) {
      writeSchema(dir, `events/orders/Order${index}/v1/schema.json`, orderSchema());
    }
    commitAll(dir, 'many schemas');

    const resolved = resolvePackageVersion({ repoRoot: dir });
    const full = renderPendingRelease(dir, resolved, { repoUrl: REPO_URL });
    const cut = renderPendingRelease(dir, resolved, { repoUrl: REPO_URL, limit: 400 });

    expect(full).not.toContain('Truncated');
    expect(cut.length).toBeLessThanOrEqual(400);
    expect(cut).toContain('Truncated. The full text is in the CHANGELOG.md release asset.');
    expect(cut.length).toBeLessThan(full.length);

    const history = renderChangelog(buildHistory(dir, resolved), { repoUrl: REPO_URL });
    expect(history).not.toContain('Truncated');
    expect(history).toContain('### orders/Order19');
  });
});

test('only a release tag or a commit SHA is a resolvable compare ref', () => {
  expect(unresolvableCompareRefs([`${TAG_PREFIX}2.0.0`, 'a1b2c3d', 'a'.repeat(40)])).toEqual([]);
  expect(unresolvableCompareRefs(['origin/main', 'HEAD', `${TAG_PREFIX}2.0.0`])).toEqual(['origin/main', 'HEAD']);
  expect(unresolvableCompareRefs(['main', `${TAG_PREFIX}2.0`])).toEqual(['main', `${TAG_PREFIX}2.0`]);
});

test('--from and --to warn when a ref would give a compare link that does not resolve', () => {
  withRepo(dir => {
    const out = path.join(dir, 'CHANGELOG.out.md');
    const warn = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      run(['--repo', dir, '--repo-url', REPO_URL, '--from', `${TAG_PREFIX}2.0.0`, '--to', 'HEAD', '--out', out]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('HEAD is neither a release tag (eventcontracts/vX.Y.Z) nor a commit SHA');

      warn.mockClear();
      run(['--repo', dir, '--repo-url', REPO_URL, '--from', `${TAG_PREFIX}2.0.0`, '--to', `${TAG_PREFIX}2.0.0`, '--out', out]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

test('the command line rejects mixed modes and unknown options', () => {
  expect(() => run(['--release', '--history'])).toThrow('Use only one of');
  expect(() => run(['--nope'])).toThrow('Unknown option');
});
