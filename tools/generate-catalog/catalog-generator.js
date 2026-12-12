#!/usr/bin/env node
/**
 * Event catalog generator.
 *
 * Reads production event folders and writes a static site, three panes per page: navigation,
 * the event's documentation, and examples. Every version gets its own page, including
 * deprecated, sunset, and retired versions.
 *
 * Usage:
 *   node tools/generate-catalog/catalog-generator.js
 *   node tools/generate-catalog/catalog-generator.js --output ./generated/catalog
 *   node tools/generate-catalog/catalog-generator.js --events ./events --output ./generated/catalog
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  eventsDirectory,
  repositoryRoot
} = require('../validate-schema-helpers');
const { buildCatalogModel, collectVersions } = require('./model');
const { renderSite } = require('./render');

const ASSETS_DIR = path.join(__dirname, 'assets');
const ASSET_FILES = ['catalog.css', 'catalog.js'];

/**
 * Repo-relative path from an events directory to a file inside it.
 * @param {string} eventsDir
 * @param {string} filePath
 * @returns {string}
 */
function repoRelative(eventsDir, filePath) {
  const repoRoot = path.dirname(path.resolve(eventsDir));
  return path.relative(repoRoot, filePath).split(path.sep).join('/');
}

/**
 * Blob URL prefix from the origin remote, so the catalog is not tied to one owner.
 * @returns {string}
 */
function githubBlobBase() {
  let remote;
  try {
    remote = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: repositoryRoot(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
  } catch (err) {
    throw new Error('Cannot read the origin remote to build catalog links.');
  }

  const match = remote.match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/);
  if (!match) {
    throw new Error(`Origin remote is not a GitHub repository: ${remote}`);
  }

  return `https://github.com/${match[1]}/${match[2]}/blob/main`;
}

/**
 * Link to a file on the main branch.
 * @param {string} eventsDir
 * @param {string} filePath
 * @param {string} blobBase
 * @returns {string}
 */
function blobHref(eventsDir, filePath, blobBase) {
  const relative = repoRelative(eventsDir, filePath)
    .split('/')
    .map(segment => encodeURIComponent(segment))
    .join('/');
  return `${blobBase}/${relative}`;
}

/**
 * Write one page. A path that would land outside the output directory is refused.
 * @param {string} outputDir
 * @param {{ path: string, html: string }} page
 */
function writePage(outputDir, page) {
  const target = path.resolve(outputDir, page.path);
  const relative = path.relative(path.resolve(outputDir), target);
  const outside = relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  if (outside || relative === '') {
    throw new Error(`Refusing to write a page outside the output directory: ${page.path}`);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, page.html);
}

/**
 * Write the site: index.html, one page per event version, and the stylesheet and script.
 * Returns the index path.
 * @param {string} eventsDir
 * @param {string} outputDir
 * @returns {string}
 */
function writeCatalog(eventsDir, outputDir) {
  const blobBase = githubBlobBase();
  const domains = buildCatalogModel(eventsDir);
  const pages = renderSite(domains, {
    fileHref: filePath => blobHref(eventsDir, filePath, blobBase),
    envelopeUrl: `${blobBase}/conventions/envelope.md`
  });

  fs.mkdirSync(outputDir, { recursive: true });
  pages.forEach(page => writePage(outputDir, page));
  ASSET_FILES.forEach(name => {
    fs.copyFileSync(path.join(ASSETS_DIR, name), path.join(outputDir, name));
  });

  return path.join(outputDir, 'index.html');
}

/**
 * @param {string[]} argv
 * @returns {{ help: boolean, events?: string, output?: string }}
 */
function parseArgs(argv) {
  const options = { help: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--events' || arg === '--output') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new Error(`${arg} requires a path`);
      }
      options[arg.slice(2)] = value;
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

/**
 * @param {string[]} argv
 * @returns {number}
 */
function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log('Usage: node catalog-generator.js [--events <dir>] [--output <dir>]');
    return 0;
  }

  const eventsDir = options.events
    ? path.resolve(process.cwd(), options.events)
    : eventsDirectory();
  const outputDir = options.output
    ? path.resolve(process.cwd(), options.output)
    : path.join(repositoryRoot(), 'generated', 'catalog');
  const indexPath = writeCatalog(eventsDir, outputDir);
  console.log(`Wrote ${indexPath}`);
  return 0;
}

if (require.main === module) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = {
  collectVersions,
  writeCatalog,
  writePage,
  main
};
