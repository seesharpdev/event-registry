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
const { toCSharpNamespace } = require('../generate-contracts/type-mapper');
const { eventsDirectory } = require('../validate-schema-helpers');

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
function generateConsumer(event, namespace, templates) {
  const eventNamespace = getEventNamespace(event.domain, event.version);
  const className = `${event.eventName}Consumer`;

  const data = {
    namespace,
    className,
    eventNamespace,
    eventName: event.eventName,
    domain: event.domain,
    version: event.version,
    description: event.schema.description || `Consumes ${event.eventName} events`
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
  // Deduplicate by event name, keeping info about all versions
  const eventMap = new Map();
  
  for (const event of events) {
    if (!eventMap.has(event.eventName)) {
      eventMap.set(event.eventName, {
        eventName: event.eventName,
        domain: event.domain,
        description: event.schema.description || event.eventName,
        versions: []
      });
    }
    eventMap.get(event.eventName).versions.push(event.version);
  }

  const uniqueEvents = Array.from(eventMap.values()).map(e => ({
    ...e,
    versionsText: e.versions.length > 1 ? ` (versions: ${e.versions.join(', ')})` : ''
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
 * Generate consumers for a service
 */
function generateForService(serviceName, events, options, templates) {
  console.log(`\n📦 Generating consumers for: ${serviceName}`);
  console.log(`   Events to consume: ${events.length}`);

  const namespace = toNamespace(serviceName, options.namespace);
  const serviceDir = path.join(options.output, serviceName);
  const consumersDir = path.join(serviceDir, 'Consumers');

  // Create directories
  if (!fs.existsSync(consumersDir)) {
    fs.mkdirSync(consumersDir, { recursive: true });
  }

  const results = {
    service: serviceName,
    namespace,
    consumers: [],
    errors: []
  };

  // Deduplicate events by event name (keep latest version for generation)
  const eventMap = new Map();
  for (const event of events) {
    const existing = eventMap.get(event.eventName);
    if (!existing || event.version > existing.version) {
      eventMap.set(event.eventName, event);
    }
  }

  const uniqueEvents = Array.from(eventMap.values());
  console.log(`   Unique event types: ${uniqueEvents.length}`);

  // Generate consumer for each unique event
  for (const event of uniqueEvents) {
    try {
      const consumerCode = generateConsumer(event, namespace, templates);
      const consumerPath = path.join(consumersDir, `${event.eventName}Consumer.cs`);
      
      fs.writeFileSync(consumerPath, consumerCode, 'utf8');
      
      console.log(`   ✅ Generated: ${path.relative(process.cwd(), consumerPath)}`);
      results.consumers.push({
        eventName: event.eventName,
        path: consumerPath
      });
    } catch (error) {
      console.error(`   ❌ Failed to generate consumer for ${event.eventName}: ${error.message}`);
      results.errors.push({
        eventName: event.eventName,
        error: error.message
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

  // Generate
  const allResults = [];

  if (options.allServices) {
    console.log('\n🚀 Generating consumers for all services...');
    for (const [service, events] of consumerMap.entries()) {
      const results = generateForService(service, events, options, templates);
      allResults.push(results);
    }
  } else {
    const service = options.service;
    if (!consumerMap.has(service)) {
      console.error(`\n❌ Error: No events found for consumer "${service}"`);
      console.error(`   Available consumers: ${Array.from(consumerMap.keys()).join(', ')}`);
      process.exit(1);
    }

    const events = consumerMap.get(service);
    const results = generateForService(service, events, options, templates);
    allResults.push(results);
  }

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

// Run
main();
