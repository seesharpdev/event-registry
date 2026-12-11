#!/usr/bin/env node

/**
 * NuGet Package Publisher
 * 
 * Packs and publishes the generated contracts to a NuGet feed.
 * 
 * Usage:
 *   node tools/publish-nuget.js --output ./generated/dotnet --version 1.2.0
 *   node tools/publish-nuget.js --output ./generated/dotnet --version 1.2.0 --feed nuget.org --api-key <key>
 *   node tools/publish-nuget.js --output ./generated/dotnet --version 1.2.0 --feed https://pkgs.dev.azure.com/...
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { resolvePackageId } = require('./generate-contracts/defaults');

/**
 * Parse command line arguments
 */
function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    output: null,
    version: null,
    feed: null,
    apiKey: null,
    namespace: null,
    packageId: null,
    skipBuild: false,
    dryRun: false
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    switch (arg) {
      case '--output':
        options.output = args[++i];
        break;
      case '--version':
        options.version = args[++i];
        break;
      case '--feed':
        options.feed = args[++i];
        break;
      case '--api-key':
        options.apiKey = args[++i];
        break;
      case '--namespace':
        options.namespace = args[++i];
        break;
      case '--package-id':
        options.packageId = args[++i];
        break;
      case '--skip-build':
        options.skipBuild = true;
        break;
      case '--dry-run':
        options.dryRun = true;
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

  return options;
}

/**
 * Show help message
 */
function showHelp() {
  console.log(`
NuGet Package Publisher

Usage:
  node tools/publish-nuget.js [options]

Options:
  --output <dir>       Output directory containing generated contracts (required)
  --version <ver>      Package version (default: uses version from csproj)
  --feed <url>         NuGet feed URL (default: nuget.org)
                       Examples:
                       - nuget.org (public)
                       - https://api.nuget.org/v3/index.json (public)
                       - https://pkgs.dev.azure.com/org/project/_packaging/feed/nuget/v3/index.json (Azure Artifacts)
                       - https://nuget.pkg.github.com/owner/index.json (GitHub Packages)
  --api-key <key>      NuGet API key (or set NUGET_API_KEY env var)
  --namespace <ns>     Base namespace; also the package id when --package-id is omitted
  --package-id <id>    Package id and project folder name (default: EventContracts)
  --skip-build         Skip building the project before packing
  --dry-run            Pack but don't publish
  --help               Show this help

Environment Variables:
  NUGET_API_KEY        API key for authentication (alternative to --api-key)

Examples:
  # Publish to nuget.org
  node tools/publish-nuget.js --output ./generated/dotnet --version 1.2.0 --api-key <key>

  # Publish to Azure Artifacts
  node tools/publish-nuget.js \\
    --output ./generated/dotnet \\
    --version 1.2.0 \\
    --feed https://pkgs.dev.azure.com/myorg/myproject/_packaging/myfeed/nuget/v3/index.json \\
    --api-key <pat>

  # Publish to GitHub Packages
  node tools/publish-nuget.js \\
    --output ./generated/dotnet \\
    --version 1.2.0 \\
    --feed https://nuget.pkg.github.com/myorg/index.json \\
    --api-key <github-token>

  # Dry run (pack only, don't publish)
  node tools/publish-nuget.js --output ./generated/dotnet --version 1.2.0 --dry-run
`);
}

/**
 * Execute shell command
 */
function exec(command, options = {}) {
  try {
    const output = execSync(command, { 
      encoding: 'utf8',
      stdio: options.quiet ? 'pipe' : 'inherit',
      ...options
    });
    return output;
  } catch (error) {
    if (!options.ignoreError) {
      console.error(`❌ Command failed: ${command}`);
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

/**
 * Main execution
 */
function main() {
  console.log('📦 NuGet Package Publisher\n');
  
  const options = parseArgs();
  
  // Folder and project file follow the package id (namespace when unset)
  const packageId = resolvePackageId(options);
  const projectDir = path.resolve(options.output, packageId);
  const csprojPath = path.join(projectDir, `${packageId}.csproj`);
  
  // Verify project exists
  if (!fs.existsSync(csprojPath)) {
    console.error(`❌ Error: Project not found at ${csprojPath}`);
    console.error('   Run the generator first: node tools/generate-contracts/dotnet-generator.js --output ./generated/dotnet');
    process.exit(1);
  }
  
  console.log(`📂 Project: ${path.relative(process.cwd(), projectDir)}`);
  
  // Get or set version
  let packageVersion = options.version;
  if (!packageVersion) {
    // Extract version from csproj
    const csprojContent = fs.readFileSync(csprojPath, 'utf8');
    const versionMatch = csprojContent.match(/<Version>(.*?)<\/Version>/);
    if (versionMatch) {
      packageVersion = versionMatch[1];
      console.log(`📌 Using version from csproj: ${packageVersion}`);
    } else {
      console.error('❌ Error: Could not determine version. Specify --version or ensure <Version> is in csproj');
      process.exit(1);
    }
  } else {
    console.log(`📌 Version: ${packageVersion}`);
  }
  
  // Build
  if (!options.skipBuild) {
    console.log('\n🔨 Building project...');
    exec(`dotnet build "${csprojPath}" --configuration Release`);
    console.log('   ✅ Build succeeded');
  } else {
    console.log('\n⏭️  Skipping build (--skip-build)');
  }
  
  // Pack
  console.log('\n📦 Creating NuGet package...');
  const packCommand = `dotnet pack "${csprojPath}" --configuration Release --no-build -p:PackageVersion=${packageVersion} --output "${projectDir}"`;
  exec(packCommand);
  
  const nupkgPath = path.join(projectDir, `${packageId}.${packageVersion}.nupkg`);
  if (!fs.existsSync(nupkgPath)) {
    console.error(`❌ Error: Package not created at ${nupkgPath}`);
    process.exit(1);
  }
  console.log(`   ✅ Package created: ${path.relative(process.cwd(), nupkgPath)}`);
  
  // Publish
  if (options.dryRun) {
    console.log('\n✅ Dry run complete - package created but not published');
    console.log(`   Package: ${path.relative(process.cwd(), nupkgPath)}`);
    return;
  }
  
  // Determine API key
  let apiKey = options.apiKey || process.env.NUGET_API_KEY;
  if (!apiKey) {
    console.error('\n❌ Error: API key required for publishing');
    console.error('   Provide via --api-key or set NUGET_API_KEY environment variable');
    process.exit(1);
  }
  
  // Determine feed
  let feedUrl = options.feed;
  if (!feedUrl || feedUrl === 'nuget.org') {
    feedUrl = 'https://api.nuget.org/v3/index.json';
    console.log(`\n📤 Publishing to nuget.org...`);
  } else {
    console.log(`\n📤 Publishing to ${feedUrl}...`);
  }
  
  const pushCommand = `dotnet nuget push "${nupkgPath}" --api-key "${apiKey}" --source "${feedUrl}" --skip-duplicate`;
  
  try {
    exec(pushCommand, { quiet: false });
    console.log(`\n✅ Successfully published ${packageId} ${packageVersion}`);
    console.log(`   Feed: ${feedUrl}`);
  } catch (error) {
    console.error('\n❌ Failed to publish package');
    console.error('   Check your API key and feed URL');
    process.exit(1);
  }
}

// Run
main();
