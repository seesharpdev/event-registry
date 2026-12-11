#!/usr/bin/env node

/**
 * Package version for EventContracts.
 *
 * The released version is the latest eventcontracts/vX.Y.Z tag.
 * version.props is only the baseline used when that tag does not exist yet.
 * The next version adds one bump from the diff since that tag:
 * breaking change or removed schema → major, additive schema change → minor,
 * any other change under a RELEASE_PATHS entry → patch. Anything else does not publish.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { analyzeSchemaChange } = require('../check-compatibility');
const { isExcludedFixture, repositoryRoot } = require('../validate-schema-helpers');

const TAG_PREFIX = 'eventcontracts/v';
const SCHEMA_PATH = /^events\/[^/]+\/[^/]+\/v\d+\/schema\.json$/;
const PRERELEASE_LABEL = /^[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*$/;

// The only paths that can publish a new EventContracts version.
// A directory entry matches by prefix. The other entries are exact paths.
//
// A release happens only when the package contents can change. So the list holds the schemas,
// the generator, the publish script, and the one shared helper the generator loads
// (validate-schema-helpers.js: findAllSchemas, parseEventPath, eventsDirectory decide which
// schemas become which C# types).
//
// tools/check-compatibility.js is left out on purpose. resolve-package-version.js uses it only
// to classify a schema diff as major, minor, or patch. It writes nothing into the package, so
// editing it cannot change a single generated file and would only publish an identical package.
// resolve-package-version.test.js fails if a file the generator loads is missing from this list.
const RELEASE_PATHS = [
  'events/',
  'tools/generate-contracts/',
  'tools/publish-nuget.js',
  'tools/validate-schema-helpers.js'
];

/**
 * @returns {string}
 */
function readBaselineVersion() {
  const propsPath = path.join(__dirname, 'version.props');
  const text = fs.readFileSync(propsPath, 'utf8');
  const match = text.match(/<EventContractsPackageVersion>([^<]+)<\/EventContractsPackageVersion>/);
  if (!match) {
    throw new Error(`Baseline package version is missing from ${propsPath}`);
  }
  return match[1].trim();
}

/**
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
function compareSemver(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) {
      return a[index] - b[index];
    }
  }
  return 0;
}

/**
 * @param {string} version
 * @param {'major'|'minor'|'patch'|'none'|'baseline'} kind
 * @returns {string}
 */
function bumpVersion(version, kind) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) {
    throw new Error(`Invalid package version "${version}". Expected MAJOR.MINOR.PATCH.`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (kind === 'major') {
    return `${major + 1}.0.0`;
  }
  if (kind === 'minor') {
    return `${major}.${minor + 1}.0`;
  }
  if (kind === 'patch') {
    return `${major}.${minor}.${patch + 1}`;
  }
  if (kind === 'none' || kind === 'baseline') {
    return version;
  }
  throw new Error(`Unknown bump "${kind}".`);
}

/**
 * @param {{ breaking: unknown[], removed: unknown[], added: unknown[], nonBreaking: unknown[], otherChanged: boolean }} diff
 * @returns {'major'|'minor'|'patch'|'none'}
 */
function classifyDiff(diff) {
  if (diff.breaking.length > 0 || diff.removed.length > 0) {
    return 'major';
  }
  if (diff.added.length > 0 || diff.nonBreaking.length > 0) {
    return 'minor';
  }
  if (diff.otherChanged) {
    return 'patch';
  }
  return 'none';
}

/**
 * @param {string} relativePath
 * @returns {boolean}
 */
function isProductionSchema(relativePath) {
  const normalized = relativePath.replace(/\\/g, '/');
  return SCHEMA_PATH.test(normalized) && !isExcludedFixture(normalized);
}

/**
 * @param {string} relativePath
 * @returns {boolean}
 */
function pathAffectsRelease(relativePath) {
  const normalized = relativePath.replace(/\\/g, '/');
  return RELEASE_PATHS.some(entry => (
    entry.endsWith('/') ? normalized.startsWith(entry) : normalized === entry
  ));
}

/**
 * @param {string} repoRoot
 * @param {string[]} args
 * @returns {string}
 */
function git(repoRoot, args) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (error) {
    const stderr = error.stderr ? String(error.stderr).trim() : error.message;
    throw new Error(`git ${args.join(' ')} failed in ${repoRoot}: ${stderr}`);
  }
}

