/**
 * Backward Compatibility Checker
 * 
 * Compares two versions of a schema to detect breaking changes.
 * Breaking changes require a version increment (v1 → v2).
 * 
 * Usage:
 *   node check-compatibility.js <schema-path> [base-branch]
 *   node check-compatibility.js --all [base-branch]
 *   node check-compatibility.js --changed-only [base-branch]
 *   node check-compatibility.js --verify-versions [base-branch]
 * 
 * Examples:
 *   node check-compatibility.js events/orders/OrderCreated/v1/schema.json main
 *   node check-compatibility.js --all origin/main
 *   node check-compatibility.js --changed-only
 *   node check-compatibility.js --verify-versions origin/main
 */

const fs = require('fs');
const path = require('path');
const { execSync, execFileSync } = require('child_process');
const { diff } = require('json-schema-diff');
const {
  loadJsonFile,
  findAllSchemas,
  parseEventPath,
  isExcludedFixture,
  isValidVersionFolder,
  eventsDirectory,
  repositoryRoot
} = require('./validate-schema-helpers');

/**
 * Classification of schema changes
 */
const BREAKING_CHANGE_TYPES = new Set([
  'remove',
  'type.remove',
  'type.update',
  'required.add',
  'enum.remove',
  'minLength.add',
  'maxLength.remove',
  'minimum.add',
  'maximum.remove',
  'pattern.add',
  'format.add'
]);

/**
 * Get file content from git branch
 */
function getFileFromBranch(filePath, branch) {
  try {
    const relativePath = path.relative(repositoryRoot(), filePath).replace(/\\/g, '/');
    const content = execSync(`git show ${branch}:${relativePath}`, { 
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe']
    });
    return content;
  } catch (error) {
    return null; // File doesn't exist in base branch (new file)
  }
}

/**
 * Get list of changed schema files
 */
function getChangedSchemas(baseBranch) {
  try {
    const diff = execSync(`git diff --name-only ${baseBranch}...HEAD`, { encoding: 'utf8' });
    const changedFiles = diff.split('\n').filter(f => f.trim());
    
    // Filter for schema.json files
    return changedFiles
      .filter(file => file.endsWith('schema.json') && file.includes('events/'))
      .filter(file => !isExcludedFixture(file))
      .map(file => path.resolve(repositoryRoot(), file));
  } catch (error) {
    console.error(`Error getting changed files: ${error.message}`);
    return [];
  }
}

/**
 * Analyze a single schema change for breaking changes.
 *
 * Each change has a type, the top-level property it concerns (field), and a description.
 * A change to one attribute of a property (type, format, pattern, minLength, minimum,
 * maxLength, maximum, enum) also names it in attribute. Required-list changes, and a property
 * added or removed as a whole, have no attribute. The changelog uses that to tell which edits
 * the check classified and which it did not.
 */
