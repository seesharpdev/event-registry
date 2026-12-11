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

const { execSync, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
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
    dryRun: false,
    username: null,
    failIfExists: false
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
      case '--username':
        options.username = args[++i];
        break;
      case '--fail-if-exists':
        options.failIfExists = true;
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
  --username <name>    Feed username. Required for GitHub Packages; defaults to the feed owner
  --fail-if-exists     Refuse to publish when that version is already on GitHub Packages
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

  # Publish to GitHub Packages. CI does this on main; a version that already exists fails.
  node tools/publish-nuget.js \\
    --output ./generated/dotnet \\
    --version 1.2.0 \\
    --feed https://nuget.pkg.github.com/myorg/index.json \\
    --username myorg \\
    --fail-if-exists \\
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
 * @param {string} version
 */
function assertPackageVersion(version) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    console.error(`❌ Error: Invalid package version "${version}"`);
    process.exit(1);
  }
}

/**
 * @param {string} feedUrl
 * @returns {string|null}
 */
function ownerFromGitHubFeed(feedUrl) {
  const match = /^https:\/\/nuget\.pkg\.github\.com\/([^/]+)\/index\.json\/?$/.exec(feedUrl);
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * @param {Array<{ name?: string }>} versions
 * @param {string} version
 * @returns {boolean}
 */
function versionIsListed(versions, version) {
  return versions.some(entry => entry && entry.name === version);
}

/**
 * Exit code when the version is already on GitHub Packages.
 * CI uses it to create the missing tag instead of publishing again.
 */
const ALREADY_PUBLISHED_EXIT = 2;

/**
 * The tag belongs to the commit recorded in the published package.
 * CI creates it only when that commit is the current one.
 * @param {string} packageId
 * @param {string} version
 * @param {string|null} [sha]
 * @returns {string}
 */
function alreadyPublishedMessage(packageId, version, sha) {
  const tag = `eventcontracts/v${version}`;
  const target = sha || '<SHA>';
  const lines = [
    `${packageId} ${version} is already published to GitHub Packages. Not overwriting.`,
    `The next version is computed from the tag ${tag}. That tag belongs to the commit recorded in the published package.`,
    'Create it only for that commit. CI does this when the recorded commit is the current one, and refuses when it is not:',
    `gh release create ${tag} --target ${target} --title "${packageId} ${version}"`
  ];
  if (!sha) {
    lines.push('The package does not record a commit, so this job will not guess one.');
  }
  return lines.join('\n');
}

/**
 * @param {string} xml
 * @returns {string|null}
 */
function commitFromNuspec(xml) {
  const match = /<repository\b[^>]*\bcommit="([0-9a-fA-F]{7,40})"/i.exec(xml);
  return match ? match[1].toLowerCase() : null;
}

/**
 * stdout and stderr from a failed command. dotnet nuget push writes conflicts to stdout.
 * @param {{ stdout?: Buffer|string, stderr?: Buffer|string, message?: string }} error
 * @returns {string}
 */
function commandText(error) {
  const stdout = error && error.stdout ? error.stdout.toString() : '';
  const stderr = error && error.stderr ? error.stderr.toString() : '';
  return `${stdout}\n${stderr}\n${error && error.message ? error.message : ''}`;
}

/**
 * A push failed because the version is already on the feed.
 * @param {{ stdout?: Buffer|string, stderr?: Buffer|string, message?: string }} error
 * @returns {boolean}
 */
function pushIsConflict(error) {
  return /\b409\b|already exists/i.test(commandText(error));
}

/**
 * Text of one zip entry. A nupkg is a zip, and GNU tar cannot read it.
 * @param {Buffer} buffer
 * @param {string} suffix
 * @returns {string|null}
 */
function readZipText(buffer, suffix) {
  const signature = 0x06054b50;
  let eocd = -1;
  const start = Math.max(0, buffer.length - 22 - 65535);
  for (let i = buffer.length - 22; i >= start; i--) {
    if (buffer.readUInt32LE(i) === signature) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error('Package is not a zip archive');
  }
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const target = suffix.toLowerCase();
  for (let entry = 0; entry < count; entry++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Bad zip central directory');
    }
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (name.toLowerCase().endsWith(target)) {
      if (buffer.readUInt32LE(localOffset) !== 0x04034b50) {
        throw new Error('Bad zip local header');
      }
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const data = buffer.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) {
        return data.toString('utf8');
      }
      if (method === 8) {
        return zlib.inflateRawSync(data).toString('utf8');
      }
      throw new Error(`Unsupported zip compression ${method}`);
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

/**
 * @param {Buffer} nupkg
 * @returns {string|null}
 */
function commitFromPackage(nupkg) {
  const xml = readZipText(nupkg, '.nuspec');
  return xml ? commitFromNuspec(xml) : null;
}

/**
 * @param {string} key
 * @param {string} value
 */
function writeGithubOutput(key, value) {
  if (!process.env.GITHUB_OUTPUT) {
    return;
  }
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

/**
 * @returns {string|null}
 */
function headCommit() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

/**
 * @param {string|null} header
 * @returns {string|null}
 */
function nextLink(header) {
  if (!header) {
    return null;
  }
  const part = header.split(',').map(item => item.trim()).find(item => item.endsWith('rel="next"'));
  if (!part) {
    return null;
  }
  const match = part.match(/<([^>]+)>/);
  return match ? match[1] : null;
}

/**
 * @param {string} token
 * @returns {Record<string, string>}
 */
function githubApiHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'event-registry'
  };
}

/**
 * The packages API has separate routes for a user and an organization. The wrong one is a 404,
 * which looks the same as a package that does not exist.
 * @param {string|undefined} accountType The `type` field of GET /users/{owner}
 * @returns {'orgs'|'users'}
 */
function ownerKindFromType(accountType) {
  return accountType === 'Organization' ? 'orgs' : 'users';
}

/**
 * @param {string} owner
 * @param {'orgs'|'users'} kind
 * @param {string} packageId
 * @returns {string}
 */
function packageVersionsUrl(owner, kind, packageId) {
  return `https://api.github.com/${kind}/${encodeURIComponent(owner)}/packages/nuget/${encodeURIComponent(packageId)}/versions?per_page=100`;
}

/**
 * Whether the feed owner is a user or an organization. A failed lookup throws, so a missing
 * owner is never read as a package with no versions.
 * @param {string} owner
 * @param {string} token
 * @returns {Promise<'orgs'|'users'>}
 */
async function githubOwnerKind(owner, token) {
  const response = await fetch(`https://api.github.com/users/${encodeURIComponent(owner)}`, {
    headers: githubApiHeaders(token)
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 200);
    throw new Error(`GitHub owner lookup failed for ${owner} (${response.status}): ${detail}`);
  }
  const account = await response.json();
  return ownerKindFromType(account && account.type);
}

/**
 * Package versions already on GitHub Packages. An unknown package is an empty list.
 * @param {string} owner
 * @param {string} packageId
 * @param {string} token
 * @returns {Promise<Array<{ name?: string }>>}
 */
async function githubPackageVersions(owner, packageId, token) {
  const versions = [];
  const kind = await githubOwnerKind(owner, token);
  let url = packageVersionsUrl(owner, kind, packageId);
  while (url) {
    const response = await fetch(url, { headers: githubApiHeaders(token) });
    if (response.status === 404) {
      return [];
    }
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 200);
      const error = new Error(`GitHub Packages lookup failed (${response.status}): ${detail}`);
      error.status = response.status;
      throw error;
    }
    versions.push(...await response.json());
    url = nextLink(response.headers.get('link'));
  }
  return versions;
}