/**
 * Highest eventcontracts/vX.Y.Z tag in the repository, or null.
 * @param {string} repoRoot
 * @returns {{ tag: string, version: string }|null}
 */
function latestReleaseTag(repoRoot) {
  const output = git(repoRoot, ['tag', '--list', `${TAG_PREFIX}*`]);
  const parsed = output.split('\n').map(line => line.trim()).filter(Boolean).map(tag => {
    const match = /^eventcontracts\/v(\d+\.\d+\.\d+)$/.exec(tag);
    return match ? { tag, version: match[1] } : null;
  }).filter(Boolean);
  parsed.sort((left, right) => compareSemver(left.version, right.version));
  return parsed.length === 0 ? null : parsed[parsed.length - 1];
}

/**
 * @param {string} repoRoot
 * @param {string} ref
 * @returns {string[]}
 */
function listSchemas(repoRoot, ref) {
  const output = git(repoRoot, ['ls-tree', '-r', '--name-only', ref]);
  return output.split('\n').map(line => line.trim()).filter(isProductionSchema);
}

/**
 * @param {string} repoRoot
 * @param {string} ref
 * @param {string} relativePath
 * @returns {object}
 */
function readSchema(repoRoot, ref, relativePath) {
  const text = git(repoRoot, ['show', `${ref}:${relativePath}`]);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Cannot parse ${relativePath} at ${ref}: ${error.message}`);
  }
}

/**
 * @param {string} repoRoot
 * @param {string} tag
 * @returns {string[]}
 */
function changedPaths(repoRoot, tag) {
  const output = git(repoRoot, ['diff', '--no-renames', '--name-only', tag, 'HEAD']);
  return output.split('\n').map(line => line.trim()).filter(Boolean);
}

/**
 * @param {string} repoRoot
 * @param {string} tag
 */
function diffSinceTag(repoRoot, tag) {
  const before = new Set(listSchemas(repoRoot, tag));
  const after = listSchemas(repoRoot, 'HEAD');
  const breaking = [];
  const nonBreaking = [];
  const added = [];
  const removed = [];

  for (const schema of before) {
    if (!after.includes(schema)) {
      removed.push(schema);
    }
  }

  for (const schema of after) {
    if (!before.has(schema)) {
      added.push(schema);
      continue;
    }
    const oldSchema = readSchema(repoRoot, tag, schema);
    const newSchema = readSchema(repoRoot, 'HEAD', schema);
    if (JSON.stringify(oldSchema) === JSON.stringify(newSchema)) {
      continue;
    }
    const analysis = analyzeSchemaChange(oldSchema, newSchema, schema);
    if (analysis.breakingChanges.length > 0) {
      breaking.push({ schema, changes: analysis.breakingChanges });
    } else {
      nonBreaking.push({ schema, changes: analysis.nonBreakingChanges });
    }
  }

  const paths = changedPaths(repoRoot, tag);
  return {
    breaking,
    nonBreaking,
    added,
    removed,
    otherChanged: paths.some(pathAffectsRelease)
  };
}

function emptyDiff() {
  return {
    breaking: [],
    nonBreaking: [],
    added: [],
    removed: [],
    otherChanged: false
  };
}

/**
 * @param {{ repoRoot?: string, baseline?: string, tag?: { tag: string, version: string }|null }} [options]
 */
function resolvePackageVersion(options = {}) {
  const repoRoot = options.repoRoot || repositoryRoot();
  const baseline = options.baseline || readBaselineVersion();
  const tag = options.tag === undefined ? latestReleaseTag(repoRoot) : options.tag;

  if (!tag) {
    return {
      previous: baseline,
      released: baseline,
      version: baseline,
      bump: 'baseline',
      publish: true,
      tag: null,
      ...emptyDiff()
    };
  }

  const diff = diffSinceTag(repoRoot, tag.tag);
  const bump = classifyDiff(diff);
  return {
    previous: tag.version,
    released: tag.version,
    version: bump === 'none' ? tag.version : bumpVersion(tag.version, bump),
    bump,
    publish: bump !== 'none',
    tag: tag.tag,
    ...diff
  };
}

/**
 * Version already published, or the baseline when no release tag exists.
 * Does not apply a bump.
 * @param {{ repoRoot?: string }} [options]
 * @returns {string}
 */
function releasedPackageVersion(options = {}) {
  const repoRoot = options.repoRoot || repositoryRoot();
  const tag = latestReleaseTag(repoRoot);
  return tag ? tag.version : readBaselineVersion();
}

/**
 * Local smoke-test version. Never the version CI publishes.
 * @param {object} result
 * @param {string} label
 */
function withPrerelease(result, label) {
  if (!label) {
    return result;
  }
  if (!PRERELEASE_LABEL.test(label)) {
    throw new Error(`Invalid prerelease label "${label}".`);
  }
  const base = result.publish ? result.version : result.released;
  return {
    ...result,
    version: `${base}-${label}`,
    publish: false
  };
}

/**
 * @param {object} result
 * @returns {string}
 */
function renderNotes(result) {
  const lines = [
    `Bump: ${result.bump}`,
    `Previous: ${result.previous}`,
    ''
  ];

  if (result.bump === 'baseline') {
    lines.push('No prior tag. This publishes the baseline in version.props.');
    lines.push('');
  }

  appendList(lines, 'Breaking', result.breaking.map(item => {
    const details = (item.changes || []).map(change => change.description).join('; ');
    return details ? `${item.schema}: ${details}` : item.schema;
  }));
  appendList(lines, 'Removed', result.removed);
  appendList(lines, 'Added', result.added);
  appendList(lines, 'Compatible schema edits', result.nonBreaking.map(item => {
    const details = (item.changes || []).map(change => change.description).join('; ');
    return details ? `${item.schema}: ${details}` : item.schema;
  }));

  if (result.bump === 'patch') {
    lines.push('No schema bump. Publishing a patch for changes under ' + RELEASE_PATHS.join(', ') + '.');
    lines.push('');
  }
  if (result.bump === 'none') {
    lines.push('No release changes since the last tag.');
    lines.push('');
  }

  return `${lines.join('\n').trim()}\n`;
}

/**
 * @param {string[]} lines
 * @param {string} title
 * @param {string[]} items
 */
function appendList(lines, title, items) {
  if (!items || items.length === 0) {
    return;
  }
  lines.push(`### ${title}`);
  lines.push('');
  items.forEach(item => lines.push(`- ${item}`));
  lines.push('');
}