function analyzeSchemaChange(oldSchema, newSchema, schemaPath) {
  const breakingChanges = [];
  const nonBreakingChanges = [];
  const warnings = [];

  try {
    // Check for removed required fields
    const oldRequired = new Set(oldSchema.required || []);
    const newRequired = new Set(newSchema.required || []);
    
    oldRequired.forEach(field => {
      if (!newRequired.has(field)) {
        breakingChanges.push({
          type: 'REMOVED_REQUIRED_FIELD',
          field: field,
          description: `Removed required field: ${field}`
        });
      }
    });

    // Check for fields that became required
    const previousProperties = new Set(Object.keys(oldSchema.properties || {}));
    newRequired.forEach(field => {
      if (!oldRequired.has(field)) {
        const description = previousProperties.has(field)
          ? `Made field required: ${field} (previously optional)`
          : `Added required field: ${field}`;
        breakingChanges.push({
          type: 'ADDED_REQUIRED_FIELD',
          field: field,
          description
        });
      }
    });

    // Check for removed properties
    const oldProps = Object.keys(oldSchema.properties || {});
    const newProps = Object.keys(newSchema.properties || {});
    
    oldProps.forEach(prop => {
      if (!newProps.includes(prop)) {
        breakingChanges.push({
          type: 'REMOVED_PROPERTY',
          field: prop,
          description: `Removed property: ${prop}`
        });
      }
    });

    // Check for type changes
    oldProps.forEach(prop => {
      if (newProps.includes(prop)) {
        const oldType = oldSchema.properties[prop].type;
        const newType = newSchema.properties[prop].type;
        
        if (oldType !== newType) {
          breakingChanges.push({
            type: 'TYPE_CHANGE',
            field: prop,
            attribute: 'type',
            description: `Changed type of ${prop}: ${oldType} → ${newType}`
          });
        }

        // Check for format changes
        const oldFormat = oldSchema.properties[prop].format;
        const newFormat = newSchema.properties[prop].format;
        
        if (oldFormat && newFormat && oldFormat !== newFormat) {
          breakingChanges.push({
            type: 'FORMAT_CHANGE',
            field: prop,
            attribute: 'format',
            description: `Changed format of ${prop}: ${oldFormat} → ${newFormat}`
          });
        }

        // Check for added constraints
        const oldProp = oldSchema.properties[prop];
        const newProp = newSchema.properties[prop];

        if (!oldProp.pattern && newProp.pattern) {
          breakingChanges.push({
            type: 'CONSTRAINT_ADDED',
            field: prop,
            attribute: 'pattern',
            description: `Added pattern constraint to ${prop}: ${newProp.pattern}`
          });
        }

        if (oldProp.minLength === undefined && newProp.minLength !== undefined) {
          breakingChanges.push({
            type: 'CONSTRAINT_ADDED',
            field: prop,
            attribute: 'minLength',
            description: `Added minLength constraint to ${prop}: ${newProp.minLength}`
          });
        }

        if (oldProp.minimum === undefined && newProp.minimum !== undefined) {
          breakingChanges.push({
            type: 'CONSTRAINT_ADDED',
            field: prop,
            attribute: 'minimum',
            description: `Added minimum constraint to ${prop}: ${newProp.minimum}`
          });
        }

        if (oldProp.maxLength !== undefined && newProp.maxLength === undefined) {
          breakingChanges.push({
            type: 'CONSTRAINT_REMOVED',
            field: prop,
            attribute: 'maxLength',
            description: `Removed maxLength constraint from ${prop}`
          });
        }

        if (oldProp.maximum !== undefined && newProp.maximum === undefined) {
          breakingChanges.push({
            type: 'CONSTRAINT_REMOVED',
            field: prop,
            attribute: 'maximum',
            description: `Removed maximum constraint from ${prop}`
          });
        }

        // Check for enum value removal
        if (oldProp.enum && newProp.enum) {
          const removedValues = oldProp.enum.filter(v => !newProp.enum.includes(v));
          if (removedValues.length > 0) {
            breakingChanges.push({
              type: 'ENUM_VALUE_REMOVED',
              field: prop,
              attribute: 'enum',
              description: `Removed enum values from ${prop}: ${removedValues.join(', ')}`
            });
          }
        }
      }
    });

    // Check for added properties (non-breaking if optional)
    newProps.forEach(prop => {
      if (!oldProps.includes(prop)) {
        if (newRequired.has(prop)) {
          // Already caught as ADDED_REQUIRED_FIELD
        } else {
          nonBreakingChanges.push({
            type: 'ADDED_OPTIONAL_FIELD',
            field: prop,
            description: `Added optional field: ${prop}`
          });
        }
      }
    });

    // Check for enum value additions (non-breaking)
    oldProps.forEach(prop => {
      if (newProps.includes(prop)) {
        const oldProp = oldSchema.properties[prop];
        const newProp = newSchema.properties[prop];
        
        if (oldProp.enum && newProp.enum) {
          const addedValues = newProp.enum.filter(v => !oldProp.enum.includes(v));
          if (addedValues.length > 0) {
            nonBreakingChanges.push({
              type: 'ENUM_VALUE_ADDED',
              field: prop,
              attribute: 'enum',
              description: `Added enum values to ${prop}: ${addedValues.join(', ')}`
            });
          }
        }
      }
    });

    // Check for relaxed constraints (non-breaking)
    oldProps.forEach(prop => {
      if (newProps.includes(prop)) {
        const oldProp = oldSchema.properties[prop];
        const newProp = newSchema.properties[prop];

        if (oldProp.minLength !== undefined && 
            newProp.minLength !== undefined && 
            newProp.minLength < oldProp.minLength) {
          nonBreakingChanges.push({
            type: 'CONSTRAINT_RELAXED',
            field: prop,
            attribute: 'minLength',
            description: `Relaxed minLength on ${prop}: ${oldProp.minLength} → ${newProp.minLength}`
          });
        }

        if (oldProp.maxLength !== undefined && 
            newProp.maxLength !== undefined && 
            newProp.maxLength > oldProp.maxLength) {
          nonBreakingChanges.push({
            type: 'CONSTRAINT_RELAXED',
            field: prop,
            attribute: 'maxLength',
            description: `Relaxed maxLength on ${prop}: ${oldProp.maxLength} → ${newProp.maxLength}`
          });
        }
      }
    });

  } catch (error) {
    warnings.push(`Error analyzing schema: ${error.message}`);
  }

  return { breakingChanges, nonBreakingChanges, warnings };
}

