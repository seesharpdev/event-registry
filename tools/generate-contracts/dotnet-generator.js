#!/usr/bin/env node
/**
 * .NET Contract Generator
 * 
 * Generate C# record classes from JSON Schema event definitions
 * 
 * Usage:
 *   node dotnet-generator.js --output ./generated
 *   node dotnet-generator.js --event events/orders/OrderCreated/v1/schema.json --output ./generated
 *   node dotnet-generator.js --all --output ./generated --namespace MyCompany.Events
 */

const fs = require('fs');
const path = require('path');
const { loadJsonFile, findAllSchemas, parseEventPath, eventsDirectory } = require('../validate-schema-helpers');
const { parseSchema, validateSchema } = require('./schema-parser');
const { initializeTemplates, generateRecord, generateCsproj } = require('./template-engine');
const { resolvePackageId } = require('./defaults');

/**
 * Output folder and project file follow the package id (namespace when unset).
 * @param {string} outputDir
 * @param {object} options
 * @returns {{ packageId: string, projectDir: string, csprojPath: string }}
 */
function generatedProject(outputDir, options) {
  const packageId = resolvePackageId(options);
  const projectDir = path.join(outputDir, packageId);
  return {
    packageId,
    projectDir,
    csprojPath: path.join(projectDir, `${packageId}.csproj`)
  };
}

/**
 * Generate contract for a single event schema
 */
function generateContract(schemaPath, outputDir, options = {}) {
  console.log(`\n📄 Generating contract: ${path.relative(process.cwd(), schemaPath)}`);
  
  try {
    // Load schema
    const schema = loadJsonFile(schemaPath);
    
    // Validate schema
    const errors = validateSchema(schema);
    if (errors.length > 0) {
      console.log(`   ❌ Schema validation failed:`);
      errors.forEach(err => console.log(`      - ${err}`));
      return { success: false, errors };
    }
    
    // Parse event path to get domain
    const { domain, eventName, version } = parseEventPath(schemaPath);
    
    // Parse schema into contract definition
    const contractDef = parseSchema(schema, domain, options);
    
    // Generate C# code
    const templates = initializeTemplates();
    const csharpCode = generateRecord(contractDef, templates);
    
    // Determine output path from the package id, then the domain segment
    const { projectDir: contractProjectDir } = generatedProject(outputDir, options);
    const domainDir = path.join(contractProjectDir, contractDef.namespace.split('.').pop());
    const outputPath = path.join(domainDir, `${contractDef.className}.cs`);
    
    // Ensure directory exists
    if (!fs.existsSync(domainDir)) {
      fs.mkdirSync(domainDir, { recursive: true });
    }
    
    // Write file
    fs.writeFileSync(outputPath, csharpCode, 'utf8');
    
    console.log(`   ✅ Generated: ${path.relative(process.cwd(), outputPath)}`);
    
    return {
      success: true,
      outputPath: outputPath,
      className: contractDef.className,
      namespace: contractDef.namespace
    };
    
  } catch (error) {
    console.log(`   ❌ Error: ${error.message}`);
    return { success: false, errors: [error.message] };
  }
}

/**
 * Generate contracts for all event schemas
 */
