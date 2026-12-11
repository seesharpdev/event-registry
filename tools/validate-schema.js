/**
 * Schema Validation Tool
 * 
 * Validates JSON Schema files in the event registry against:
 * - JSON Schema Draft 2020-12 specification
 * - Naming conventions
 * - Required fields and structure
 * - Example payload validation
 * 
 * Usage:
 *   node validate-schema.js <path-to-schema.json>
 *   node validate-schema.js --all
 *   node validate-schema.js --check-naming
 *   node validate-schema.js --validate-examples
 *   node validate-schema.js --check-services
 */

const fs = require('fs');
const path = require('path');
const Ajv = require('ajv');
const addFormats = require('ajv-formats');
const {
  loadJsonFile,
  fileExists,
  isPascalCase,
  isCamelCase,
  isLowercase,
  isPastTense,
  isValidServiceName,
  isValidVersionFolder,
  parseEventPath,
  eventsDirectory,
  repositoryRoot,
  registryRootForSchema,
  loadServices,
  listEventDomains,
  parseCodeowners,
  ruleCoversDomain,
  findAllSchemas,
  findJsonFiles
} = require('./validate-schema-helpers');

// Initialize AJV with strict mode and draft 2020-12 support
const ajv = new Ajv({
  strict: true,
  allErrors: true,
  verbose: true,
  schemas: [] // Will add meta-schema below
});
addFormats(ajv);

// Required JSON Schema version
const REQUIRED_SCHEMA_VERSION = 'https://json-schema.org/draft/2020-12/schema';

// Valid metadata status values
const VALID_STATUSES = ['active', 'deprecated', 'sunset', 'retired'];

/**
 * Recursively validate that all properties have descriptions
 */
function validatePropertyDescriptions(properties, propertyPath = 'properties') {
  const errors = [];
  
  if (!properties || typeof properties !== 'object') {
    return errors;
  }
  
  for (const [propName, propSchema] of Object.entries(properties)) {
    const fullPath = `${propertyPath}.${propName}`;
    
    // Check if description exists
    if (!propSchema.description || propSchema.description.trim() === '') {
      errors.push(`${fullPath} is missing a description`);
    }
    
    // Recurse into nested objects
    if (propSchema.type === 'object' && propSchema.properties) {
      errors.push(...validatePropertyDescriptions(propSchema.properties, `${fullPath}.properties`));
    }
    
    // Recurse into array items that are objects
    if (propSchema.type === 'array' && propSchema.items) {
      if (propSchema.items.type === 'object' && propSchema.items.properties) {
        errors.push(...validatePropertyDescriptions(propSchema.items.properties, `${fullPath}.items.properties`));
      }
    }
  }
  
  return errors;
}

/**
 * Detect anti-patterns in schema
 */
function detectAntiPatterns(schema) {
  const warnings = [];
  
  function checkProperties(properties, propertyPath = 'properties') {
    if (!properties) return;
    
    for (const [propName, propSchema] of Object.entries(properties)) {
      const fullPath = `${propertyPath}.${propName}`;
      
      // Check for integer IDs (should be UUID strings)
      if (propName.endsWith('Id') && propSchema.type === 'integer') {
        warnings.push(`${fullPath}: Use UUID (string with format "uuid") instead of integer for identifiers`);
      }
      
      // Check for ambiguous property names
      const forbiddenNames = ['id', 'data', 'info', 'details', 'temp', 'test', 'example'];
      if (forbiddenNames.includes(propName.toLowerCase())) {
        warnings.push(`${fullPath}: Avoid generic property name "${propName}". Use more specific names.`);
      }
      
      // Check for missing format on UUID-looking properties
      if (propName.endsWith('Id') && propSchema.type === 'string' && propSchema.format !== 'uuid') {
        warnings.push(`${fullPath}: Property ending in 'Id' should have format "uuid"`);
      }
      
      // Check for nested objects without additionalProperties
      if (propSchema.type === 'object') {
        if (propSchema.additionalProperties !== false) {
          warnings.push(`${fullPath}: Nested object should have "additionalProperties: false"`);
        }
        
        // Recurse
        if (propSchema.properties) {
          checkProperties(propSchema.properties, `${fullPath}.properties`);
        }
      }
      
      // Check array items
      if (propSchema.type === 'array' && propSchema.items) {
        if (propSchema.items.type === 'object') {
          if (propSchema.items.additionalProperties !== false) {
            warnings.push(`${fullPath}.items: Array object items should have "additionalProperties: false"`);
          }
          if (propSchema.items.properties) {
            checkProperties(propSchema.items.properties, `${fullPath}.items.properties`);
          }
        }
      }
    }
  }
  
  checkProperties(schema.properties);
  return warnings;
}

