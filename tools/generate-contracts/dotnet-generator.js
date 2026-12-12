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
const {
  initializeTemplates,
  generateRecord,
  generateSupportFiles,
  generateCsproj
} = require('./template-engine');
const { resolvePackageId, DEFAULT_NAMESPACE } = require('./defaults');
const { releasedPackageVersion } = require('./resolve-package-version');
const { toCSharpDomainName, toCSharpVersionSegment } = require('./type-mapper');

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

const CSHARP_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Namespace and package id must be dotted C# identifiers.
 * Rejects `..`, slashes, and empty segments so the id cannot be a path.
 * @param {string} namespace
 */
function assertValidNamespace(namespace) {
  const segments = String(namespace || '').split('.');
  const valid = namespace && segments.every(segment => CSHARP_IDENTIFIER.test(segment));
  if (!valid) {
    throw new Error(
      `Namespace "${namespace}" must be a dotted C# identifier `
      + '(for example EventContracts or Acme.Events).'
    );
  }
}

/**
 * The project folder has to be a child of the output directory.
 * Refuses the output directory itself, and any path that resolves outside it.
 * @param {string} outputDir
 * @param {string} projectDir
 */
function assertProjectInsideOutput(outputDir, projectDir) {
  const outputRoot = path.resolve(outputDir);
  const projectRoot = path.resolve(projectDir);
  const relative = path.relative(outputRoot, projectRoot);
  const parts = relative.split(path.sep);
  const escapes = relative === '' || parts.includes('..') || path.isAbsolute(relative);
  if (escapes) {
    throw new Error(
      `Refusing to generate into "${projectRoot}". `
      + `The project folder must be strictly inside "${outputRoot}".`
    );
  }
}

/**
 * Resolve the project folder only when the namespace is a safe child of the output directory.
 * @param {string} outputDir
 * @param {object} options
 * @returns {{ packageId: string, projectDir: string, csprojPath: string }}
 */
function resolveGenerationTarget(outputDir, options) {
  const packageId = resolvePackageId(options);
  assertValidNamespace(packageId);
  const located = generatedProject(outputDir, options);
  assertProjectInsideOutput(outputDir, located.projectDir);
  return located;
}

/**
 * Output path for one schema version.
 * The version is its own directory so two versions of an event cannot share a file.
 * @param {string} projectDir
 * @param {{ domain: string, className: string, version: string }} contract
 * @returns {string}
 */
function contractOutputPath(projectDir, contract) {
  const domainName = toCSharpDomainName(contract.domain);
  const versionSegment = toCSharpVersionSegment(contract.version);
  return path.join(projectDir, domainName, versionSegment, `${contract.className}.cs`);
}

/**
 * The C# source for one schema, without writing it. generateContract and the event catalog
 * share this, so a snippet on the catalog page is the code the package contains.
 * @param {object} schema Parsed schema.json
 * @param {string} domain
 * @param {string} version Schema folder, for example v2
 * @param {object} [options]
 * @returns {{ contractDef: object, code: string }}
 */
function renderContract(schema, domain, version, options = {}) {
  // eventVersion is the schema folder (v1, v2), not the NuGet package version on options.version.
  const contractDef = parseSchema(schema, domain, { ...options, eventVersion: version });
  const code = generateRecord(contractDef, initializeTemplates());
  return { contractDef, code };
}

/**
 * Generate contract for a single event schema.
 * @param {string} schemaPath
 * @param {string} outputDir
 * @param {object} [options]
 * @param {Map<string, string>|null} [writtenPaths] Paths already claimed in this run
 */