/**
 * Compare schema with version from base branch
 */
function checkCompatibility(schemaPath, baseBranch = 'main') {
  console.log(`\n📄 Checking compatibility: ${path.relative(process.cwd(), schemaPath)}`);
  console.log(`   Base branch: ${baseBranch}`);

  // Load current schema
  let currentSchema;
  try {
    currentSchema = loadJsonFile(schemaPath);
  } catch (error) {
    console.log(`   ⚠️  Cannot read current schema: ${error.message}`);
    return { compatible: true, breakingChanges: [], reason: 'skip' };
  }

  // Get schema from base branch
  const baseContent = getFileFromBranch(schemaPath, baseBranch);
  
  if (!baseContent) {
    console.log(`   ℹ️  New schema (doesn't exist in ${baseBranch})`);
    return { compatible: true, breakingChanges: [], reason: 'new' };
  }

  let baseSchema;
  try {
    baseSchema = JSON.parse(baseContent);
  } catch (error) {
    console.log(`   ⚠️  Cannot parse base schema: ${error.message}`);
    return { compatible: true, breakingChanges: [], reason: 'skip' };
  }

  // Check if schemas are identical
  if (JSON.stringify(baseSchema) === JSON.stringify(currentSchema)) {
    console.log(`   ℹ️  No changes detected`);
    return { compatible: true, breakingChanges: [], reason: 'unchanged' };
  }

  // Analyze changes
  const analysis = analyzeSchemaChange(baseSchema, currentSchema, schemaPath);

  // Report results
  if (analysis.breakingChanges.length > 0) {
    console.log(`   ❌ ${analysis.breakingChanges.length} breaking change(s) detected:`);
    analysis.breakingChanges.forEach(change => {
      console.log(`      - ${change.description}`);
    });
  }

  if (analysis.nonBreakingChanges.length > 0) {
    console.log(`   ✅ ${analysis.nonBreakingChanges.length} non-breaking change(s):`);
    analysis.nonBreakingChanges.forEach(change => {
      console.log(`      - ${change.description}`);
    });
  }

  if (analysis.warnings.length > 0) {
    console.log(`   ⚠️  Warnings:`);
    analysis.warnings.forEach(warning => {
      console.log(`      - ${warning}`);
    });
  }

  if (analysis.breakingChanges.length === 0) {
    console.log(`   ✅ Compatible (backward compatible changes only)`);
  } else {
    console.log(`   ❌ Incompatible (requires version increment)`);
  }

  return {
    compatible: analysis.breakingChanges.length === 0,
    breakingChanges: analysis.breakingChanges,
    nonBreakingChanges: analysis.nonBreakingChanges,
    warnings: analysis.warnings
  };
}