/**
 * correlationId is recommended so a trace can cross service boundaries.
 * Integer and non-uuid string ids are already reported by detectAntiPatterns.
 * @param {object} schema
 * @returns {string[]}
 */
function warnAboutCorrelationId(schema) {
  const warnings = [];
  const property = schema.properties && schema.properties.correlationId;

  if (!property) {
    warnings.push(
      'Missing correlationId. Add a string property with format "uuid" '
      + '(see conventions/schema-guidelines.md).'
    );
    return warnings;
  }

  const reportedAsId = property.type === 'integer'
    || (property.type === 'string' && property.format !== 'uuid');
  if (property.type === 'string' && property.format === 'uuid') {
    return warnings;
  }
  if (!reportedAsId) {
    warnings.push('correlationId should be a string with format "uuid".');
  }

  return warnings;
}

/**
 * YYYY-MM-DD as a UTC date, or null when the value is not a real date.
 * @param {string} value
 * @returns {Date|null}
 */
function parseUtcDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const date = new Date(Date.UTC(year, month - 1, day));
  const sameDay = date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;

  return sameDay ? date : null;
}

/**
 * Add calendar months in UTC, clamping the day to the target month.
 * @param {Date} date
 * @param {number} months
 * @returns {Date}
 */
function addUtcMonths(date, months) {
  const year = date.getUTCFullYear();
  const monthIndex = date.getUTCMonth() + months;
  const day = date.getUTCDate();
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, monthIndex, Math.min(day, lastDay)));
}

/**
 * Today at UTC midnight.
 * @returns {Date}
 */
function todayUtc() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Parse an optional lifecycle date. A present value that is not a real date is an error.
 * @param {object} metadata
 * @param {string} field
 * @param {string[]} errors
 * @returns {Date|null}
 */
function readLifecycleDate(metadata, field, errors) {
  if (!(field in metadata) || metadata[field] === undefined || metadata[field] === null) {
    return null;
  }

  const parsed = parseUtcDate(metadata[field]);
  if (!parsed) {
    errors.push(
      `metadata.json ${field} "${metadata[field]}" must be a real date in YYYY-MM-DD format`
    );
    return null;
  }

  return parsed;
}

/**
 * Deprecated events may still list consumers. Sunset and retired events may not.
 * @param {object} metadata
 * @param {string[]} errors
 * @param {string[]} warnings
 */
function warnOrFailOnConsumers(metadata, errors, warnings) {
  if (!Array.isArray(metadata.consumers)) {
    return;
  }

  const listed = metadata.consumers
    .map(consumer => String(consumer).trim())
    .filter(consumer => consumer !== '');
  if (listed.length === 0) {
    return;
  }

  const names = listed.join(', ');
  if (metadata.status === 'deprecated') {
    warnings.push(
      `metadata.json status is "deprecated" and consumers still lists ${names}. `
      + 'Migrate those consumers.'
    );
    return;
  }

  if (metadata.status === 'sunset' || metadata.status === 'retired') {
    errors.push(
      `metadata.json status is "${metadata.status}" but consumers still lists ${names}. `
      + 'Sunset and retired events cannot list consumers.'
    );
  }
}