/**
 * @param {string} file
 * @param {object} result
 * @param {string} packageId
 */
function writeGithubOutput(file, result, packageId) {
  const lines = [
    `version=${result.version}`,
    `publish=${result.publish}`,
    `bump=${result.bump}`,
    `released=${result.released}`,
    `package-id=${packageId}`,
    `release-tag=${TAG_PREFIX}${result.version}`
  ];
  fs.appendFileSync(file, `${lines.join('\n')}\n`);
}

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  const options = {
    prerelease: '',
    notes: false,
    githubOutput: '',
    repoRoot: ''
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--prerelease') {
      options.prerelease = argv[index + 1] || '';
      index += 1;
    } else if (arg === '--notes') {
      options.notes = true;
    } else if (arg === '--github-output') {
      options.githubOutput = argv[index + 1] || '';
      index += 1;
    } else if (arg === '--repo') {
      options.repoRoot = argv[index + 1] || '';
      index += 1;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

function printHelp() {
  console.log(`Usage:
  node resolve-package-version.js [--prerelease <label>] [--github-output <file>] [--notes]

Prints JSON: previous, released, version, bump, publish.
--prerelease appends a local smoke-test label and sets publish to false.
--notes prints the GitHub Release body for the release version.
version.props is the baseline. The latest eventcontracts/v* tag is the released version.`);
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    printHelp();
    return;
  }
  const resolved = resolvePackageVersion(options.repoRoot ? { repoRoot: options.repoRoot } : {});
  if (options.notes) {
    process.stdout.write(renderNotes(resolved));
    return;
  }
  const result = withPrerelease(resolved, options.prerelease);
  if (options.githubOutput) {
    // Loaded here because defaults.js requires this module for the baseline version.
    const { resolvePackageId } = require('./defaults');
    writeGithubOutput(options.githubOutput, result, resolvePackageId());
  }
  process.stdout.write(`${JSON.stringify({
    previous: result.previous,
    released: result.released,
    version: result.version,
    bump: result.bump,
    publish: result.publish,
    tag: result.tag
  })}\n`);
}

module.exports = {
  RELEASE_PATHS,
  TAG_PREFIX,
  appendList,
  bumpVersion,
  classifyDiff,
  pathAffectsRelease,
  readBaselineVersion,
  releasedPackageVersion,
  renderNotes,
  resolvePackageVersion,
  withPrerelease,
  writeGithubOutput
};

// Last, so a module that requires this one while main runs (defaults.js) sees the exports.
if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
