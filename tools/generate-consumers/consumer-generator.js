#!/usr/bin/env node

/**
 * MassTransit Consumer Generator
 * 
 * Generates consumer scaffolding for services that consume domain events.
 * Reads metadata.json files to determine which services consume which events.
 * 
 * Usage:
 *   node tools/generate-consumers/consumer-generator.js --output ./generated --service billing-service
 *   node tools/generate-consumers/consumer-generator.js --output ./generated --all-services
 */

const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');
const { DEFAULT_NAMESPACE } = require('../generate-contracts/defaults');
const { releasedPackageVersion } = require('../generate-contracts/resolve-package-version');
const { toCSharpDomainName, toCSharpNamespace } = require('../generate-contracts/type-mapper');
const { eventsDirectory } = require('../validate-schema-helpers');

/** Marks files this generator may delete on a later run. */
const GENERATED_FILE_MARKER = 'event-registry:generated-consumer';

/**
 * Parse command line arguments
 */
function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    output: null,
    service: null,
    allServices: false,
    namespace: null,
    events: null,
    check: false,
    version: null
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    switch (arg) {
      case '--output':
        options.output = args[++i];
        break;
      case '--service':
        options.service = args[++i];
        break;
      case '--all-services':
        options.allServices = true;
        break;
      case '--namespace':
        options.namespace = args[++i];
        break;
      case '--events':
        options.events = args[++i];
        break;
      case '--check':
        options.check = true;
        break;
      case '--version':
        options.version = args[++i];
        break;
      case '--help':
        showHelp();
        process.exit(0);
      default:
        console.error(`Unknown option: ${arg}`);
        showHelp();
        process.exit(1);
    }
  }

  // Validation
  if (!options.output) {
    console.error('❌ Error: --output is required');
    showHelp();
    process.exit(1);
  }

  if (options.check && (options.service || options.allServices)) {
    console.error('❌ Error: --check is read-only and cannot be combined with --service or --all-services');
    console.error('   Run --check on its own, or generate first and check in a second command.');
    process.exit(1);
  }

  if (!options.service && !options.allServices && !options.check) {
    console.error('❌ Error: One of --service, --all-services, or --check is required');
    showHelp();
    process.exit(1);
  }

  return options;
}

/**
 * Show help message
 */
function showHelp() {
  console.log(`
MassTransit Consumer Generator

Usage:
  node tools/generate-consumers/consumer-generator.js [options]

Options:
  --output <dir>         Output directory (required)
  --service <name>       Generate consumers for specific service
  --all-services         Generate consumers for all services
  --namespace <ns>       Custom namespace (default: <ServiceName>.Consumers)
  --events <dir>         Events directory (default: events/ in the repository)
  --version <ver>        EventContracts package version (default: latest release tag)
  --check                Compare generated consumers with the registry
                         (read-only; use on its own, not with --service or --all-services)
  --help                 Show this help

Examples:
  # Generate consumers for billing-service
  node tools/generate-consumers/consumer-generator.js \\
    --output ./generated \\
    --service billing-service

  # Generate consumers for all services
  node tools/generate-consumers/consumer-generator.js \\
    --output ./generated \\
    --all-services

  # Custom namespace
  node tools/generate-consumers/consumer-generator.js \\
    --output ./generated \\
    --service billing-service \\
    --namespace Acme.BillingService.EventConsumers
`);
}

/**
 * Find all event schemas and their metadata
 */
function findAllEvents(eventsRoot) {
  const eventsDir = eventsRoot ? path.resolve(eventsRoot) : eventsDirectory();
  const events = [];

  function scanDirectory(dir) {
    if (!fs.existsSync(dir)) return;

    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        // Check if this is a version directory (v1, v2, etc.)
        if (/^v\d+$/.test(entry.name)) {
          const schemaPath = path.join(fullPath, 'schema.json');
          const metadataPath = path.join(fullPath, 'metadata.json');

          if (fs.existsSync(schemaPath) && fs.existsSync(metadataPath)) {
            try {
              const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
              const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));

              events.push({
                schemaPath,
                metadataPath,
                schema,
                metadata,
                domain: metadata.domain,
                eventName: metadata.eventName,
                version: metadata.version
              });
            } catch (error) {
              console.warn(`⚠️  Warning: Failed to parse ${schemaPath} or ${metadataPath}`);
            }
          }
        } else {
          scanDirectory(fullPath);
        }
      }
    }
  }

  scanDirectory(eventsDir);
  return events;
}