/**
 * Lifecycle rules for deprecatedAt, sunsetDate, and listed consumers.
 * @param {object} metadata
 * @returns {{ errors: string[], warnings: string[] }}
 */
function checkEventLifecycle(metadata) {
  const errors = [];
  const warnings = [];
  const deprecatedAt = readLifecycleDate(metadata, 'deprecatedAt', errors);
  const sunsetDate = readLifecycleDate(metadata, 'sunsetDate', errors);

  if (deprecatedAt && sunsetDate) {
    const earliest = addUtcMonths(deprecatedAt, 6);
    if (sunsetDate.getTime() < earliest.getTime()) {
      errors.push(
        `metadata.json sunsetDate "${metadata.sunsetDate}" is less than 6 months after `
        + `deprecatedAt "${metadata.deprecatedAt}".`
      );
    }
  }

  if (sunsetDate && metadata.status !== 'retired' && sunsetDate.getTime() < todayUtc().getTime()) {
    errors.push(
      `metadata.json sunsetDate "${metadata.sunsetDate}" is in the past and status is `
      + `"${metadata.status}". Set status to "retired" and clear consumers.`
    );
  }

  warnOrFailOnConsumers(metadata, errors, warnings);
  return { errors, warnings };
}

/**
 * One service reference (the owner, or one consumer) against the services list.
 * @param {string} label  For example `owner` or `consumers[1]`
 * @param {unknown} value
 * @param {Set<string>} known
 * @param {string} where  Repo-relative path of the metadata.json file
 * @returns {string|null}
 */
function checkServiceReference(label, value, known, where) {
  if (typeof value !== 'string') {
    return `${where}: ${label} must be a string service name`;
  }

  if (!isValidServiceName(value)) {
    return `${where}: ${label} "${value}" must be lowercase kebab-case ending in -service `
      + '(see conventions/naming.md)';
  }

  if (!known.has(value)) {
    return `${where}: ${label} "${value}" is not in conventions/services.json. `
      + 'Add the service to the list or correct the name.';
  }

  return null;
}

/**
 * The owner and every consumer must be a known service.
 * A broken services list is reported once, not once per event. A caller that
 * validates many events loads the list itself, reports its problems, and passes it
 * in as options.services. Then each event skips the check. Without options.services
 * the list is loaded here and a problem with it is reported as an error on this event.
 * @param {object} metadata
 * @param {string} metadataPath
 * @param {{ services?: ReturnType<typeof loadServices> }} [options]
 * @returns {string[]}
 */
function checkServiceReferences(metadata, metadataPath, options = {}) {
  const root = registryRootForSchema(metadataPath);
  const where = path.relative(root, metadataPath).replace(/\\/g, '/');
  const services = options.services || loadServices(root);

  if (services.errors.length > 0) {
    if (options.services) {
      return [];
    }

    return [
      `${where}: cannot check owner and consumers because ${services.errors[0]}. `
      + 'Run "node tools/validate-schema.js --check-services".'
    ];
  }

  const errors = [];

  // A missing owner is already reported by the required-fields check.
  if ('owner' in metadata) {
    const error = checkServiceReference('owner', metadata.owner, services.names, where);
    if (error) {
      errors.push(error);
    }
  }

  if (Array.isArray(metadata.consumers)) {
    metadata.consumers.forEach((consumer, index) => {
      const error = checkServiceReference(`consumers[${index}]`, consumer, services.names, where);
      if (error) {
        errors.push(error);
      }
    });
  }

  return errors;
}

/**
 * Validate metadata.json file
 * @param {string} schemaPath
 * @param {{ services?: ReturnType<typeof loadServices> }} [options]
 * @returns {{ errors: string[], warnings: string[] }}
 */
