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
const { DEFAULT_NAMESPACE, DEFAULT_PACKAGE_VERSION } = require('../generate-contracts/defaults');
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
    namespace: null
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

  if (!options.service && !options.allServices) {
    console.error('❌ Error: Either --service or --all-services is required');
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
function findAllEvents() {
  const eventsDir = eventsDirectory();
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
  return parseInt(version.slice(1), 10);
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
function assertServiceInsideOutput(outputDir, serviceDir) {
  const outputRoot = path.resolve(outputDir);
  const serviceRoot = path.resolve(serviceDir);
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
    if (text.includes(GENERATED_FILE_MARKER)) {
      fs.unlinkSync(filePath);
    }
  }
}

/**
 * A service directory whose csproj was written by this generator.
 * @param {string} dir
 * @returns {boolean}
 */
function isGeneratedConsumerProject(dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return false;
  }
  return fs.readdirSync(dir).some(name => {
    if (!name.endsWith('.Consumers.csproj')) {
      return false;
    }
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    return text.includes(GENERATED_FILE_MARKER);
  });
}

/**
 * Remove consumer projects for services that no longer consume any event.
 * Leaves the generated contracts project in place.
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
    if (!isGeneratedConsumerProject(dir)) {
      continue;
    }
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`   Removed stale consumer project: ${name}`);
  }
}

/**
 * Remove one generated service project when that service consumes nothing.
 * @param {string} outputDir
 * @param {string} serviceName
 * @returns {boolean}
 */
function removeConsumerProject(outputDir, serviceName) {
  const serviceDir = path.join(outputDir, serviceName);
  assertServiceInsideOutput(outputDir, serviceDir);
  if (!isGeneratedConsumerProject(serviceDir)) {
    return false;
  }
  fs.rmSync(serviceDir, { recursive: true, force: true });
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
    const description = latest.schema && latest.schema.description
      ? latest.schema.description
      : `Consumes ${latest.eventName} events`;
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
function generateProjectFile(serviceName, namespace, templates) {
  const projectName = namespace.split('.')[0];
  
  const data = {
    projectName: `${projectName}.Consumers`,
    namespace,
    contractsPackageId: DEFAULT_NAMESPACE,
    contractsPackageVersion: DEFAULT_PACKAGE_VERSION,
    year: new Date().getFullYear()
  };

  return templates.csproj(data);
}

/**
 * Generate README
 */
function generateReadme(serviceName, events, templates) {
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
    contractsPackageVersion: DEFAULT_PACKAGE_VERSION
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
    if (text.includes(GENERATED_FILE_MARKER)) {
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
    if (fs.existsSync(consumersDir)) {
      clearGeneratedConsumers(consumersDir);
    }
    removeGeneratedProjectFile(serviceDir);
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
  const csprojContent = generateProjectFile(serviceName, namespace, templates);
  fs.writeFileSync(csprojPath, csprojContent, 'utf8');
  console.log(`   ✅ Generated: ${path.relative(process.cwd(), csprojPath)}`);

  // Generate README (pass all events for version info)
  const readmePath = path.join(serviceDir, 'README.md');
  const readmeContent = generateReadme(serviceName, events, templates);
  fs.writeFileSync(readmePath, readmeContent, 'utf8');
  console.log(`   ✅ Generated: ${path.relative(process.cwd(), readmePath)}`);

  return results;
}

/**
 * Generate consumers for one service or for every service that still has a deliverable version.
 * `--all-services` deletes a generated project whose versions are all retired or sunset.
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
 * Main execution
 */
function main() {
  console.log('🔨 MassTransit Consumer Generator\n');

  const options = parseArgs();

  // Find all events
  console.log('🔍 Scanning event registry...');
  const allEvents = findAllEvents();
  console.log(`   Found ${allEvents.length} event(s)\n`);

  if (allEvents.length === 0) {
    console.error('❌ No events found in the registry');
    process.exit(1);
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
  console.log(`  1. Add ${DEFAULT_NAMESPACE} NuGet package reference`);
  console.log('  2. Implement business logic in each consumer');
  console.log('  3. Register consumers with MassTransit in your startup');
  console.log('  4. Configure RabbitMQ connection');
}

if (require.main === module) {
  main();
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
  generateConsumers,
  hasDeliverableEvents,
  removeConsumerProject,
  removeStaleConsumerProjects
};