/**
 * Group events by consumer service
 */
function groupEventsByConsumer(events) {
  const consumerMap = new Map();

  for (const event of events) {
    const consumers = event.metadata.consumers || [];

    for (const consumer of consumers) {
      if (!consumerMap.has(consumer)) {
        consumerMap.set(consumer, []);
      }
      consumerMap.get(consumer).push(event);
    }
  }

  return consumerMap;
}

/**
 * Convert service name to PascalCase namespace
 */
function toNamespace(serviceName, customNamespace) {
  if (customNamespace) {
    return customNamespace;
  }

  // Convert "billing-service" to "BillingService"
  const parts = serviceName.split('-');
  const pascalParts = parts.map(p => p.charAt(0).toUpperCase() + p.slice(1));
  const className = pascalParts.join('');
  
  return `${className}.Consumers`;
}

/**
 * Namespace of the contract type for this schema version.
 * @param {string} domain
 * @param {string} version
 * @returns {string}
 */
function getEventNamespace(domain, version) {
  return toCSharpNamespace(domain, DEFAULT_NAMESPACE, version);
}

/**
 * Numeric rank of a schema version folder. v2 is 2, v10 is 10.
 * @param {string} version
 * @returns {number}
 */
function versionNumber(version) {
  const number = parseInt(String(version).slice(1), 10);
  if (Number.isNaN(number)) {
    throw new Error(`Version "${version}" is not a numeric version folder.`);
  }
  return number;
}

/**
 * C# alias for a schema version folder. v1 is V1, v10 is V10.
 * @param {string} version
 * @returns {string}
 */
function versionAlias(version) {
  return `V${versionNumber(version)}`;
}

/**
 * Retired and sunset versions are no longer delivered.
 * @param {string} status
 * @returns {boolean}
 */
function isSkippedStatus(status) {
  return status === 'retired' || status === 'sunset';
}

/**
 * The service folder has to be a child of the output directory.
 * @param {string} outputDir
 * @param {string} serviceDir
 */
/**
 * Resolve a path, following symlinks for the nearest directory that exists.
 * Missing tail segments stay lexical so a new service folder can be created.
 * @param {string} target
 * @returns {string}
 */
function realpathWithin(target) {
  const resolved = path.resolve(target);
  const suffix = [];
  let current = resolved;

  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) {
      return resolved;
    }
    suffix.unshift(path.basename(current));
    current = parent;
  }

  let real = fs.realpathSync(current);
  for (const part of suffix) {
    real = path.join(real, part);
  }
  return real;
}

/**
 * The service folder has to be a child of the output directory.
 * Symlinks are resolved so a linked folder cannot write outside --output.
 * @param {string} outputDir
 * @param {string} serviceDir
 */
function assertServiceInsideOutput(outputDir, serviceDir) {
  const outputRoot = realpathWithin(outputDir);
  const serviceRoot = realpathWithin(serviceDir);
  const relative = path.relative(outputRoot, serviceRoot);
  const parts = relative.split(path.sep);
  const escapes = relative === '' || parts.includes('..') || path.isAbsolute(relative);
  if (escapes) {
    throw new Error(
      `Refusing to generate into "${serviceRoot}". `
      + `The service folder must be strictly inside "${outputRoot}".`
    );
  }
}

/**
 * True for files this generator owns. Only the marker counts. Output written
 * before the marker existed is not recognized and has to be deleted by hand.
 * @param {string} text
 * @returns {boolean}
 */
function isGeneratedContent(text) {
  return text.includes(GENERATED_FILE_MARKER);
}

/**
 * Drop previously generated consumer classes so a retired version does not linger.
 * @param {string} consumersDir
 */