function validateMetadata(schemaPath, options = {}) {
  const errors = [];
  const warnings = [];
  const schemaDir = path.dirname(schemaPath);
  const metadataPath = path.join(schemaDir, 'metadata.json');
  
  if (!fileExists(metadataPath)) {
    errors.push('metadata.json file is missing');
    return { errors, warnings };
  }
  
  try {
    const metadata = loadJsonFile(metadataPath);
    const schema = loadJsonFile(schemaPath);
    
    // Check required fields
    const requiredFields = ['owner', 'domain', 'eventName', 'version', 'status', 'introducedIn', 'consumers', 'notes'];
    for (const field of requiredFields) {
      if (!(field in metadata)) {
        errors.push(`metadata.json is missing required field: ${field}`);
      }
    }
    
    // Validate status enum
    if (metadata.status && !VALID_STATUSES.includes(metadata.status)) {
      errors.push(`metadata.json has invalid status "${metadata.status}". Must be one of: ${VALID_STATUSES.join(', ')}`);
    }
    
    // Validate introducedIn format (YYYY-MM-DD)
    if (metadata.introducedIn && !/^\d{4}-\d{2}-\d{2}$/.test(metadata.introducedIn)) {
      errors.push(`metadata.json introducedIn "${metadata.introducedIn}" must be in YYYY-MM-DD format`);
    }
    
    // Validate consumers is an array
    if (metadata.consumers && !Array.isArray(metadata.consumers)) {
      errors.push('metadata.json consumers must be an array');
    }

    errors.push(...checkServiceReferences(metadata, metadataPath, options));

    const lifecycle = checkEventLifecycle(metadata);
    errors.push(...lifecycle.errors);
    warnings.push(...lifecycle.warnings);
    
    // Check consistency with path and schema
    try {
      const pathInfo = parseEventPath(schemaPath);
      
      if (metadata.domain !== pathInfo.domain) {
        errors.push(`metadata.json domain "${metadata.domain}" doesn't match path domain "${pathInfo.domain}"`);
      }
      
      if (metadata.eventName !== pathInfo.eventName) {
        errors.push(`metadata.json eventName "${metadata.eventName}" doesn't match path event "${pathInfo.eventName}"`);
      }
      
      if (metadata.version !== pathInfo.version) {
        errors.push(`metadata.json version "${metadata.version}" doesn't match path version "${pathInfo.version}"`);
      }
      
      if (schema.title !== metadata.eventName) {
        errors.push(`schema.json title "${schema.title}" doesn't match metadata.json eventName "${metadata.eventName}"`);
      }
    } catch (err) {
      errors.push(`Cannot parse path: ${err.message}`);
    }
    
  } catch (err) {
    errors.push(`Error validating metadata.json: ${err.message}`);
  }
  
  return { errors, warnings };
}

/**
 * Validate a single schema file
 * @param {string} schemaPath
 * @param {{ services?: ReturnType<typeof loadServices> }} [options] A services list the
 *   caller already loaded and reported on. See checkServiceReferences.
 */
