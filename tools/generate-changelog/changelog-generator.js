#!/usr/bin/env node

/**
 * Changelog and release notes for EventContracts, built from schema diffs.
 *
 * Each release is the diff between two refs (normally two eventcontracts/vX.Y.Z tags, or the
 * latest tag and HEAD for the release being published). Entries are grouped by event, then by
 * schema version. Breaking or non-breaking comes from analyzeSchemaChange() in
 * tools/check-compatibility.js, the same analysis the compatibility check and the package
 * version bump use. Only schema changes are listed.
 *
 * This module is not in RELEASE_PATHS (resolve-package-version.js). It writes nothing into the
 * package, so changing it does not publish a new version.
 *
 * Usage:
 *   node tools/generate-changelog/changelog-generator.js --release
 *   node tools/generate-changelog/changelog-generator.js --history --out CHANGELOG.md
 *   node tools/generate-changelog/changelog-generator.js --from <ref> --to <ref> [--version <label>]
 */

const fs = require('fs');
const { analyzeSchemaChange } = require('../check-compatibility');
const { repositoryRoot } = require('../validate-schema-helpers');
const { resolveRepositoryUrl } = require('../generate-contracts/defaults');
const {
  TAG_PREFIX,
  changedPaths,
  git,
  listSchemas,
  pathAffectsRelease,
  readSchema,
  releaseTags,
  resolvePackageVersion
} = require('../generate-contracts/resolve-package-version');

const SCHEMA_FILE = /^events\/([^/]+)\/([^/]+)\/(v\d+)\/schema\.json$/;

// GitHub rejects a release body longer than 125000 characters.
const RELEASE_BODY_LIMIT = 120000;

/**
 * Required and optional top-level fields of a schema.
 * @param {object} schema
 * @returns {{ required: string[], optional: string[] }}
 */
function describeFields(schema) {
  const names = Object.keys(schema.properties || {});
  const requiredSet = new Set(schema.required || []);
  const required = names.filter(name => requiredSet.has(name));
  (schema.required || []).forEach(name => {
    if (!names.includes(name)) {
      required.push(name);
    }
  });
  return {
    required: required.slice().sort(),
    optional: names.filter(name => !requiredSet.has(name)).sort()
  };
}

/**
 * @param {string} schemaPath
 * @returns {{ domain: string, eventName: string, version: string }}
 */
function parseSchemaPath(schemaPath) {
  const match = SCHEMA_FILE.exec(schemaPath);
  if (!match) {
    throw new Error(`Not a schema path: ${schemaPath}`);
  }
  return { domain: match[1], eventName: match[2], version: match[3] };
}

/**
 * @param {string} version vN
 * @returns {number}
 */
function versionNumber(version) {
  return Number(version.slice(1));
}

/**
 * One schema file between two refs, or null when it did not change.
 * @param {string} repoRoot
 * @param {string} schemaPath
 * @param {string|null} from
 * @param {string} to
 * @param {Set<string>} before
 * @param {Set<string>} after
 */
function describeSchema(repoRoot, schemaPath, from, to, before, after) {
  const entry = {
    ...parseSchemaPath(schemaPath),
    path: schemaPath,
    status: 'changed',
    fields: null,
    changes: [],
    warnings: [],
    otherEdits: false
  };

  if (!after.has(schemaPath)) {
    entry.status = 'removed';
    entry.fields = describeFields(readSchema(repoRoot, from, schemaPath));
    entry.changes.push({
      type: 'REMOVED_SCHEMA',
      field: null,
      description: `Removed schema ${entry.version}`,
      breaking: true
    });
    return entry;
  }

  const newSchema = readSchema(repoRoot, to, schemaPath);
  if (!before.has(schemaPath)) {
    entry.status = 'added';
    entry.fields = describeFields(newSchema);
    return entry;
  }

  const oldSchema = readSchema(repoRoot, from, schemaPath);
  if (JSON.stringify(oldSchema) === JSON.stringify(newSchema)) {
    return null;
  }

  const analysis = analyzeSchemaChange(oldSchema, newSchema, schemaPath);
  analysis.breakingChanges.forEach(change => entry.changes.push({ ...change, breaking: true }));
  analysis.nonBreakingChanges.forEach(change => entry.changes.push({ ...change, breaking: false }));
  entry.warnings = analysis.warnings;
  entry.otherEdits = hasUnclassifiedEdits(oldSchema, newSchema, entry.changes);
  return entry;
}

/**
 * JSON text with object keys in sorted order, so two schemas that differ only in key order match.
 * @param {unknown} value
 * @returns {string}
 */
function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * @param {object} schema
 * @returns {object} A copy where a missing properties or required matches an empty one.
 */