/**
 * Check all schemas for compatibility
 */
function checkAllSchemas(baseBranch = 'main') {
  console.log(`🔍 Checking compatibility for all schemas against ${baseBranch}...\n`);

  const eventsDir = eventsDirectory();
  const schemas = findAllSchemas(eventsDir);
  console.log(`Found ${schemas.length} schema(s)\n`);

  const results = schemas.map(schema => ({
    path: schema,
    result: checkCompatibility(schema, baseBranch)
  }));

  // Summary
  console.log('\n============================================================');
  console.log('📊 Compatibility Summary');
  console.log('============================================================');
  console.log(`Total schemas: ${results.length}`);
  
  const newSchemas = results.filter(r => r.result.reason === 'new').length;
  const unchangedSchemas = results.filter(r => r.result.reason === 'unchanged').length;
  const compatibleSchemas = results.filter(r => r.result.compatible && r.result.reason !== 'new' && r.result.reason !== 'unchanged').length;
  const incompatibleSchemas = results.filter(r => !r.result.compatible).length;

  if (newSchemas > 0) {
    console.log(`New: ${newSchemas} ℹ️`);
  }
  if (unchangedSchemas > 0) {
    console.log(`Unchanged: ${unchangedSchemas} ℹ️`);
  }
  if (compatibleSchemas > 0) {
    console.log(`Compatible changes: ${compatibleSchemas} ✅`);
  }
  if (incompatibleSchemas > 0) {
    console.log(`Incompatible changes: ${incompatibleSchemas} ❌`);
  }

  // List incompatible schemas
  const incompatible = results.filter(r => !r.result.compatible);
  if (incompatible.length > 0) {
    console.log('\n❌ Incompatible schemas (breaking changes detected):');
    incompatible.forEach(item => {
      console.log(`  - ${path.relative(process.cwd(), item.path)}`);
      item.result.breakingChanges.forEach(change => {
        console.log(`      • ${change.description}`);
      });
    });
  }

  // Write report
  const report = {
    timestamp: new Date().toISOString(),
    baseBranch: baseBranch,
    totalSchemas: results.length,
    summary: {
      new: newSchemas,
      unchanged: unchangedSchemas,
      compatible: compatibleSchemas,
      incompatible: incompatibleSchemas
    },
    details: results.map(r => ({
      schema: path.relative(process.cwd(), r.path),
      compatible: r.result.compatible,
      reason: r.result.reason,
      breakingChanges: r.result.breakingChanges || [],
      nonBreakingChanges: r.result.nonBreakingChanges || [],
      warnings: r.result.warnings || []
    }))
  };

  const reportPath = path.join(repositoryRoot(), 'tools', 'compatibility-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`\n📄 Detailed report written to: ${reportPath}`);

  return incompatibleSchemas === 0;
}

/**
 * Check only changed schemas
 */
function checkChangedSchemas(baseBranch = 'main') {
  console.log(`🔍 Checking compatibility for changed schemas against ${baseBranch}...\n`);

  const changedSchemas = getChangedSchemas(baseBranch);
  
  if (changedSchemas.length === 0) {
    console.log('ℹ️  No schema changes detected');
    return true;
  }

  console.log(`Found ${changedSchemas.length} changed schema(s)\n`);

  const results = changedSchemas.map(schema => ({
    path: schema,
    result: checkCompatibility(schema, baseBranch)
  }));

  // Summary
  console.log('\n============================================================');
  console.log('📊 Compatibility Summary');
  console.log('============================================================');
  
  const incompatible = results.filter(r => !r.result.compatible);
  
  if (incompatible.length > 0) {
    console.log(`❌ ${incompatible.length} schema(s) with breaking changes:\n`);
    incompatible.forEach(item => {
      console.log(`  ${path.relative(process.cwd(), item.path)}`);
      item.result.breakingChanges.forEach(change => {
        console.log(`    • ${change.description}`);
      });
    });
    console.log('\n⚠️  Breaking changes require a version increment (v1 → v2)');
  } else {
    console.log('✅ All changed schemas are backward compatible');
  }

  return incompatible.length === 0;
}

/**
 * True when git can resolve the ref to a commit.
 * @param {string} ref
 * @returns {boolean}
 */
function gitRefExists(ref) {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', ref], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Pick the comparison ref. An explicit argument wins. Otherwise, in GitHub
 * Actions, use the PR base. Fall back from main to origin/main when CI has
 * a detached HEAD and only the remote-tracking ref exists.
 * @param {string|undefined} explicit
 * @param {{ useGithubBase?: boolean }} [options]
 * @returns {string}
 */
function resolveBaseBranch(explicit, options = {}) {
  let requested = explicit;
  if (!requested && options.useGithubBase && process.env.GITHUB_BASE_REF) {
    requested = `origin/${process.env.GITHUB_BASE_REF}`;
  }
  if (!requested) {
    requested = 'main';
  }

  if (gitRefExists(requested)) {
    return requested;
  }

  if (!requested.startsWith('origin/')) {
    const remoteRef = `origin/${requested}`;
    if (gitRefExists(remoteRef)) {
      return remoteRef;
    }
  }

  return requested;
}

/**
 * First non-flag argument, used as the base branch.
 * @param {string[]} args
 * @returns {string|undefined}
 */
function positionalBase(args) {
  const flags = new Set(['--all', '--changed-only', '--verify-versions', '--help', '-h']);
  return args.find(arg => !flags.has(arg));
}

/**
 * @param {string} version
 * @returns {number|null}
 */
function versionNumber(version) {
  const match = /^v(\d+)$/.exec(version);
  return match ? Number(match[1]) : null;
}

/**
 * @param {string} version
 * @returns {string}
 */
function suggestNextVersion(version) {
  const number = versionNumber(version);
  return number === null ? 'v2' : `v${number + 1}`;
}

/**
 * @param {string} filePath
 * @returns {string}
 */
function toRepoRelative(filePath) {
  return path.relative(repositoryRoot(), filePath).replace(/\\/g, '/');
}

/**
 * Version folders for an event on a git ref. Empty when the event is new.
 * @param {string} domain
 * @param {string} eventName
 * @param {string} ref
 * @returns {string[]}
 */
function listVersionsOnRef(domain, eventName, ref) {
  const rel = `events/${domain}/${eventName}`;
  try {
    const output = execFileSync(
      'git',
      ['ls-tree', '--name-only', `${ref}:${rel}`],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    return output
      .split('\n')
      .map(line => line.trim())
      .filter(name => isValidVersionFolder(name));
  } catch {
    return [];
  }
}

/**
 * Version folders for an event in the working tree.
 * @param {string} domain
 * @param {string} eventName
 * @returns {string[]}
 */
function listLocalVersions(domain, eventName) {
  const dir = path.join(eventsDirectory(), domain, eventName);
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs.readdirSync(dir).filter(name => isValidVersionFolder(name));
}

/**
 * New version folders strictly newer than the published version.
 * @param {{ domain: string, eventName: string, version: string }} parsed
 * @param {string} baseBranch
 * @returns {string[]}
 */
function newerVersionAdded(parsed, baseBranch) {
  const current = versionNumber(parsed.version);
  if (current === null) {
    return [];
  }
  const onBase = new Set(listVersionsOnRef(parsed.domain, parsed.eventName, baseBranch));
  return listLocalVersions(parsed.domain, parsed.eventName).filter(version => {
    const number = versionNumber(version);
    return number !== null && number > current && !onBase.has(version);
  });
}

/**
 * @param {string} filePath
 * @param {string} contents
 */
function writeText(filePath, contents) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
}

/**
 * @returns {string}
 */
function markerFile() {
  return path.join(repositoryRoot(), 'tools', 'breaking-changes-detected');
}

/**
 * @param {string} baseBranch
 * @param {Array<{ schema: string, message: string, changes: Array<{ description: string }> }>} failures
 * @param {Array<{ schema: string, compatible: boolean }>} checked
 */
function writeVersionReport(baseBranch, failures, checked) {
  const lines = [
    '# Version increment check',
    '',
    `Base: \`${baseBranch}\``,
    ''
  ];

  if (checked.length === 0) {
    lines.push('No schema files changed.');
    lines.push('');
  } else {
    lines.push('Checked schemas:');
    lines.push('');
    checked.forEach(item => {
      const status = item.compatible ? 'compatible' : 'breaking';
      lines.push(`- \`${item.schema}\` (${status})`);
    });
    lines.push('');
  }

  if (failures.length === 0) {
    lines.push('✅ No breaking changes without a new version folder.');
  } else {
    lines.push('❌ Breaking change without a new version folder.');
    lines.push('');
    failures.forEach(failure => {
      lines.push(`## \`${failure.schema}\``);
      lines.push('');
      lines.push(failure.message);
      lines.push('');
      failure.changes.forEach(change => {
        lines.push(`- ${change.description}`);
      });
      lines.push('');
    });
  }

  const reportPath = path.join(repositoryRoot(), 'tools', 'compatibility-report.md');
  writeText(reportPath, `${lines.join('\n')}\n`);
}

/**
 * @param {Array<{ schema: string }>} failures
 */
function writeMarker(failures) {
  const body = ['Breaking changes detected without version increment.', '']
    .concat(failures.map(failure => failure.schema))
    .join('\n');
  writeText(markerFile(), `${body}\n`);
}

function removeMarker() {
  if (fs.existsSync(markerFile())) {
    fs.unlinkSync(markerFile());
  }
}

/**
 * Fail when a published schema changes in a breaking way.
 * A new version folder is the place for those changes; editing the published
 * version is still a failure when that folder is also added.
 * Writes tools/compatibility-report.md. Writes tools/breaking-changes-detected
 * when the check fails, and removes it when the check passes.
 * @param {string} baseBranch
 * @returns {boolean}
 */
function verifyVersionIncrements(baseBranch) {
  if (!gitRefExists(baseBranch)) {
    const message = `Base ref not found: ${baseBranch}. `
      + 'Fetch it and pass it explicitly, for example origin/main.';
    console.error(`❌ ${message}`);
    writeVersionReport(baseBranch, [{ schema: '(version increment check)', message, changes: [] }], []);
    return false;
  }

  console.log(`🔍 Verifying version increments against ${baseBranch}...\n`);
  const changedSchemas = getChangedSchemas(baseBranch);

  if (changedSchemas.length === 0) {
    console.log('✅ No schema changes. Version increment check passed.');
    writeVersionReport(baseBranch, [], []);
    removeMarker();
    return true;
  }

  const checked = [];
  const failures = [];

  changedSchemas.forEach(schemaPath => {
    const result = checkCompatibility(schemaPath, baseBranch);
    const relative = toRepoRelative(schemaPath);
    checked.push({ schema: relative, compatible: result.compatible });
    if (result.compatible) {
      return;
    }

    let message = 'Published schema is not backward compatible. '
      + 'Add a new version folder and keep this version backward compatible.';
    try {
      const parsed = parseEventPath(schemaPath);
      const nextVersion = suggestNextVersion(parsed.version);
      const nextFolder = `events/${parsed.domain}/${parsed.eventName}/${nextVersion}/`;
      const added = newerVersionAdded(parsed, baseBranch);
      if (added.length === 0) {
        message = `Breaking change without a new version folder. `
          + `Published version ${parsed.version} is not backward compatible. `
          + `Add ${nextFolder} and keep ${parsed.version} backward compatible.`;
      } else {
        message = `Published version ${parsed.version} is not backward compatible. `
          + `New version ${added.join(', ')} is present, but `
          + `${parsed.version} itself still has breaking changes. `
          + `Revert ${parsed.version} and put those changes only in the new version folder.`;
      }
    } catch (error) {
      message = error.message;
    }

    failures.push({
      schema: relative,
      message,
      changes: result.breakingChanges || []
    });
  });

  writeVersionReport(baseBranch, failures, checked);

  if (failures.length === 0) {
    console.log('\n✅ Version increment check passed.');
    removeMarker();
    return true;
  }

  console.error('\n❌ Breaking change without a new version folder.\n');
  failures.forEach(failure => {
    console.error(`  ${failure.schema}`);
    console.error(`    ${failure.message}`);
    failure.changes.forEach(change => {
      console.error(`    - ${change.description}`);
    });
    console.error('');
  });
  writeMarker(failures);
  return false;
}

/**
 * Print CLI usage.
 */
function printUsage() {
  console.log('Usage:');
  console.log('  node check-compatibility.js <schema-path> [base-branch]');
  console.log('  node check-compatibility.js --all [base-branch]');
  console.log('  node check-compatibility.js --changed-only [base-branch]');
  console.log('  node check-compatibility.js --verify-versions [base-branch]');
  console.log('');
  console.log('Examples:');
  console.log('  node check-compatibility.js events/orders/OrderCreated/v1/schema.json');
  console.log('  node check-compatibility.js events/orders/OrderCreated/v1/schema.json main');
  console.log('  node check-compatibility.js --all origin/main');
  console.log('  node check-compatibility.js --changed-only');
  console.log('  node check-compatibility.js --verify-versions origin/main');
}

/**
 * @param {string[]} args
 * @returns {never}
 */
function main(args) {
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    printUsage();
    process.exit(0);
  }

  if (args.includes('--verify-versions')) {
    const baseBranch = resolveBaseBranch(positionalBase(args), { useGithubBase: true });
    const ok = verifyVersionIncrements(baseBranch);
    process.exit(ok ? 0 : 1);
  }

  if (args.includes('--all')) {
    const baseBranch = resolveBaseBranch(positionalBase(args));
    if (!gitRefExists(baseBranch)) {
      console.error(`❌ Base ref not found: ${baseBranch}`);
      process.exit(1);
    }
    const compatible = checkAllSchemas(baseBranch);
    process.exit(compatible ? 0 : 1);
  }

  if (args.includes('--changed-only')) {
    const baseBranch = resolveBaseBranch(positionalBase(args));
    if (!gitRefExists(baseBranch)) {
      console.error(`❌ Base ref not found: ${baseBranch}`);
      process.exit(1);
    }
    const compatible = checkChangedSchemas(baseBranch);
    process.exit(compatible ? 0 : 1);
  }

  if (args[0].startsWith('--')) {
    console.error(`❌ Unknown option: ${args[0]}`);
    printUsage();
    process.exit(1);
  }

  const schemaPath = path.resolve(process.cwd(), args[0]);
  const baseBranch = resolveBaseBranch(args[1]);

  if (!fs.existsSync(schemaPath)) {
    console.error(`❌ Error: Schema file not found: ${schemaPath}`);
    process.exit(1);
  }

  if (!gitRefExists(baseBranch)) {
    console.error(`❌ Base ref not found: ${baseBranch}`);
    process.exit(1);
  }

  const result = checkCompatibility(schemaPath, baseBranch);
  process.exit(result.compatible ? 0 : 1);
}

if (require.main === module) {
  main(process.argv.slice(2));
}

module.exports = {
  analyzeSchemaChange,
  verifyVersionIncrements,
  resolveBaseBranch
};