function generateContract(schemaPath, outputDir, options = {}, writtenPaths = null) {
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
    
    const { domain, version } = parseEventPath(schemaPath);
    
    const { contractDef, code: csharpCode } = renderContract(schema, domain, version, options);
    
    // {package}/{Domain}/{Version}/{Event}.cs — version keeps v1 from being overwritten by v2
    const { projectDir: contractProjectDir } = resolveGenerationTarget(outputDir, options);
    const outputPath = contractOutputPath(contractProjectDir, contractDef);
    const pathKey = path.resolve(outputPath).toLowerCase();

    if (writtenPaths) {
      if (writtenPaths.has(pathKey)) {
        const previous = writtenPaths.get(pathKey);
        const message = `Schema versions map to the same output file `
          + `(${path.relative(process.cwd(), outputPath)}). `
          + `Also written from ${path.relative(process.cwd(), previous)}.`;
        console.log(`   ❌ ${message}`);
        return { success: false, errors: [message], outputPath };
      }
      writtenPaths.set(pathKey, schemaPath);
    }

    const domainDir = path.dirname(outputPath);
    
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
      namespace: contractDef.namespace,
      version: contractDef.version
    };
    
  } catch (error) {
    console.log(`   ❌ Error: ${error.message}`);
    return { success: false, errors: [error.message] };
  }
}

/**
 * Remove only the version folders the generator owns (`{Domain}/V{n}/`).
 * Leaves hand-written files, `bin/`, and `obj/` in place.
 * @param {string} projectDir
 */
function clearGeneratedSources(projectDir) {
  if (!fs.existsSync(projectDir)) {
    return;
  }

  for (const domainEntry of fs.readdirSync(projectDir, { withFileTypes: true })) {
    if (!domainEntry.isDirectory() || domainEntry.name === 'bin' || domainEntry.name === 'obj') {
      continue;
    }

    const domainPath = path.join(projectDir, domainEntry.name);
    for (const versionEntry of fs.readdirSync(domainPath, { withFileTypes: true })) {
      if (versionEntry.isDirectory() && /^V\d+$/.test(versionEntry.name)) {
        fs.rmSync(path.join(domainPath, versionEntry.name), { recursive: true, force: true });
      }
    }
  }
}

/**
 * Generate contracts for all event schemas
 */
function generateAllContracts(outputDir, options = {}) {
  const { projectDir, csprojPath } = resolveGenerationTarget(outputDir, options);

  console.log('🔍 Generating contracts for all events...\n');

  const schemas = options.schemas || findAllSchemas(eventsDirectory());
  clearGeneratedSources(projectDir);
  
  console.log(`Found ${schemas.length} schema(s)\n`);
  
  const writtenPaths = new Map();
  const results = schemas.map(schemaPath => ({
    schema: schemaPath,
    result: generateContract(schemaPath, outputDir, options, writtenPaths)
  }));
  
  // Generate .csproj
  console.log('\n📦 Generating project file...');
  const templates = initializeTemplates();
  const csprojContent = generateCsproj(options, templates);

  if (!fs.existsSync(projectDir)) {
    fs.mkdirSync(projectDir, { recursive: true });
  }
  
  fs.writeFileSync(csprojPath, csprojContent, 'utf8');
  console.log(`   ✅ Generated: ${path.relative(process.cwd(), csprojPath)}`);

  // Shared CloudEvents types the contracts reference ([EventType], header names, envelope)
  for (const { fileName, content } of generateSupportFiles(options.namespace || DEFAULT_NAMESPACE)) {
    const supportPath = path.join(projectDir, fileName);
    fs.writeFileSync(supportPath, content, 'utf8');
    console.log(`   ✅ Generated: ${path.relative(process.cwd(), supportPath)}`);
  }
  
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
      namespace: r.result.namespace,
      version: r.result.version
    })),
    errors: failed.map(r => ({
      schema: path.relative(process.cwd(), r.schema),
      errors: r.result.errors
    }))
  };
  
  const reportPath = path.join(outputDir, 'generation-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n📄 Report written to: ${path.relative(process.cwd(), reportPath)}`);
  
  // Try to build the generated contracts. Tests pass build: false.
  if (options.build !== false && successful.length > 0) {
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

function runCli() {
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
  console.log('  --version <ver>      NuGet package version (default: latest eventcontracts/v* tag, or version.props)');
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
} else {
  options.version = releasedPackageVersion();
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
  try {
    const success = generateAllContracts(outputDir, options);
    process.exit(success ? 0 : 1);
  } catch (error) {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  }
}
}

if (require.main === module) {
  runCli();
}

module.exports = {
  renderContract,
  generateContract,
  generateAllContracts,
  contractOutputPath,
  generatedProject,
  clearGeneratedSources,
  assertProjectInsideOutput,
  assertValidNamespace
};