function withTopLevelDefaults(schema) {
  const copy = JSON.parse(JSON.stringify(schema));
  copy.properties = copy.properties || {};
  copy.required = copy.required || [];
  return copy;
}

/**
 * The new schema with every edit the compatibility check classified put back to its old value.
 * @param {object} oldSchema
 * @param {object} newSchema
 * @param {{ type: string, field: string|null, attribute?: string }[]} changes
 * @returns {object}
 */
function revertClassifiedChanges(oldSchema, newSchema, changes) {
  const reverted = withTopLevelDefaults(newSchema);
  const old = withTopLevelDefaults(oldSchema);

  changes.forEach(change => {
    const { type, field, attribute } = change;
    if (type === 'REMOVED_REQUIRED_FIELD' || type === 'ADDED_REQUIRED_FIELD') {
      reverted.required = [...old.required];
      if (type === 'ADDED_REQUIRED_FIELD' && !(field in old.properties)) {
        delete reverted.properties[field];
      }
    } else if (type === 'REMOVED_PROPERTY') {
      reverted.properties[field] = JSON.parse(JSON.stringify(old.properties[field]));
    } else if (type === 'ADDED_OPTIONAL_FIELD') {
      delete reverted.properties[field];
    } else if (attribute && reverted.properties[field] && old.properties[field]) {
      if (attribute in old.properties[field]) {
        reverted.properties[field][attribute] = JSON.parse(JSON.stringify(old.properties[field][attribute]));
      } else {
        delete reverted.properties[field][attribute];
      }
    }
  });
  return reverted;
}

/**
 * True when the schemas differ in more than the edits the compatibility check classified, such
 * as a description, a nested property, or a constraint the check does not compare. Put the
 * classified edits back in the new schema: whatever still differs from the old one is unclassified.
 * Edits that only reorder keys count as unclassified when nothing else was classified.
 * @param {object} oldSchema
 * @param {object} newSchema
 * @param {{ type: string, field: string|null, attribute?: string }[]} changes
 * @returns {boolean}
 */
function hasUnclassifiedEdits(oldSchema, newSchema, changes) {
  if (changes.length === 0) {
    return true;
  }
  const reverted = revertClassifiedChanges(oldSchema, newSchema, changes);
  return canonicalJson(reverted) !== canonicalJson(withTopLevelDefaults(oldSchema));
}

/**
 * Release model for the schema changes between two refs.
 * @param {string} repoRoot
 * @param {{ from: string|null, to: string, version: string, date?: string, compareFrom?: string|null, compareTo?: string }} options
 *   from is null for the first release: every schema is then added.
 *   compareFrom and compareTo name the refs in the compare link when they differ from from and to.
 */
function buildRelease(repoRoot, options) {
  const { from, to, version } = options;
  const before = new Set(from ? listSchemas(repoRoot, from) : []);
  const after = new Set(listSchemas(repoRoot, to));
  const paths = [...new Set([...before, ...after])].sort();

  const schemas = paths
    .map(schemaPath => describeSchema(repoRoot, schemaPath, from, to, before, after))
    .filter(Boolean);

  const packageInputsChanged = from
    ? changedPaths(repoRoot, from, to).some(pathAffectsRelease)
    : true;

  return {
    version,
    date: options.date || commitDate(repoRoot, to),
    initial: !from,
    compareFrom: options.compareFrom === undefined ? from : options.compareFrom,
    compareTo: options.compareTo || to,
    schemas,
    packageInputsChanged
  };
}

/**
 * @param {string} repoRoot
 * @param {string} ref
 * @returns {string} YYYY-MM-DD
 */
function commitDate(repoRoot, ref) {
  return git(repoRoot, ['log', '-1', '--format=%cs', ref]).trim();
}

/**
 * @param {object} release
 * @returns {boolean}
 */
function hasBreakingChanges(release) {
  return release.schemas.some(schema => schema.changes.some(change => change.breaking));
}

/**
 * Events in name order, each with its schema versions in version order.
 * @param {object} release
 * @returns {{ name: string, schemas: object[] }[]}
 */
function groupByEvent(release) {
  const groups = new Map();
  release.schemas.forEach(schema => {
    const name = `${schema.domain}/${schema.eventName}`;
    if (!groups.has(name)) {
      groups.set(name, []);
    }
    groups.get(name).push(schema);
  });
  return [...groups.keys()].sort().map(name => ({
    name,
    schemas: groups.get(name).sort((a, b) => versionNumber(a.version) - versionNumber(b.version))
  }));
}

/**
 * @param {string[]} names
 * @returns {string}
 */
function fieldList(names) {
  return names.map(name => `\`${name}\``).join(', ');
}