function clearGeneratedConsumers(consumersDir) {
  if (!fs.existsSync(consumersDir)) {
    return;
  }
  for (const name of fs.readdirSync(consumersDir)) {
    if (!name.endsWith('.cs')) {
      continue;
    }
    const filePath = path.join(consumersDir, name);
    const text = fs.readFileSync(filePath, 'utf8');
    if (isGeneratedContent(text)) {
      fs.unlinkSync(filePath);
    }
  }
}

/**
 * True when the directory contains a file this generator is allowed to delete.
 * Does not follow symlinks.
 * @param {string} dir
 * @returns {boolean}
 */
function directoryHasGeneratedFiles(dir) {
  if (!fs.existsSync(dir)) {
    return false;
  }
  const stat = fs.lstatSync(dir);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    return false;
  }
  for (const name of fs.readdirSync(dir)) {
    const filePath = path.join(dir, name);
    const child = fs.lstatSync(filePath);
    if (child.isSymbolicLink()) {
      continue;
    }
    if (child.isDirectory()) {
      if (directoryHasGeneratedFiles(filePath)) {
        return true;
      }
      continue;
    }
    if (!child.isFile()) {
      continue;
    }
    const text = fs.readFileSync(filePath, 'utf8');
    if (isGeneratedContent(text)) {
      return true;
    }
  }
  return false;
}

/**
 * Delete generated files under a service folder and drop directories that are then empty.
 * Hand-written files stay. Symlinks are not followed.
 * @param {string} serviceDir
 * @returns {boolean} True when a generated file was deleted
 */
function removeGeneratedFiles(serviceDir) {
  if (!fs.existsSync(serviceDir)) {
    return false;
  }
  const removed = unlinkGeneratedFiles(serviceDir);
  removeGeneratedProjectFile(serviceDir);
  pruneEmptyDirectories(serviceDir);
  return removed || !fs.existsSync(serviceDir);
}

/**
 * @param {string} dir
 * @returns {boolean}
 */
function unlinkGeneratedFiles(dir) {
  const stat = fs.lstatSync(dir);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    return false;
  }
  let removed = false;
  for (const name of fs.readdirSync(dir)) {
    const filePath = path.join(dir, name);
    const child = fs.lstatSync(filePath);
    if (child.isSymbolicLink()) {
      continue;
    }
    if (child.isDirectory()) {
      if (unlinkGeneratedFiles(filePath)) {
        removed = true;
      }
      continue;
    }
    if (!child.isFile()) {
      continue;
    }
    const text = fs.readFileSync(filePath, 'utf8');
    if (isGeneratedContent(text)) {
      fs.unlinkSync(filePath);
      removed = true;
    }
  }
  return removed;
}

/**
 * Remove a directory and its empty parents-of-children, including itself when empty.
 * @param {string} dir
 */
function pruneEmptyDirectories(dir) {
  if (!fs.existsSync(dir)) {
    return;
  }
  const stat = fs.lstatSync(dir);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    return;
  }
  for (const name of fs.readdirSync(dir)) {
    pruneEmptyDirectories(path.join(dir, name));
  }
  if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
  }
}

/**
 * Remove generated files for services that no longer consume a deliverable event.
 * Leaves hand-written files and the generated contracts project in place.
 * @param {string} outputDir
 * @param {Set<string>} activeServices
 */
function removeStaleConsumerProjects(outputDir, activeServices) {
  if (!fs.existsSync(outputDir)) {
    return;
  }
  for (const name of fs.readdirSync(outputDir)) {
    if (activeServices.has(name)) {
      continue;
    }
    const dir = path.join(outputDir, name);
    if (!directoryHasGeneratedFiles(dir)) {
      continue;
    }
    removeGeneratedFiles(dir);
    console.log(`   Removed stale generated files: ${name}`);
  }
}

/**
 * Remove generated files for one service. Hand-written files in that folder stay.
 * @param {string} outputDir
 * @param {string} serviceName
 * @returns {boolean}
 */
