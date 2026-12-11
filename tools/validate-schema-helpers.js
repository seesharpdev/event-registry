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
 * Service names are lowercase kebab-case and end in -service
 * (see conventions/naming.md, "Service Names").
 */
const SERVICE_NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*-service$/;

/**
 * Check if a value is a valid service name
 * @param {unknown} name
 * @returns {boolean}
 */
function isValidServiceName(name) {
  return typeof name === 'string' && SERVICE_NAME_PATTERN.test(name);
}

/**
 * CloudEvents `type` for one event version: {domain}.{EventName}.{version}.
 * The same string is the routing key (see conventions/naming.md and conventions/envelope.md).
 */
const EVENT_TYPE_PATTERN = /^[a-z][a-z0-9-]*\.[A-Z][A-Za-z0-9]*\.v[0-9]+$/;

/**
 * @param {{ domain: string, eventName: string, version: string }} event
 * @returns {string} For example orders.OrderCreated.v1
 */
function eventTypeFor({ domain, eventName, version }) {
  return `${domain}.${eventName}.${version}`;
}

/**
 * CloudEvents `source` for the producing service: /services/{owner}.
 * @param {string} owner A service name from conventions/services.json
 * @returns {string}
 */
function eventSourceFor(owner) {
  return `/services/${owner}`;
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
 * Registry root for a schema path of the form
 * {root}/events/{domain}/{EventName}/{version}/schema.json.
 * Counting up from the file keeps the lookup independent of the working directory.
 * @param {string} schemaPath
 * @returns {string}
 */
function registryRootForSchema(schemaPath) {
  const versionDir = path.dirname(path.resolve(schemaPath));
  return path.resolve(versionDir, '..', '..', '..', '..');
}

/**
 * @param {string} root
 * @returns {string}
 */
function servicesFilePath(root) {
  return path.join(root, 'conventions', 'services.json');
}

/**
 * Load conventions/services.json.
 * Problems with the file itself are returned in errors. They are never thrown.
 * @param {string} root
 * @returns {{ filePath: string, names: Set<string>, errors: string[] }}
 */
function loadServices(root) {
  const filePath = servicesFilePath(root);
  const names = new Set();
  const errors = [];

  if (!fileExists(filePath)) {
    errors.push('conventions/services.json is missing');
    return { filePath, names, errors };
  }

  let data;
  try {
    data = loadJsonFile(filePath);
  } catch (err) {
    errors.push(`conventions/services.json cannot be read: ${err.message}`);
    return { filePath, names, errors };
  }

  if (!data || !Array.isArray(data.services)) {
    errors.push('conventions/services.json must contain a "services" array');
    return { filePath, names, errors };
  }

  data.services.forEach((entry, index) => {
    const name = entry && typeof entry === 'object' ? entry.name : undefined;

    if (typeof name !== 'string' || name === '') {
      errors.push(`conventions/services.json services[${index}] must have a "name" string`);
      return;
    }

    if (!isValidServiceName(name)) {
      errors.push(
        `conventions/services.json service "${name}" must be lowercase kebab-case ending in -service`
      );
    }

    if (names.has(name)) {
      errors.push(`conventions/services.json lists "${name}" more than once`);
    }

    names.add(name);
  });

  return { filePath, names, errors };
}

/**
 * Domain folders directly under events/, derived from the folder structure.
 * @param {string} root
 * @returns {string[]}
 */
function listEventDomains(root) {
  const eventsDir = path.join(root, 'events');
  if (!fileExists(eventsDir)) {
    return [];
  }

  return fs.readdirSync(eventsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
}

/**
 * Parse CODEOWNERS text into rules. Blank lines and comments are skipped.
 * @param {string} text
 * @returns {{ pattern: string, owners: string[] }[]}
 */
function parseCodeowners(text) {
  const rules = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/(^|\s)#.*$/, '').trim();
    if (line === '') {
      continue;
    }

    const [pattern, ...owners] = line.split(/\s+/);
    rules.push({ pattern, owners });
  }

  return rules;
}

/**
 * Whether a CODEOWNERS rule names an events/{domain}/ folder and has an owner.
 * Accepts /events/{domain}, /events/{domain}/ and /events/{domain}/**.
 * A catch-all such as * does not count as a domain entry.
 * @param {{ pattern: string, owners: string[] }} rule
 * @param {string} domain
 * @returns {boolean}
 */
function ruleCoversDomain(rule, domain) {
  if (rule.owners.length === 0) {
    return false;
  }

  const normalized = rule.pattern
    .replace(/^\//, '')
    .replace(/\/(\*\*)?$/, '');
  return normalized === `events/${domain}`;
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
  isValidServiceName,
  EVENT_TYPE_PATTERN,
  eventTypeFor,
  eventSourceFor,
  isValidVersionFolder,
  parseEventPath,
  isExcludedFixture,
  repositoryRoot,
  eventsDirectory,
  registryRootForSchema,
  servicesFilePath,
  loadServices,
  listEventDomains,
  parseCodeowners,
  ruleCoversDomain,
  findAllSchemas,
  findJsonFiles
};