/**
 * Markdown for one release.
 * @param {object} release
 * @param {{ repoUrl: string, withTitle: boolean }} options
 *   withTitle adds the version heading, as in CHANGELOG.md. A release body leaves it out
 *   because GitHub shows the release title.
 * @returns {string}
 */
function renderRelease(release, options) {
  const base = options.withTitle ? 2 : 1;
  const eventHeading = '#'.repeat(base + 1);
  const schemaHeading = '#'.repeat(base + 2);
  const lines = [];

  if (options.withTitle) {
    lines.push(`${'#'.repeat(base)} ${release.version} - ${release.date}`, '');
  }

  if (release.initial) {
    lines.push('Initial release.', '');
  }
  if (hasBreakingChanges(release)) {
    lines.push('**This release contains breaking changes.**', '');
  }

  if (release.schemas.length === 0) {
    lines.push(release.packageInputsChanged
      ? 'No schema changes. Event metadata, the generator, or the publish script changed.'
      : 'No schema changes.');
    lines.push('');
  }

  groupByEvent(release).forEach(group => {
    lines.push(`${eventHeading} ${group.name}`, '');
    group.schemas.forEach(schema => {
      lines.push(`${schemaHeading} ${schema.version} (${schema.status})`, '');
      renderSchemaBody(schema, lines);
    });
  });

  if (release.compareFrom) {
    const url = `${options.repoUrl}/compare/${release.compareFrom}...${release.compareTo}`;
    lines.push(`Full diff: [${release.compareFrom}...${release.compareTo}](${url})`, '');
  }

  return lines.join('\n');
}

/**
 * @param {object} schema
 * @param {string[]} lines
 */
function renderSchemaBody(schema, lines) {
  if (schema.status === 'added' || schema.status === 'removed') {
    if (schema.status === 'removed') {
      lines.push('- **Breaking:** Removed schema. Consumers of this version stop receiving contracts.');
    }
    if (schema.fields.required.length > 0) {
      lines.push(`- Required fields: ${fieldList(schema.fields.required)}`);
    }
    if (schema.fields.optional.length > 0) {
      lines.push(`- Optional fields: ${fieldList(schema.fields.optional)}`);
    }
    lines.push('');
    return;
  }

  schema.changes.forEach(change => {
    lines.push(change.breaking
      ? `- **Breaking:** ${change.description}`
      : `- Non-breaking: ${change.description}`);
  });
  if (schema.otherEdits) {
    lines.push('- Other edits that the compatibility check does not classify, such as descriptions or nested properties.');
  }
  schema.warnings.forEach(warning => lines.push(`- Warning: ${warning}`));
  lines.push('');
}

/**
 * @param {object[]} releases Newest first.
 * @param {{ repoUrl: string }} options
 * @returns {string}
 */
function renderChangelog(releases, options) {
  const sections = releases.map(release => renderRelease(release, { ...options, withTitle: true }).trimEnd());
  return `# Changelog\n\n${sections.join('\n\n')}\n`;
}

/**
 * @param {string} markdown
 * @param {number} [limit]
 * @returns {string}
 */
function truncateForRelease(markdown, limit = RELEASE_BODY_LIMIT) {
  if (markdown.length <= limit) {
    return markdown;
  }
  const note = '\n\n_Truncated. The full text is in the CHANGELOG.md release asset._\n';
  const cut = markdown.lastIndexOf('\n', limit - note.length);
  return `${markdown.slice(0, cut > 0 ? cut : limit - note.length)}${note}`;
}

/**
 * Release for the version resolvePackageVersion chose: the latest tag up to HEAD.
 * @param {string} repoRoot
 * @param {object} resolved Result of resolvePackageVersion.
 * @returns {object|null} null when nothing is released.
 */
function buildPendingRelease(repoRoot, resolved) {
  if (resolved.bump === 'none') {
    return null;
  }
  return buildRelease(repoRoot, {
    from: resolved.tag,
    to: 'HEAD',
    version: resolved.version,
    compareFrom: resolved.tag,
    compareTo: `${TAG_PREFIX}${resolved.version}`
  });
}

/**
 * Body for the GitHub release of the version about to be published.
 * @param {string} repoRoot
 * @param {object} resolved Result of resolvePackageVersion.
 * @param {{ repoUrl?: string, limit?: number }} [options] limit caps the body length and defaults
 *   to the GitHub release body limit.
 * @returns {string}
 */
function renderPendingRelease(repoRoot, resolved, options = {}) {
  const release = buildPendingRelease(repoRoot, resolved);
  if (!release) {
    return 'No release changes since the last tag.\n';
  }
  const repoUrl = options.repoUrl || resolveRepositoryUrl();
  const body = renderRelease(release, { repoUrl, withTitle: false });
  return truncateForRelease(`${body.trimEnd()}\n`, options.limit);
}