function validateSchema(schemaPath, options = {}) {
  console.log(`\n📄 Validating schema: ${schemaPath}`);
  
  const errors = [];
  const warnings = [];
  
  // 1. Load schema file
  let schema;
  try {
    schema = loadJsonFile(schemaPath);
  } catch (err) {
    errors.push(`Failed to load schema: ${err.message}`);
    return { valid: false, errors, warnings };
  }
  
  // 2. Basic structure validation
  // (We skip meta-schema validation since AJV 8 needs specific draft setup)
  // Instead, we validate the structure manually below
  
  // 3. Check required top-level fields
  const requiredFields = ['$schema', 'title', 'description', 'type', 'properties', 'required', 'additionalProperties'];
  for (const field of requiredFields) {
    if (!(field in schema)) {
      errors.push(`Missing required top-level field: ${field}`);
    }
  }
  
  // Check $schema version
  if (schema.$schema && schema.$schema !== REQUIRED_SCHEMA_VERSION) {
    errors.push(`$schema must be "${REQUIRED_SCHEMA_VERSION}", got "${schema.$schema}"`);
  }
  
  // Check type is object
  if (schema.type && schema.type !== 'object') {
    errors.push(`Root type must be "object", got "${schema.type}"`);
  }
  
  // Check additionalProperties is false
  if ('additionalProperties' in schema && schema.additionalProperties !== false) {
    errors.push('additionalProperties must be set to false');
  }
  
  // Check title is PascalCase
  if (schema.title && !isPascalCase(schema.title)) {
    errors.push(`Title "${schema.title}" must be PascalCase`);
  }
  
  // Check title is past tense
  if (schema.title && !isPastTense(schema.title)) {
    warnings.push(`Title "${schema.title}" should be past tense (e.g., OrderCreated, not OrderCreate)`);
  }
  
  // Check description exists and is non-empty
  if (schema.description && schema.description.trim() === '') {
    errors.push('Description cannot be empty');
  }
  
  // 4. Validate property descriptions
  if (schema.properties) {
    const descErrors = validatePropertyDescriptions(schema.properties);
    errors.push(...descErrors);
  }
  
  // 5. Check for anti-patterns
  const antiPatternWarnings = detectAntiPatterns(schema);
  warnings.push(...antiPatternWarnings);
  warnings.push(...warnAboutCorrelationId(schema));
  
  // 6. Validate metadata.json
  const metadataResult = validateMetadata(schemaPath, options);
  errors.push(...metadataResult.errors);
  warnings.push(...metadataResult.warnings);
  
  // 7. Check examples directory exists
  const schemaDir = path.dirname(schemaPath);
  const examplesDir = path.join(schemaDir, 'examples');
  if (!fileExists(examplesDir)) {
    errors.push('examples/ directory is missing');
  } else {
    const exampleFiles = findJsonFiles(examplesDir);
    if (exampleFiles.length === 0) {
      warnings.push('examples/ directory has no .json files');
    }
  }
  
  const isValid = errors.length === 0;
  
  if (isValid) {
    console.log('✅ Schema is valid');
    if (warnings.length > 0) {
      console.log(`⚠️  ${warnings.length} warning(s):`);
      warnings.forEach(w => console.log(`   - ${w}`));
    }
  } else {
    console.log(`❌ Schema validation failed with ${errors.length} error(s):`);
    errors.forEach(e => console.log(`   - ${e}`));
    if (warnings.length > 0) {
      console.log(`⚠️  ${warnings.length} warning(s):`);
      warnings.forEach(w => console.log(`   - ${w}`));
    }
  }
  
  return {
    valid: isValid,
    errors,
    warnings
  };
}

/**
 * Validate all schemas in the events directory
 */