function removeConsumerProject(outputDir, serviceName) {
  const serviceDir = path.join(outputDir, serviceName);
  assertServiceInsideOutput(outputDir, serviceDir);
  if (!directoryHasGeneratedFiles(serviceDir)) {
    return false;
  }
  removeGeneratedFiles(serviceDir);
  return true;
}

/**
 * Class and file name. The domain is included when one service consumes
 * the same event name from more than one domain.
 * @param {string} eventName
 * @param {string} domain
 * @param {boolean} sharedName
 * @returns {string}
 */
function consumerClassName(eventName, domain, sharedName) {
  if (!sharedName) {
    return `${eventName}Consumer`;
  }
  return `${toCSharpDomainName(domain)}${eventName}Consumer`;
}

/**
 * One group per domain and event name. Versions the service consumes are kept,
 * except retired and sunset, and ordered numerically.
 * @param {Array} events
 * @returns {Array<object>} Groups ordered by version number
 */
function groupEventsByName(events) {
  const groups = new Map();

  for (const event of events) {
    const status = event.metadata && event.metadata.status;
    if (isSkippedStatus(status)) {
      continue;
    }
    const key = `${event.domain}/${event.eventName}`;
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(event);
  }

  const grouped = Array.from(groups.values()).map(versions => {
    versions.sort((left, right) => versionNumber(left.version) - versionNumber(right.version));
    const latest = versions[versions.length - 1];
    const description = `Consumes ${latest.eventName} events.`;
    return {
      eventName: latest.eventName,
      domain: latest.domain,
      description,
      versions
    };
  });

  const nameCounts = new Map();
  for (const group of grouped) {
    nameCounts.set(group.eventName, (nameCounts.get(group.eventName) || 0) + 1);
  }
  for (const group of grouped) {
    group.className = consumerClassName(
      group.eventName,
      group.domain,
      nameCounts.get(group.eventName) > 1
    );
  }
  return grouped;
}

/**
 * Sentence listing the Consume method for each version, in numeric order.
 * @param {{ eventName: string, versions: Array }} group
 * @returns {string}
 */
function consumeMethodsText(group) {
  const methods = group.versions.map(event =>
    `${versionAlias(event.version)}.${group.eventName}`
  );
  return ` One Consume method per version: ${methods.join(', ')}.`;
}

/**
 * Initialize Handlebars templates
 */
function initializeTemplates() {
  const templatesDir = path.join(__dirname, 'templates');
  
  const consumerTemplate = fs.readFileSync(path.join(templatesDir, 'consumer.hbs'), 'utf8');
  const csprojTemplate = fs.readFileSync(path.join(templatesDir, 'consumer-csproj.hbs'), 'utf8');
  const readmeTemplate = fs.readFileSync(path.join(templatesDir, 'consumer-readme.hbs'), 'utf8');
  
  return {
    consumer: Handlebars.compile(consumerTemplate),
    csproj: Handlebars.compile(csprojTemplate),
    readme: Handlebars.compile(readmeTemplate)
  };
}

/**
 * Generate consumer class
 */
function generateConsumer(group, namespace, templates) {
  const versions = group.versions.map(event => ({
    alias: versionAlias(event.version),
    version: event.version,
    eventNamespace: getEventNamespace(event.domain, event.version)
  }));

  const data = {
    namespace,
    className: group.className,
    eventName: group.eventName,
    domain: group.domain,
    description: group.description,
    versions
  };

  return templates.consumer(data);
}

/**
 * Generate project file
 */
function generateProjectFile(serviceName, namespace, templates, packageVersion) {
  const projectName = namespace.split('.')[0];

  const data = {
    projectName: `${projectName}.Consumers`,
    namespace,
    contractsPackageId: DEFAULT_NAMESPACE,
    contractsPackageVersion: packageVersion,
    year: new Date().getFullYear()
  };

  return templates.csproj(data);
}

/**
 * Generate README
 */
