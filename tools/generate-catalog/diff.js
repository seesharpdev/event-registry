/**
 * Field-level diff between two versions of the same event.
 *
 * The rows come from the field table, so nested fields are covered. Whether a change is
 * breaking comes from the compatibility check, which looks at top-level fields only. A nested
 * change has no verdict (breaking is null) rather than a guess, and a diff with such a change
 * is not reported as compatible: its overall verdict is null, which means unknown.
 */

const { analyzeSchemaChange } = require('../check-compatibility');
const { describeSchemaFields } = require('./fields');

/**
 * Attributes compared between two rows of the same path.
 * @type {{ key: string, label: string }[]}
 */
const COMPARED = [
  { key: 'type', label: 'type' },
  { key: 'format', label: 'format' },
  { key: 'required', label: 'required' }
];

/**
 * @param {unknown} value
 * @returns {string}
 */
function show(value) {
  if (value === '' || value === undefined) {
    return 'none';
  }
  return String(value);
}

/**
 * @param {string[]} values
 * @returns {string}
 */
function list(values) {
  return values.length === 0 ? 'none' : values.join(', ');
}

/**
 * What changed on a field that exists in both versions.
 * @param {object} before
 * @param {object} after
 * @returns {string[]}
 */
function describeChanges(before, after) {
  const changes = [];

  COMPARED.forEach(({ key, label }) => {
    if (before[key] !== after[key]) {
      const from = key === 'required' ? (before.required ? 'required' : 'optional') : show(before[key]);
      const to = key === 'required' ? (after.required ? 'required' : 'optional') : show(after[key]);
      changes.push(`${label} ${from} → ${to}`);
    }
  });

  const addedEnum = after.enumValues.filter(value => !before.enumValues.includes(value));
  const removedEnum = before.enumValues.filter(value => !after.enumValues.includes(value));
  if (addedEnum.length > 0) {
    changes.push(`enum added ${list(addedEnum)}`);
  }
  if (removedEnum.length > 0) {
    changes.push(`enum removed ${list(removedEnum)}`);
  }

  if (before.constraints.join('\n') !== after.constraints.join('\n')) {
    changes.push(`constraints ${list(before.constraints)} → ${list(after.constraints)}`);
  }

  return changes;
}

/**
 * Verdict from the compatibility check for a top-level field: true, false, or null for unknown.
 * @param {string} path
 * @param {{ breakingChanges: { field: string }[], nonBreakingChanges: { field: string }[] }} analysis
 * @returns {boolean|null}
 */
function verdictFor(path, analysis) {
  if (analysis.breakingChanges.some(change => change.field === path)) {
    return true;
  }
  if (analysis.nonBreakingChanges.some(change => change.field === path)) {
    return false;
  }
  return null;
}

/**
 * Whether the new version is backward compatible: false when the check found a breaking
 * change, null when some change was not classified (a nested field, or an edit the check does
 * not look at), and true only when every change was classified as compatible.
 * @param {{ breakingChanges: object[] }} analysis
 * @param {{ breaking: boolean|null }[]} changes
 * @returns {boolean|null}
 */
function overallVerdict(analysis, changes) {
  if (analysis.breakingChanges.length > 0 || changes.some(change => change.breaking === true)) {
    return false;
  }
  return changes.some(change => change.breaking === null) ? null : true;
}

/**
 * Diff of the fields of two schema versions.
 * @param {object} oldSchema
 * @param {object} newSchema
 * @param {string} schemaPath Used in compatibility messages only
 * @returns {{
 *   compatible: boolean|null,
 *   changes: { path: string, kind: 'added'|'removed'|'changed', details: string[], breaking: boolean|null }[]
 * }}
 */
function diffSchemas(oldSchema, newSchema, schemaPath) {
  const analysis = analyzeSchemaChange(oldSchema, newSchema, schemaPath);
  const oldRows = new Map(describeSchemaFields(oldSchema).map(row => [row.path, row]));
  const newRows = new Map(describeSchemaFields(newSchema).map(row => [row.path, row]));
  const changes = [];
  const insideChanged = (path, others) => [...others].some(other => {
    return path.startsWith(`${other}.`) || path.startsWith(`${other}[]`);
  });
  const addedPaths = new Set();
  const removedPaths = new Set();

  for (const [path, row] of newRows) {
    const before = oldRows.get(path);
    if (!before) {
      addedPaths.add(path);
      // The fields of an added object come with it, so they are not listed again.
      if (insideChanged(path, addedPaths)) {
        continue;
      }
      changes.push({
        path,
        kind: 'added',
        details: [row.required ? 'required' : 'optional'],
        breaking: verdictFor(path, analysis)
      });
      continue;
    }
    const details = describeChanges(before, row);
    if (details.length > 0) {
      changes.push({ path, kind: 'changed', details, breaking: verdictFor(path, analysis) });
    }
  }

  for (const [path] of oldRows) {
    if (!newRows.has(path)) {
      if (insideChanged(path, removedPaths)) {
        continue;
      }
      removedPaths.add(path);
      changes.push({ path, kind: 'removed', details: [], breaking: verdictFor(path, analysis) });
    }
  }

  return { compatible: overallVerdict(analysis, changes), changes };
}

module.exports = {
  diffSchemas
};