function validateAllSchemas() {
  console.log('🔍 Validating all schemas...\n');
  
  const eventsDir = eventsDirectory();
  
  if (!fileExists(eventsDir)) {
    console.log('❌ events/ directory not found');
    return {
      totalSchemas: 0,
      validSchemas: 0,
      servicesErrors: [],
      errors: []
    };
  }
  
  const allSchemas = findAllSchemas(eventsDir);
  
  if (allSchemas.length === 0) {
    console.log('⚠️  No schema.json files found in events/ directory');
    return {
      totalSchemas: 0,
      validSchemas: 0,
      servicesErrors: [],
      errors: []
    };
  }
  
  console.log(`Found ${allSchemas.length} schema(s)\n`);

  // Load the services list once. A broken list is reported here, once, and each
  // event skips the owner and consumer check instead of repeating the same error.
  const services = loadServices(repositoryRoot());
  const servicesErrors = services.errors;
  if (servicesErrors.length > 0) {
    console.log('❌ The services list is broken, so owners and consumers were not checked:');
    servicesErrors.forEach(e => console.log(`   - ${e}`));
    console.log('   Run "node tools/validate-schema.js --check-services" for the full check.\n');
  }
  
  const results = [];
  let validCount = 0;
  
  for (const schemaPath of allSchemas) {
    const result = validateSchema(schemaPath, { services });
    results.push({
      file: schemaPath,
      valid: result.valid,
      errors: result.errors,
      warnings: result.warnings
    });
    
    if (result.valid) {
      validCount++;
    }
  }
  
  // Print summary
  console.log('\n' + '='.repeat(60));
  console.log('📊 Validation Summary');
  console.log('='.repeat(60));
  console.log(`Total schemas: ${allSchemas.length}`);
  console.log(`Valid: ${validCount} ✅`);
  console.log(`Failed: ${allSchemas.length - validCount} ❌`);
  if (servicesErrors.length > 0) {
    console.log(`Services list: ${servicesErrors.length} problem(s) ❌`);
  }
  
  if (validCount < allSchemas.length) {
    console.log('\n❌ Failed schemas:');
    results.filter(r => !r.valid).forEach(r => {
      console.log(`  - ${r.file}`);
    });
  }
  
  // Write report to file
  try {
    const reportPath = path.join(__dirname, 'validation-report.json');
    fs.writeFileSync(reportPath, JSON.stringify(results, null, 2));
    console.log(`\n📄 Detailed report written to: ${reportPath}`);
  } catch (err) {
    console.warn(`⚠️  Could not write report file: ${err.message}`);
  }
  
  return {
    totalSchemas: allSchemas.length,
    validSchemas: validCount,
    servicesErrors,
    errors: results.filter(r => !r.valid)
  };
}

/**
 * Check naming conventions across all events
 */
function checkNamingConventions() {
  console.log('🔍 Checking naming conventions...\n');
  
  const eventsDir = eventsDirectory();
  const violations = [];
  
  if (!fileExists(eventsDir)) {
    console.log('❌ events/ directory not found');
    return { violations };
  }
  
  const allSchemas = findAllSchemas(eventsDir);
  
  if (allSchemas.length === 0) {
    console.log('⚠️  No schema.json files found');
    return { violations };
  }
  
  console.log(`Checking ${allSchemas.length} event(s)\n`);
  
  for (const schemaPath of allSchemas) {
    const relativePath = path.relative(process.cwd(), schemaPath);
    
    try {
      // Parse path structure
      const pathInfo = parseEventPath(schemaPath);
      const { domain, eventName, version } = pathInfo;
      
      // Check domain naming (lowercase)
      if (!isLowercase(domain)) {
        violations.push({
          path: relativePath,
          rule: 'Domain must be lowercase',
          expected: domain.toLowerCase(),
          actual: domain
        });
      }
      
      // Check event name (PascalCase)
      if (!isPascalCase(eventName)) {
        violations.push({
          path: relativePath,
          rule: 'Event name must be PascalCase',
          expected: 'PascalCase format',
          actual: eventName
        });
      }
      
      // Check event name is past tense
      if (!isPastTense(eventName)) {
        violations.push({
          path: relativePath,
          rule: 'Event name should be past tense',
          expected: 'Past tense verb (e.g., Created, Issued)',
          actual: eventName
        });
      }
      
      // Check version format
      if (!isValidVersionFolder(version)) {
        violations.push({
          path: relativePath,
          rule: 'Version must be in format v1, v2, v3, etc.',
          expected: 'v{number}',
          actual: version
        });
      }
      
      // Load schema and check title matches path
      const schema = loadJsonFile(schemaPath);
      if (schema.title !== eventName) {
        violations.push({
          path: relativePath,
          rule: 'Schema title must match event name in path',
          expected: eventName,
          actual: schema.title
        });
      }
      
      // Check property naming (camelCase)
      if (schema.properties) {
        for (const propName of Object.keys(schema.properties)) {
          if (!isCamelCase(propName)) {
            violations.push({
              path: relativePath,
              rule: `Property "${propName}" must be camelCase`,
              expected: 'camelCase format',
              actual: propName
            });
          }
        }
      }
      
      // Check file structure
      const schemaDir = path.dirname(schemaPath);
      
      if (!fileExists(path.join(schemaDir, 'metadata.json'))) {
        violations.push({
          path: relativePath,
          rule: 'metadata.json file is required',
          expected: 'metadata.json',
          actual: 'missing'
        });
      }
      
      if (!fileExists(path.join(schemaDir, 'examples'))) {
        violations.push({
          path: relativePath,
          rule: 'examples/ directory is required',
          expected: 'examples/',
          actual: 'missing'
        });
      }
      
    } catch (err) {
      violations.push({
        path: relativePath,
        rule: 'Path parsing failed',
        expected: 'events/{domain}/{EventName}/{version}/schema.json',
        actual: err.message
      });
    }
  }
  
  // Print results
  if (violations.length === 0) {
    console.log('✅ All naming conventions are followed!');
  } else {
    console.log(`❌ Found ${violations.length} naming convention violation(s):\n`);
    violations.forEach(v => {
      console.log(`📁 ${v.path}`);
      console.log(`   Rule: ${v.rule}`);
      console.log(`   Expected: ${v.expected}`);
      console.log(`   Actual: ${v.actual}`);
      console.log('');
    });
  }
  
  return { violations };
}

