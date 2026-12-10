/**
 * Helper utilities for schema validation
 */

const fs = require('fs');
const path = require('path');

/**
 * Safely load and parse a JSON file
 */
function loadJsonFile(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(content);
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`File not found: ${filePath}`);
    }
    if (err instanceof SyntaxError) {
      throw new Error(`Invalid JSON in ${filePath}: ${err.message}`);
    }
    throw err;
  }
}

/**
 * Check if a file exists
 */
function fileExists(filePath) {
  try {
    return fs.existsSync(filePath);
  } catch {
    return false;
  }
}

/**
 * Check if string is PascalCase
 */
function isPascalCase(str) {
  return /^[A-Z][a-zA-Z0-9]*$/.test(str);
}

/**
 * Check if string is camelCase
 */
function isCamelCase(str) {
  return /^[a-z][a-zA-Z0-9]*$/.test(str);
}

/**
 * Check if string is lowercase (allowing hyphens)
 */
function isLowercase(str) {
  return /^[a-z][a-z0-9-]*$/.test(str);
}

/**
 * Check if verb is in past tense (heuristic)
 */
function isPastTense(verb) {
  // Common past tense endings
  if (/ed$|ted$|ched$|ied$|sed$|ded$/.test(verb.toLowerCase())) {
    return true;
  }
  
  // Whitelist of irregular past tense verbs commonly used in events
  const irregularPastTense = [
    'created', 'updated', 'deleted', 'sent', 'received', 'issued',
    'dispatched', 'cancelled', 'completed', 'approved', 'rejected',
    'paid', 'shipped', 'delivered', 'registered', 'activated',
    'deactivated', 'verified', 'confirmed', 'processed', 'failed',
    'expired', 'archived', 'restored', 'published', 'scheduled'
  ];
  
  return irregularPastTense.includes(verb.toLowerCase());
}

/**
 * Check if folder name is valid version format (v1, v2, v3, etc.)
 */
function isValidVersionFolder(name) {
  return /^v\d+$/.test(name);
}

/**
 * Parse event path to extract domain, event name, and version
 * Expected format: events/{domain}/{EventName}/{version}/schema.json
 */
function parseEventPath(schemaPath) {
  const normalized = path.normalize(schemaPath).replace(/\\/g, '/');
  const parts = normalized.split('/');
  
  // Find 'events' directory index
  const eventsIndex = parts.indexOf('events');
  if (eventsIndex === -1) {
    throw new Error(`Path does not contain 'events' directory: ${schemaPath}`);
  }
  
  // Extract components after 'events'
  const domain = parts[eventsIndex + 1];
  const eventName = parts[eventsIndex + 2];
  const version = parts[eventsIndex + 3];
  
  if (!domain || !eventName || !version) {
    throw new Error(`Invalid path structure. Expected: events/{domain}/{EventName}/{version}/schema.json`);
  }
  
  return { domain, eventName, version };
}

/**
 * events/test/InvalidTestEvent is an intentional negative fixture.
 * Production walks skip it. Pass the schema path directly to exercise it.
 */
function isExcludedFixture(fileOrDir) {
  const normalized = path.normalize(fileOrDir).replace(/\\/g, '/');
  return /(?:^|\/)events\/test\/InvalidTestEvent(?:\/|$)/.test(normalized);
}

/**
 * Repository root. CI runs from the root, where events/ is a direct child.
 * npm scripts run with the working directory set to tools/.
 * @returns {string}
 */
function repositoryRoot() {
  if (fileExists(path.join(process.cwd(), 'events'))) {
    return process.cwd();
  }

  const parentOfTools = path.join(__dirname, '..');
  if (fileExists(path.join(parentOfTools, 'events'))) {
    return parentOfTools;
  }

  return process.cwd();
}

/**
 * Production events directory, whether the process was started at the repo root or in tools/.
 * @returns {string}
 */
function eventsDirectory() {
  return path.join(repositoryRoot(), 'events');
}

/**
 * Recursively find production schema.json files under a directory.
 * Skips the InvalidTestEvent fixture.
 */
function findAllSchemas(rootDir) {
  const schemas = [];
  
  function walk(dir) {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);

        if (isExcludedFixture(fullPath)) {
          continue;
        }
        
        if (entry.isDirectory()) {
          walk(fullPath);
        } else if (entry.isFile() && entry.name === 'schema.json') {
          schemas.push(fullPath);
        }
      }
    } catch (err) {
      // Skip directories we can't read
      console.warn(`Warning: Cannot read directory ${dir}: ${err.message}`);
    }
  }
  
  walk(rootDir);
  return schemas;
}

/**
 * Get all JSON files in a directory
 */
function findJsonFiles(dir) {
  if (!fileExists(dir)) {
    return [];
  }
  
  try {
    return fs.readdirSync(dir)
      .filter(file => file.endsWith('.json'))
      .map(file => path.join(dir, file));
  } catch {
    return [];
  }
}

module.exports = {
  loadJsonFile,
  fileExists,
  isPascalCase,
  isCamelCase,
  isLowercase,
  isPastTense,
  isValidVersionFolder,
  parseEventPath,
  isExcludedFixture,
  repositoryRoot,
  eventsDirectory,
  findAllSchemas,
  findJsonFiles
};