function generateReadme(serviceName, events, templates, packageVersion) {
  const uniqueEvents = groupEventsByName(events).map(group => ({
    eventName: group.eventName,
    className: group.className,
    domain: group.domain,
    description: group.description,
    versionsText: consumeMethodsText(group)
  }));

  const data = {
    serviceName,
    events: uniqueEvents,
    contractsPackageId: DEFAULT_NAMESPACE,
    contractsPackageVersion: packageVersion
  };

  return templates.readme(data);
}

/**
 * Delete a generated csproj left behind when a service has nothing left to consume.
 * Hand-written files in the service folder stay.
 * @param {string} serviceDir
 */
function removeGeneratedProjectFile(serviceDir) {
  if (!fs.existsSync(serviceDir)) {
    return;
  }
  for (const name of fs.readdirSync(serviceDir)) {
    if (!name.endsWith('.Consumers.csproj')) {
      continue;
    }
    const filePath = path.join(serviceDir, name);
    const text = fs.readFileSync(filePath, 'utf8');
    if (isGeneratedContent(text)) {
      fs.unlinkSync(filePath);
    }
  }
}

/**
 * True when the service still consumes an active or deprecated version.
 * @param {Array} events
 * @returns {boolean}
 */
function hasDeliverableEvents(events) {
  return groupEventsByName(events).length > 0;
}

/**
 * Generate consumers for a service.
 * A service whose versions are all retired or sunset keeps hand-written files,
 * and loses its generated project file.
 */
function generateForService(serviceName, events, options, templates) {
  const serviceDir = path.join(options.output, serviceName);
  assertServiceInsideOutput(options.output, serviceDir);

  const groups = groupEventsByName(events);
  const namespace = toNamespace(serviceName, options.namespace);
  const consumersDir = path.join(serviceDir, 'Consumers');

  if (!hasDeliverableEvents(events)) {
    removeGeneratedFiles(serviceDir);
    console.log(`\n📦 Skipping ${serviceName}: no active or deprecated versions`);
    return {
      service: serviceName,
      namespace,
      consumers: [],
      errors: []
    };
  }

  const versionCount = groups.reduce((count, group) => count + group.versions.length, 0);
  console.log(`\n📦 Generating consumers for: ${serviceName}`);
  console.log(`   Events to consume: ${versionCount}`);

  if (!fs.existsSync(consumersDir)) {
    fs.mkdirSync(consumersDir, { recursive: true });
  }
  clearGeneratedConsumers(consumersDir);

  const results = {
    service: serviceName,
    namespace,
    consumers: [],
    errors: []
  };

  console.log(`   Unique event types: ${groups.length}`);

  for (const group of groups) {
    try {
      const consumerCode = generateConsumer(group, namespace, templates);
      const consumerPath = path.join(consumersDir, `${group.className}.cs`);

      fs.writeFileSync(consumerPath, consumerCode, 'utf8');

      console.log(`   ✅ Generated: ${path.relative(process.cwd(), consumerPath)}`);
      results.consumers.push({
        eventName: group.eventName,
        path: consumerPath
      });
    } catch (error) {
      const message = error.message;
      console.error(`   ❌ Failed to generate consumer for ${group.eventName}: ${message}`);
      results.errors.push({
        eventName: group.eventName,
        error: message
      });
    }
  }

  // Generate project file
  const projectName = namespace.split('.')[0];
  const csprojPath = path.join(serviceDir, `${projectName}.Consumers.csproj`);
  const packageVersion = options.version || releasedPackageVersion();
  const csprojContent = generateProjectFile(serviceName, namespace, templates, packageVersion);
  fs.writeFileSync(csprojPath, csprojContent, 'utf8');
  console.log(`   ✅ Generated: ${path.relative(process.cwd(), csprojPath)}`);

  // Generate README (pass all events for version info)
  const readmePath = path.join(serviceDir, 'README.md');
  const readmeContent = generateReadme(serviceName, events, templates, packageVersion);
  fs.writeFileSync(readmePath, readmeContent, 'utf8');
  console.log(`   ✅ Generated: ${path.relative(process.cwd(), readmePath)}`);

  return results;
}

/**
 * Generate consumers for one service or for every service that still has a deliverable version.
 * `--all-services` deletes generated files when every version is retired or sunset.
 * @param {object} options
 * @param {Array} events
 * @param {object} templates
 * @returns {Array<object>}
 */