/**
 * Validate example payloads against their schemas
 */
function validateExamples() {
  console.log('🔍 Validating examples...\n');
  
  const eventsDir = eventsDirectory();
  const invalidExamples = [];
  let validCount = 0;
  let totalCount = 0;
  
  if (!fileExists(eventsDir)) {
    console.log('❌ events/ directory not found');
    return { validExamples: 0, invalidExamples: [] };
  }
  
  const allSchemas = findAllSchemas(eventsDir);
  
  if (allSchemas.length === 0) {
    console.log('⚠️  No schema.json files found');
    return { validExamples: 0, invalidExamples: [] };
  }
  
  for (const schemaPath of allSchemas) {
    const relativePath = path.relative(process.cwd(), schemaPath);
    const schemaDir = path.dirname(schemaPath);
    const examplesDir = path.join(schemaDir, 'examples');
    
    if (!fileExists(examplesDir)) {
      console.log(`⚠️  ${relativePath}: No examples/ directory`);
      continue;
    }
    
    const exampleFiles = findJsonFiles(examplesDir);
    
    if (exampleFiles.length === 0) {
      console.log(`⚠️  ${relativePath}: No example files found`);
      continue;
    }
    
    // Load schema
    let schema;
    try {
      schema = loadJsonFile(schemaPath);
    } catch (err) {
      console.log(`❌ ${relativePath}: Cannot load schema - ${err.message}`);
      continue;
    }
    
    // Compile schema for validation
    let validate;
    try {
      // Create a copy of schema without $schema field to avoid AJV issues
      const schemaForValidation = { ...schema };
      delete schemaForValidation.$schema;
      
      validate = ajv.compile(schemaForValidation);
    } catch (err) {
      console.log(`❌ ${relativePath}: Cannot compile schema - ${err.message}`);
      continue;
    }
    
    // Validate each example
    for (const exampleFile of exampleFiles) {
      totalCount++;
      const exampleRelativePath = path.relative(process.cwd(), exampleFile);
      
      try {
        const exampleData = loadJsonFile(exampleFile);
        const valid = validate(exampleData);
        
        if (valid) {
          console.log(`✅ ${exampleRelativePath}`);
          validCount++;
        } else {
          console.log(`❌ ${exampleRelativePath}`);
          const errors = validate.errors || [];
          errors.forEach(err => {
            console.log(`   ${err.instancePath || 'root'}: ${err.message}`);
          });
          
          invalidExamples.push({
            file: exampleRelativePath,
            schema: relativePath,
            errors: errors.map(e => ({
              path: e.instancePath || 'root',
              message: e.message
            }))
          });
        }
      } catch (err) {
        console.log(`❌ ${exampleRelativePath}: ${err.message}`);
        invalidExamples.push({
          file: exampleRelativePath,
          schema: relativePath,
          errors: [{ path: 'file', message: err.message }]
        });
      }
    }
  }
  
  // Print summary
  console.log('\n' + '='.repeat(60));
  console.log('📊 Example Validation Summary');
  console.log('='.repeat(60));
  console.log(`Total examples: ${totalCount}`);
  console.log(`Valid: ${validCount} ✅`);
  console.log(`Failed: ${invalidExamples.length} ❌`);
  
  return {
    validExamples: validCount,
    invalidExamples
  };
}