/**
 * Stop before tagging when this exact version is already published.
 * A lookup failure still pushes, and the push itself refuses to overwrite.
 * @param {string} owner
 * @param {string} packageId
 * @param {string} version
 * @param {string} token
 */
async function assertGitHubVersionAvailable(owner, packageId, version, token) {
  let versions;
  try {
    versions = await githubPackageVersions(owner, packageId, token);
  } catch (error) {
    console.error(`⚠️  Could not list GitHub Packages versions: ${error.message}`);
    console.error('   The push will continue and will fail if that version already exists.');
    return;
  }
  if (versionIsListed(versions, version)) {
    await exitAlreadyPublished(owner, packageId, version, token);
  }
}

/**
 * Commit recorded in the published nupkg, when the feed will return it.
 * @param {string} owner
 * @param {string} packageId
 * @param {string} version
 * @param {string} token
 * @returns {Promise<string|null>}
 */
async function publishedCommit(owner, packageId, version, token) {
  const id = packageId.toLowerCase();
  const url = `https://nuget.pkg.github.com/${encodeURIComponent(owner)}/download/${encodeURIComponent(id)}/${encodeURIComponent(version)}/${id}.${version}.nupkg`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Basic ${Buffer.from(`${owner}:${token}`).toString('base64')}`,
      'User-Agent': 'event-registry'
    }
  });
  if (!response.ok) {
    console.error(`Could not read the published package (${response.status}).`);
    return null;
  }
  return commitFromPackage(Buffer.from(await response.arrayBuffer()));
}

/**
 * Exit 2 so CI can tag the recorded commit, and only that commit.
 * @param {string} owner
 * @param {string} packageId
 * @param {string} version
 * @param {string} token
 * @returns {Promise<never>}
 */
async function exitAlreadyPublished(owner, packageId, version, token) {
  let sha = null;
  try {
    sha = await publishedCommit(owner, packageId, version, token);
  } catch (error) {
    console.error(`Could not read the commit from the published package: ${error.message}`);
  }
  console.error(`❌ ${alreadyPublishedMessage(packageId, version, sha)}`);
  writeGithubOutput('sha', sha || '');
  process.exit(ALREADY_PUBLISHED_EXIT);
}

function removeGitHubSource(sourceName) {
  if (!sourceName) {
    return;
  }
  try {
    execFileSync('dotnet', ['nuget', 'remove', 'source', sourceName], { stdio: 'ignore' });
  } catch {
    // The source is already gone.
  }
}

/**
 * @param {string} feedUrl
 * @param {string} username
 * @param {string} token
 * @returns {string}
 */
function addGitHubSource(feedUrl, username, token) {
  const sourceName = 'eventcontracts-github';
  try {
    execFileSync('dotnet', ['nuget', 'remove', 'source', sourceName], { stdio: 'ignore' });
  } catch {
    // The source is absent on a clean runner.
  }
  execFileSync('dotnet', [
    'nuget', 'add', 'source', feedUrl,
    '--name', sourceName,
    '--username', username,
    '--password', token,
    '--store-password-in-clear-text'
  ], { stdio: 'inherit' });
  return sourceName;
}

/**
 * Main execution
 */
async function main() {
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
  assertPackageVersion(packageVersion);

  let feedUrl = options.feed;
  if (!feedUrl || feedUrl === 'nuget.org') {
    feedUrl = 'https://api.nuget.org/v3/index.json';
  }
  const githubOwner = ownerFromGitHubFeed(feedUrl);

  if (!options.dryRun && options.failIfExists) {
    if (!githubOwner) {
      console.error('❌ Error: --fail-if-exists is only supported for a nuget.pkg.github.com feed');
      process.exit(1);
    }
    const lookupKey = options.apiKey || process.env.NUGET_API_KEY;
    if (!lookupKey) {
      console.error('\n❌ Error: API key required for publishing');
      console.error('   Provide via --api-key or set NUGET_API_KEY environment variable');
      process.exit(1);
    }
    await assertGitHubVersionAvailable(githubOwner, packageId, packageVersion, lookupKey);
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
  const commit = headCommit();
  const packArgs = [
    'pack', csprojPath,
    '--configuration', 'Release',
    '--no-build',
    `-p:PackageVersion=${packageVersion}`,
    '--output', projectDir
  ];
  if (commit) {
    packArgs.push(`-p:RepositoryCommit=${commit}`);
  } else {
    console.error('Could not read HEAD. The package will not record a commit.');
  }
  execFileSync('dotnet', packArgs, { stdio: 'inherit' });
  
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
  
  const apiKey = options.apiKey || process.env.NUGET_API_KEY;
  if (!apiKey) {
    console.error('\n❌ Error: API key required for publishing');
    console.error('   Provide via --api-key or set NUGET_API_KEY environment variable');
    process.exit(1);
  }

  let sourceName = null;
  try {
    if (githubOwner) {
      const username = options.username || githubOwner;
      console.log(`\n📤 Publishing to ${feedUrl}...`);
      sourceName = addGitHubSource(feedUrl, username, apiKey);
      const pushArgs = ['nuget', 'push', nupkgPath, '--source', sourceName];
      if (!options.failIfExists) {
        pushArgs.push('--skip-duplicate');
      }
      execFileSync('dotnet', pushArgs, { stdio: ['inherit', 'pipe', 'pipe'] });
    } else {
      console.log(`\n📤 Publishing to ${feedUrl}...`);
      const pushArgs = ['nuget', 'push', nupkgPath, '--api-key', apiKey, '--source', feedUrl];
      if (!options.failIfExists) {
        pushArgs.push('--skip-duplicate');
      }
      execFileSync('dotnet', pushArgs, { stdio: ['inherit', 'pipe', 'pipe'] });
    }
    console.log(`\n✅ Successfully published ${packageId} ${packageVersion}`);
    console.log(`   Feed: ${feedUrl}`);
  } catch (error) {
    const output = commandText(error).trim();
    if (output) {
      console.error(output);
    }
    removeGitHubSource(sourceName);
    sourceName = null;
    if (options.failIfExists && githubOwner) {
      let listed = false;
      try {
        const versions = await githubPackageVersions(githubOwner, packageId, apiKey);
        listed = versionIsListed(versions, packageVersion);
      } catch (lookupError) {
        console.error(`Could not list GitHub Packages versions: ${lookupError.message}`);
      }
      if (listed || pushIsConflict(error)) {
        await exitAlreadyPublished(githubOwner, packageId, packageVersion, apiKey);
      }
    }
    console.error('\n❌ Failed to publish package');
    if (!options.failIfExists) {
      console.error('   Check your API key and feed URL');
    }
    process.exit(1);
  } finally {
    removeGitHubSource(sourceName);
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = {
  ALREADY_PUBLISHED_EXIT,
  alreadyPublishedMessage,
  commitFromNuspec,
  commitFromPackage,
  githubPackageVersions,
  ownerFromGitHubFeed,
  pushIsConflict,
  versionIsListed,
  nextLink,
  ownerKindFromType,
  packageVersionsUrl
};