function generateConsumers(options, events, templates) {
  const consumerMap = groupEventsByConsumer(events);
  const allResults = [];

  if (options.allServices) {
    const activeServices = new Set();
    for (const [service, serviceEvents] of consumerMap.entries()) {
      if (!hasDeliverableEvents(serviceEvents)) {
        console.log(`\n📦 Skipping ${service}: no active or deprecated versions`);
        continue;
      }
      activeServices.add(service);
      allResults.push(generateForService(service, serviceEvents, options, templates));
    }
    removeStaleConsumerProjects(options.output, activeServices);
    return allResults;
  }

  const service = options.service;
  if (!consumerMap.has(service)) {
    if (removeConsumerProject(options.output, service)) {
      console.error(`   Removed stale project for ${service}`);
    }
    console.error(`\n❌ Error: No events found for consumer "${service}"`);
    console.error(`   Available consumers: ${Array.from(consumerMap.keys()).join(', ')}`);
    process.exit(1);
  }

  const serviceEvents = consumerMap.get(service);
  if (!hasDeliverableEvents(serviceEvents)) {
    if (removeConsumerProject(options.output, service)) {
      console.error(`   Removed stale project for ${service}`);
    }
    console.error(`\n❌ Error: No deliverable events for consumer "${service}"`);
    console.error('   Retired and sunset versions are skipped.');
    process.exit(1);
  }

  allResults.push(generateForService(service, serviceEvents, options, templates));
  return allResults;
}

/**
 * Consumer files and IConsumer interfaces the registry says this output should contain.
 * @param {Array} events
 * @returns {Array<{ relativePath: string, interfaces: string[] }>}
 */
function expectedConsumerFiles(events) {
  const expected = [];
  const consumerMap = groupEventsByConsumer(events);
  for (const [service, serviceEvents] of consumerMap.entries()) {
    for (const group of groupEventsByName(serviceEvents)) {
      const interfaces = group.versions.map(event =>
        `IConsumer<${versionAlias(event.version)}.${group.eventName}>`
      );
      expected.push({
        relativePath: `${service}/Consumers/${group.className}.cs`,
        interfaces
      });
    }
  }
  return expected;
}

/**
 * IConsumer interfaces named in the class declaration, in source order.
 * Only the text between the class name and its opening brace is read, so
 * comments and method bodies cannot add or hide an interface.
 * @param {string} text
 * @returns {string[]|null} Null when no class declaration is found
 */
