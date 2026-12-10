const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const script = path.join(__dirname, 'check-compatibility.js');

/** @type {string|undefined} */
let repo;

function git(cwd, args) {
  execFileSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', ...args], {
    cwd,
    stdio: 'pipe'
  });
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compat-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' });
  return dir;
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

function writeSchema(dir, version, schema) {
  const schemaDir = path.join(dir, 'events', 'orders', 'OrderCreated', version);
  fs.mkdirSync(schemaDir, { recursive: true });
  fs.writeFileSync(path.join(schemaDir, 'schema.json'), `${JSON.stringify(schema, null, 2)}\n`);
}

function commitAll(dir, message) {
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', message]);
}

/**
 * @param {string} dir
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} [extraEnv]
 */
function run(dir, args, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  delete env.GITHUB_BASE_REF;
  if (Object.prototype.hasOwnProperty.call(extraEnv, 'GITHUB_BASE_REF')) {
    env.GITHUB_BASE_REF = extraEnv.GITHUB_BASE_REF;
  }
  return spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env
  });
}

function outputOf(result) {
  return `${result.stdout}\n${result.stderr}`;
}

function setupPublishedV1(dir) {
  writeSchema(dir, 'v1', baseSchema());
  commitAll(dir, 'add v1');
  git(dir, ['checkout', '-b', 'change']);
}

afterEach(() => {
  if (repo) {
    fs.rmSync(repo, { recursive: true, force: true });
    repo = undefined;
  }
});

test('--help documents --verify-versions', () => {
  const result = run(process.cwd(), ['--help']);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('--verify-versions');
});

test('an additive schema change passes', () => {
  repo = makeRepo();
  setupPublishedV1(repo);
  const schema = baseSchema();
  schema.properties.note = { type: 'string', description: 'Optional note' };
  writeSchema(repo, 'v1', schema);
  commitAll(repo, 'add optional note');

  const result = run(repo, ['--verify-versions', 'main']);
  expect(outputOf(result)).not.toContain('Schema file not found');
  expect(result.status).toBe(0);
  expect(fs.existsSync(path.join(repo, 'tools', 'breaking-changes-detected'))).toBe(false);
  const report = fs.readFileSync(path.join(repo, 'tools', 'compatibility-report.md'), 'utf8');
  expect(report).toContain('No breaking changes without a new version folder');
});

test('a breaking change without a new version folder fails', () => {
  repo = makeRepo();
  setupPublishedV1(repo);
  writeSchema(repo, 'v1', {
    type: 'object',
    properties: {},
    required: []
  });
  commitAll(repo, 'remove orderId');

  const result = run(repo, ['--verify-versions', 'main']);
  const output = outputOf(result);
  expect(output).not.toContain('Schema file not found');
  expect(result.status).toBe(1);
  expect(output).toContain('Breaking change without a new version folder');
  expect(output).toContain('Add events/orders/OrderCreated/v2/');
  expect(output).toContain('orderId');
  expect(fs.existsSync(path.join(repo, 'tools', 'breaking-changes-detected'))).toBe(true);
  const report = fs.readFileSync(path.join(repo, 'tools', 'compatibility-report.md'), 'utf8');
  expect(report).toContain('Breaking change without a new version folder');
});

test('a new version folder passes when the published schema is unchanged', () => {
  repo = makeRepo();
  setupPublishedV1(repo);
  writeSchema(repo, 'v2', {
    type: 'object',
    properties: {
      orderRef: { type: 'string', description: 'Replacement id' }
    },
    required: ['orderRef']
  });
  commitAll(repo, 'add v2');

  const result = run(repo, ['--verify-versions', 'main']);
  expect(result.status).toBe(0);
  expect(outputOf(result)).toContain('Version increment check passed');
});

test('a breaking edit of a published version fails even if a new version folder exists', () => {
  repo = makeRepo();
  setupPublishedV1(repo);
  writeSchema(repo, 'v1', {
    type: 'object',
    properties: {},
    required: []
  });
  writeSchema(repo, 'v2', baseSchema());
  commitAll(repo, 'break v1 and add v2');

  const result = run(repo, ['--verify-versions', 'main']);
  expect(result.status).toBe(1);
  expect(outputOf(result)).toContain('v1 itself still has breaking changes');
});

test('the flag with no arguments uses origin/$GITHUB_BASE_REF', () => {
  repo = makeRepo();
  setupPublishedV1(repo);
  execFileSync('git', ['update-ref', 'refs/remotes/origin/main', 'main'], { cwd: repo, stdio: 'pipe' });
  writeSchema(repo, 'v1', {
    type: 'object',
    properties: {},
    required: []
  });
  commitAll(repo, 'remove orderId');

  const result = run(repo, ['--verify-versions'], { GITHUB_BASE_REF: 'main' });
  expect(result.status).toBe(1);
  expect(outputOf(result)).toContain('Breaking change without a new version folder');
  expect(outputOf(result)).not.toContain('Schema file not found');
});

test('a missing base ref fails with a clear message', () => {
  repo = makeRepo();
  setupPublishedV1(repo);
  const result = run(repo, ['--verify-versions', 'does-not-exist']);
  expect(result.status).toBe(1);
  expect(outputOf(result)).toContain('Base ref not found: does-not-exist');
});