function generateAllContracts(outputDir, options = {}) {
  console.log('🔍 Generating contracts for all events...\n');
  
  const eventsDir = eventsDirectory();
  const schemas = findAllSchemas(eventsDir);
  
  console.log(`Found ${schemas.length} schema(s)\n`);
  
  const results = schemas.map(schemaPath => ({
    schema: schemaPath,
    result: generateContract(schemaPath, outputDir, options)
  }));
  
  // Generate .csproj
  console.log('\n📦 Generating project file...');
  const { projectDir, csprojPath } = generatedProject(outputDir, options);
  const templates = initializeTemplates();
  const csprojContent = generateCsproj(options, templates);

  if (!fs.existsSync(projectDir)) {
    fs.mkdirSync(projectDir, { recursive: true });
  }
  
  fs.writeFileSync(csprojPath, csprojContent, 'utf8');
  console.log(`   ✅ Generated: ${path.relative(process.cwd(), csprojPath)}`);
  
  // Copy package README
  const packageReadmeSrc = path.join(__dirname, 'templates', 'package-readme.md');
  const packageReadmeDest = path.join(projectDir, 'README.md');
  fs.copyFileSync(packageReadmeSrc, packageReadmeDest);
  console.log(`   ✅ Copied: ${path.relative(process.cwd(), packageReadmeDest)}`);
  
  // Summary
  const successful = results.filter(r => r.result.success);
  const failed = results.filter(r => !r.result.success);
  
  console.log('\n============================================================');
  console.log('📊 Generation Summary');
  console.log('============================================================');
  console.log(`Total schemas: ${results.length}`);
  console.log(`Successfully generated: ${successful.length} ✅`);
  
  if (failed.length > 0) {
    console.log(`Failed: ${failed.length} ❌`);
    console.log('\n❌ Failed schemas:');
    failed.forEach(item => {
      console.log(`  - ${path.relative(process.cwd(), item.schema)}`);
      if (item.result.errors) {
        item.result.errors.forEach(err => console.log(`      • ${err}`));
      }
    });
  }
  
  // Generate summary report
  const report = {
    timestamp: new Date().toISOString(),
    outputDirectory: path.relative(process.cwd(), outputDir),
    totalSchemas: results.length,
    successful: successful.length,
    failed: failed.length,
    contracts: successful.map(r => ({
      schema: path.relative(process.cwd(), r.schema),
      outputFile: path.relative(process.cwd(), r.result.outputPath),
      className: r.result.className,
      namespace: r.result.namespace
    })),
    errors: failed.map(r => ({
      schema: path.relative(process.cwd(), r.schema),
      errors: r.result.errors
    }))
  };
  
  const reportPath = path.join(outputDir, 'generation-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n📄 Report written to: ${path.relative(process.cwd(), reportPath)}`);
  
  // Try to build the generated contracts
  if (successful.length > 0) {
    console.log('\n🔨 Building generated contracts...');
    
    if (fs.existsSync(csprojPath)) {
      try {
        const { execSync } = require('child_process');
        execSync('dotnet build --nologo --verbosity quiet', {
          cwd: projectDir,
          stdio: 'inherit'
        });
        console.log('   ✅ Build succeeded!');
      } catch (error) {
        console.log('   ❌ Build failed - see errors above');
        return false;
      }
    }
  }

  return failed.length === 0;
}

// Main CLI logic
const args = process.argv.slice(2);

if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  console.log('Usage:');
  console.log('  node dotnet-generator.js --output <output-dir> [options]');
  console.log('  node dotnet-generator.js --event <schema-path> --output <output-dir> [options]');
  console.log('');
  console.log('Options:');
  console.log('  --output <dir>       Output directory for generated contracts (required)');
  console.log('  --event <path>       Generate contract for single event schema');
  console.log('  --all                Generate contracts for all events (default)');
  console.log('  --namespace <ns>     Base namespace and package id (default: EventContracts)');
  console.log('  --version <ver>      NuGet package version (default: 1.0.0)');
  console.log('  --authors <authors>  Package authors (default: Carlos Souto)');
  console.log('  --company <company>  Company name (default: Carlos Souto)');
  console.log('');
  console.log('Examples:');
  console.log('  node dotnet-generator.js --output ./generated');
  console.log('  node dotnet-generator.js --event events/orders/OrderCreated/v1/schema.json --output ./generated');
  console.log('  node dotnet-generator.js --output ./generated --namespace Acme.EventContracts --version 2.0.0');
  process.exit(0);
}

// Parse arguments
const outputIndex = args.indexOf('--output');
if (outputIndex === -1 || !args[outputIndex + 1]) {
  console.error('❌ Error: --output directory is required');
  process.exit(1);
}

const outputDir = path.resolve(process.cwd(), args[outputIndex + 1]);

const options = {};

const namespaceIndex = args.indexOf('--namespace');
if (namespaceIndex !== -1 && args[namespaceIndex + 1]) {
  options.namespace = args[namespaceIndex + 1];
}

const versionIndex = args.indexOf('--version');
if (versionIndex !== -1 && args[versionIndex + 1]) {
  options.version = args[versionIndex + 1];
}

const authorsIndex = args.indexOf('--authors');
if (authorsIndex !== -1 && args[authorsIndex + 1]) {
  options.authors = args[authorsIndex + 1];
}

const companyIndex = args.indexOf('--company');
if (companyIndex !== -1 && args[companyIndex + 1]) {
  options.company = args[companyIndex + 1];
}

// Single event or all events?
const eventIndex = args.indexOf('--event');
if (eventIndex !== -1 && args[eventIndex + 1]) {
  // Single event
  const schemaPath = path.resolve(process.cwd(), args[eventIndex + 1]);
  
  if (!fs.existsSync(schemaPath)) {
    console.error(`❌ Error: Schema file not found: ${schemaPath}`);
    process.exit(1);
  }
  
  const result = generateContract(schemaPath, outputDir, options);
  process.exit(result.success ? 0 : 1);
} else {
  // All events
  const success = generateAllContracts(outputDir, options);
  process.exit(success ? 0 : 1);
}