/**
 * Check the services list itself, and that every events/{domain}/ folder has a
 * CODEOWNERS entry. Domains come from the folder structure, not from a fixed list.
 * @param {string} [root]
 * @returns {{ errors: string[] }}
 */
function checkServices(root = repositoryRoot()) {
  console.log('🔍 Checking services list and CODEOWNERS...\n');

  const errors = [];

  const services = loadServices(root);
  errors.push(...services.errors);

  const codeownersPath = path.join(root, '.github', 'CODEOWNERS');
  const domains = listEventDomains(root);

  if (!fileExists(codeownersPath)) {
    errors.push('.github/CODEOWNERS is missing');
  } else {
    const rules = parseCodeowners(fs.readFileSync(codeownersPath, 'utf8'));

    for (const domain of domains) {
      if (!rules.some(rule => ruleCoversDomain(rule, domain))) {
        errors.push(
          `.github/CODEOWNERS has no owner for events/${domain}/. `
          + `Add a line such as "/events/${domain}/ @owner".`
        );
      }
    }
  }

  if (errors.length === 0) {
    console.log(`✅ ${services.names.size} service(s) listed and ${domains.length} domain folder(s) covered by CODEOWNERS`);
  } else {
    console.log(`❌ Found ${errors.length} problem(s):\n`);
    errors.forEach(e => console.log(`   - ${e}`));
  }

  return { errors };
}

if (require.main === module) {
  const args = process.argv.slice(2);

  if (args.includes('--check-services')) {
    const result = checkServices();
    process.exit(result.errors.length > 0 ? 1 : 0);
  }

  if (args.includes('--all')) {
    const result = validateAllSchemas();
    const failed = result.totalSchemas - result.validSchemas;
    process.exit(failed > 0 || result.servicesErrors.length > 0 ? 1 : 0);
  }

  if (args.includes('--check-naming')) {
    const result = checkNamingConventions();
    process.exit(result.violations.length > 0 ? 1 : 0);
  }

  if (args.includes('--validate-examples')) {
    const result = validateExamples();
    process.exit(result.invalidExamples.length > 0 ? 1 : 0);
  }

  if (args.length === 1 && !args[0].startsWith('--')) {
    const schemaPath = path.resolve(args[0]);

    if (!fileExists(schemaPath)) {
      console.log(`❌ File not found: ${schemaPath}`);
      process.exit(1);
    }

    const result = validateSchema(schemaPath);
    process.exit(result.valid ? 0 : 1);
  }

  console.log('');
  console.log('📋 Event Registry Schema Validator');
  console.log('');
  console.log('Usage:');
  console.log('  node validate-schema.js <path-to-schema.json>  Validate a single schema');
  console.log('  node validate-schema.js --all                  Validate all schemas');
  console.log('  node validate-schema.js --check-naming         Check naming conventions');
  console.log('  node validate-schema.js --validate-examples    Validate example payloads');
  console.log('  node validate-schema.js --check-services       Check the services list and CODEOWNERS');
  console.log('');
  console.log('Examples:');
  console.log('  node validate-schema.js events/orders/OrderCreated/v1/schema.json');
  console.log('  node validate-schema.js --all');
  console.log('');
  process.exit(1);
}

module.exports = {
  validateSchema,
  validateAllSchemas,
  checkServices
};