/**
 * Refs in a compare link that GitHub cannot resolve. A release tag or a commit SHA resolves.
 * HEAD and remote-tracking names such as origin/main do not, so the link would be dead.
 * @param {string[]} refs
 * @returns {string[]}
 */
function unresolvableCompareRefs(refs) {
  const resolvable = ref => new RegExp(`^${TAG_PREFIX}\\d+\\.\\d+\\.\\d+$`).test(ref) || /^[0-9a-f]{7,40}$/i.test(ref);
  return refs.filter(ref => !resolvable(ref));
}

/**
 * Every tagged release plus the pending one, newest first.
 * @param {string} repoRoot
 * @param {object} [resolved] Result of resolvePackageVersion. Omit to leave out the pending release.
 * @returns {object[]}
 */
function buildHistory(repoRoot, resolved) {
  const tags = releaseTags(repoRoot);
  const releases = tags.map((entry, index) => buildRelease(repoRoot, {
    from: index === 0 ? null : tags[index - 1].tag,
    to: entry.tag,
    version: entry.version
  }));
  const pending = resolved ? buildPendingRelease(repoRoot, resolved) : null;
  if (pending) {
    releases.push(pending);
  }
  return releases.reverse();
}

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  const options = { release: false, history: false, from: '', to: 'HEAD', version: '', out: '', repoRoot: '', repoUrl: '' };
  const valueFlags = {
    '--from': 'from',
    '--to': 'to',
    '--version': 'version',
    '--out': 'out',
    '--repo': 'repoRoot',
    '--repo-url': 'repoUrl'
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--release') {
      options.release = true;
    } else if (arg === '--history') {
      options.history = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (valueFlags[arg]) {
      options[valueFlags[arg]] = argv[index + 1] || '';
      index += 1;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

function printHelp() {
  console.log(`Usage:
  node changelog-generator.js --release
  node changelog-generator.js --history [--out CHANGELOG.md]
  node changelog-generator.js --from <ref> [--to <ref>] [--version <label>]

--release  Release notes for the version about to be published: the latest
           eventcontracts/v* tag up to HEAD. Used as the GitHub release body.
--history  CHANGELOG.md text: every eventcontracts/v* release, plus the pending one.
--from     Changelog for the schema changes between two refs (tags or commits).
           --to defaults to HEAD. --version labels the entry and defaults to --to.
           The compare link only resolves on GitHub for tags and commit SHAs, so any
           other ref (HEAD, origin/main) gets a warning.
--out      Write to a file instead of stdout.
--repo     Repository to read. Defaults to the current repository.
--repo-url Base URL for compare links. Defaults to the GitHub Actions repository.

Only schema changes are listed. Breaking or non-breaking comes from check-compatibility.js.`);
}

/**
 * @param {string[]} argv
 * @returns {string} The Markdown, or an empty string when help was printed.
 */
function run(argv) {
  const options = parseArgs(argv);
  const modes = [options.release, options.history, Boolean(options.from)].filter(Boolean).length;
  if (options.help || modes === 0) {
    printHelp();
    return '';
  }
  if (modes > 1) {
    throw new Error('Use only one of --release, --history, or --from.');
  }

  const repoRoot = options.repoRoot || repositoryRoot();
  const repoUrl = options.repoUrl || resolveRepositoryUrl();

  let text;
  if (options.release) {
    text = renderPendingRelease(repoRoot, resolvePackageVersion({ repoRoot }), { repoUrl });
  } else if (options.history) {
    text = renderChangelog(buildHistory(repoRoot, resolvePackageVersion({ repoRoot })), { repoUrl });
  } else {
    const dead = unresolvableCompareRefs([options.from, options.to]);
    if (dead.length > 0) {
      console.error(
        `Warning: ${dead.join(', ')} ${dead.length === 1 ? 'is' : 'are'} neither a release tag (${TAG_PREFIX}X.Y.Z) `
        + 'nor a commit SHA, so the compare link in the changelog will not resolve on GitHub.'
      );
    }
    const release = buildRelease(repoRoot, {
      from: options.from,
      to: options.to,
      version: options.version || options.to
    });
    text = renderChangelog([release], { repoUrl });
  }

  if (options.out) {
    fs.writeFileSync(options.out, text);
  } else {
    process.stdout.write(text);
  }
  return text;
}

if (require.main === module) {
  try {
    run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = {
  RELEASE_BODY_LIMIT,
  buildHistory,
  buildPendingRelease,
  buildRelease,
  describeFields,
  groupByEvent,
  hasBreakingChanges,
  hasUnclassifiedEdits,
  renderChangelog,
  renderPendingRelease,
  renderRelease,
  run,
  truncateForRelease,
  unresolvableCompareRefs
};
