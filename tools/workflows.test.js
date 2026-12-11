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
