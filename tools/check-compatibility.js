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
 * 
 * Examples:
 *   node check-compatibility.js events/orders/OrderCreated/v1/schema.json main
 *   node check-compatibility.js --all origin/main
 *   node check-compatibility.js --changed-only
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { diff } = require('json-schema-diff');
const { loadJsonFile, findAllSchemas, parseEventPath, isExcludedFixture, eventsDirectory, repositoryRoot } = require('./validate-schema-helpers');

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
    const relativePath = path.relative(process.cwd(), filePath).replace(/\\/g, '/');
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
      .map(file => path.resolve(process.cwd(), file));
  } catch (error) {
    console.error(`Error getting changed files: ${error.message}`);
    return [];
  }
}

/**
 * Analyze a single schema change for breaking changes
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
    newRequired.forEach(field => {
      if (!oldRequired.has(field)) {
        breakingChanges.push({
          type: 'ADDED_REQUIRED_FIELD',
          field: field,
          description: `Made field required: ${field} (previously optional)`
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
            description: `Added pattern constraint to ${prop}: ${newProp.pattern}`
          });
        }

        if (oldProp.minLength === undefined && newProp.minLength !== undefined) {
          breakingChanges.push({
            type: 'CONSTRAINT_ADDED',
            field: prop,
            description: `Added minLength constraint to ${prop}: ${newProp.minLength}`
          });
        }

        if (oldProp.minimum === undefined && newProp.minimum !== undefined) {
          breakingChanges.push({
            type: 'CONSTRAINT_ADDED',
            field: prop,
            description: `Added minimum constraint to ${prop}: ${newProp.minimum}`
          });
        }

        if (oldProp.maxLength !== undefined && newProp.maxLength === undefined) {
          breakingChanges.push({
            type: 'CONSTRAINT_REMOVED',
            field: prop,
            description: `Removed maxLength constraint from ${prop}`
          });
        }

        if (oldProp.maximum !== undefined && newProp.maximum === undefined) {
          breakingChanges.push({
            type: 'CONSTRAINT_REMOVED',
            field: prop,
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
            description: `Relaxed minLength on ${prop}: ${oldProp.minLength} → ${newProp.minLength}`
          });
        }

        if (oldProp.maxLength !== undefined && 
            newProp.maxLength !== undefined && 
            newProp.maxLength > oldProp.maxLength) {
          nonBreakingChanges.push({
            type: 'CONSTRAINT_RELAXED',
            field: prop,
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

// Main CLI logic
const args = process.argv.slice(2);

if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  console.log('Usage:');
  console.log('  node check-compatibility.js <schema-path> [base-branch]');
  console.log('  node check-compatibility.js --all [base-branch]');
  console.log('  node check-compatibility.js --changed-only [base-branch]');
  console.log('');
  console.log('Examples:');
  console.log('  node check-compatibility.js events/orders/OrderCreated/v1/schema.json');
  console.log('  node check-compatibility.js events/orders/OrderCreated/v1/schema.json main');
  console.log('  node check-compatibility.js --all origin/main');
  console.log('  node check-compatibility.js --changed-only');
  process.exit(0);
}

if (args.includes('--all')) {
  const baseBranch = args[1] || 'main';
  const compatible = checkAllSchemas(baseBranch);
  process.exit(compatible ? 0 : 1);
}

if (args.includes('--changed-only')) {
  const baseBranch = args[1] || 'main';
  const compatible = checkChangedSchemas(baseBranch);
  process.exit(compatible ? 0 : 1);
}

// Single schema check
if (args.length >= 1) {
  const schemaPath = path.resolve(process.cwd(), args[0]);
  const baseBranch = args[1] || 'main';
  
  if (!fs.existsSync(schemaPath)) {
    console.error(`❌ Error: Schema file not found: ${schemaPath}`);
    process.exit(1);
  }
  
  const result = checkCompatibility(schemaPath, baseBranch);
  process.exit(result.compatible ? 0 : 1);
}

console.log('Usage:');
console.log('  node check-compatibility.js <schema-path> [base-branch]');
console.log('  node check-compatibility.js --all [base-branch]');
console.log('  node check-compatibility.js --changed-only [base-branch]');
process.exit(1);