function declaredConsumerInterfaces(text) {
  const declaration = /\bclass\s+\w+\s*:([^{]*)\{/.exec(text);
  if (!declaration) {
    return null;
  }
  const withoutComments = declaration[1]
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const interfaces = [];
  for (const match of withoutComments.matchAll(/\bIConsumer\s*<\s*([^<>]+?)\s*>/g)) {
    interfaces.push(`IConsumer<${match[1]}>`);
  }
  return interfaces;
}

/**
 * Compare generated consumer classes with the interfaces implied by metadata.
 * @param {string} outputDir
 * @param {Array} events
 * @returns {string[]}
 */
function checkGeneratedConsumers(outputDir, events) {
  const errors = [];
  const expected = expectedConsumerFiles(events);
  const expectedPaths = new Set(expected.map(item => item.relativePath));

  for (const item of expected) {
    const filePath = path.join(outputDir, ...item.relativePath.split('/'));
    if (!fs.existsSync(filePath)) {
      errors.push(`Missing ${item.relativePath}`);
      continue;
    }
    const text = fs.readFileSync(filePath, 'utf8');
    const declared = declaredConsumerInterfaces(text);
    if (declared === null) {
      errors.push(`${item.relativePath} has no readable class declaration`);
      continue;
    }
    for (const interfaceName of item.interfaces) {
      if (!declared.includes(interfaceName)) {
        errors.push(`${item.relativePath} is missing ${interfaceName}`);
      }
    }
    for (const interfaceName of declared) {
      if (!item.interfaces.includes(interfaceName)) {
        errors.push(`${item.relativePath} implements unexpected ${interfaceName}`);
      }
    }
  }

  if (!fs.existsSync(outputDir)) {
    return errors;
  }

  for (const service of fs.readdirSync(outputDir)) {
    const consumersDir = path.join(outputDir, service, 'Consumers');
    if (!fs.existsSync(consumersDir) || !fs.statSync(consumersDir).isDirectory()) {
      continue;
    }
    for (const name of fs.readdirSync(consumersDir)) {
      if (!name.endsWith('.cs')) {
        continue;
      }
      const relativePath = `${service}/Consumers/${name}`;
      const text = fs.readFileSync(path.join(consumersDir, name), 'utf8');
      if (!isGeneratedContent(text) || expectedPaths.has(relativePath)) {
        continue;
      }
      errors.push(`Unexpected generated consumer ${relativePath}`);
    }
  }

  return errors;
}

/**
 * Print consumer drift and exit when the output does not match the registry.
 * @param {string} outputDir
 * @param {Array} events
 */
function reportConsumerCheck(outputDir, events) {
  const errors = checkGeneratedConsumers(outputDir, events);
  if (errors.length > 0) {
    console.error(`❌ ${errors.length} consumer check error(s):`);
    errors.forEach(error => console.error(`   - ${error}`));
    process.exit(1);
  }
  console.log('✅ Generated consumers match the registry');
}

/**
 * Main execution
 */
function main() {
  console.log('🔨 MassTransit Consumer Generator\n');

  const options = parseArgs();

  // Find all events
  console.log('🔍 Scanning event registry...');
  const allEvents = findAllEvents(options.events);
  console.log(`   Found ${allEvents.length} event(s)\n`);

  if (allEvents.length === 0) {
    console.error('❌ No events found in the registry');
    process.exit(1);
  }

  if (options.check) {
    reportConsumerCheck(options.output, allEvents);
    return;
  }

  // Group by consumer
  const consumerMap = groupEventsByConsumer(allEvents);
  console.log(`📊 Found ${consumerMap.size} consumer service(s)`);
  for (const [service, events] of consumerMap.entries()) {
    console.log(`   - ${service}: ${events.length} event(s)`);
  }

  // Initialize templates
  const templates = initializeTemplates();

  if (options.allServices) {
    console.log('\n🚀 Generating consumers for all services...');
  }

  const allResults = generateConsumers(options, allEvents, templates);

  // Summary
  console.log('\n============================================================');
  console.log('📊 Generation Summary');
  console.log('============================================================');
  
  let totalConsumers = 0;
  let totalErrors = 0;

  for (const result of allResults) {
    totalConsumers += result.consumers.length;
    totalErrors += result.errors.length;
    
    console.log(`\n${result.service}:`);
    console.log(`  Namespace: ${result.namespace}`);
    console.log(`  Consumers generated: ${result.consumers.length} ✅`);
    if (result.errors.length > 0) {
      console.log(`  Errors: ${result.errors.length} ❌`);
    }
  }

  console.log(`\nTotal: ${totalConsumers} consumer(s) generated`);
  
  if (totalErrors > 0) {
    console.log(`⚠️  ${totalErrors} error(s) occurred`);
    process.exit(1);
  }

  console.log('\n✅ Generation complete!');
  console.log('\n📝 Next steps:');
  console.log('  1. Restore the EventContracts package, or build with -p:UseLocalContracts=true');
  console.log('  2. Implement business logic in each consumer');
  console.log('  3. Register consumers with MassTransit in your startup');
  console.log('  4. Configure RabbitMQ connection');
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    console.error(`❌ ${message}`);
    process.exit(1);
  }
}

module.exports = {
  GENERATED_FILE_MARKER,
  consumeMethodsText,
  findAllEvents,
  generateConsumer,
  generateForService,
  groupEventsByConsumer,
  groupEventsByName,
  initializeTemplates,
  checkGeneratedConsumers,
  generateConsumers,
  hasDeliverableEvents,
  removeConsumerProject,
  removeStaleConsumerProjects
};
