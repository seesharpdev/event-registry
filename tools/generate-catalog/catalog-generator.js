#!/usr/bin/env node
/**
 * Event catalog generator.
 *
 * Reads production event folders and writes a static site that lists every
 * version, including deprecated, sunset, and retired versions.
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
  loadJsonFile,
  eventsDirectory,
  repositoryRoot,
  findAllSchemas
} = require('../validate-schema-helpers');

/**
 * @param {string} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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
 * Example files next to a schema. Missing examples/ is an empty list.
 * @param {string} versionDir
 * @returns {string[]}
 */
function listExamples(versionDir) {
  const examplesDir = path.join(versionDir, 'examples');
  if (!fs.existsSync(examplesDir)) {
    return [];
  }

  return fs.readdirSync(examplesDir, { withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => entry.name)
    .sort();
}

/**
 * One record per production schema version. Status is kept as published.
 * @param {string} eventsDir
 * @returns {object[]}
 */
function collectVersions(eventsDir) {
  const resolvedEvents = path.resolve(eventsDir);
  if (!fs.existsSync(resolvedEvents)) {
    throw new Error(`Events directory not found: ${resolvedEvents}`);
  }

  return findAllSchemas(resolvedEvents).map(schemaPath => {
    const versionDir = path.dirname(schemaPath);
    const metadata = loadJsonFile(path.join(versionDir, 'metadata.json'));
    const consumers = Array.isArray(metadata.consumers) ? metadata.consumers : [];

    return {
      domain: metadata.domain,
      eventName: metadata.eventName,
      version: metadata.version,
      status: metadata.status,
      owner: metadata.owner,
      consumers,
      deprecatedAt: metadata.deprecatedAt || '',
      sunsetDate: metadata.sunsetDate || '',
      schemaPath,
      examples: listExamples(versionDir).map(name => path.join(versionDir, 'examples', name))
    };
  });
}

/**
 * Group versions by domain, then event name. Versions stay in numeric order.
 * @param {object[]} versions
 * @returns {object[]}
 */
function groupVersions(versions) {
  const events = new Map();

  for (const version of versions) {
    const key = `${version.domain}\0${version.eventName}`;
    if (!events.has(key)) {
      events.set(key, {
        domain: version.domain,
        eventName: version.eventName,
        versions: []
      });
    }
    events.get(key).versions.push(version);
  }

  const sortedEvents = [...events.values()].sort((left, right) => {
    return left.domain.localeCompare(right.domain)
      || left.eventName.localeCompare(right.eventName);
  });

  for (const event of sortedEvents) {
    event.versions.sort((left, right) => {
      return left.version.localeCompare(right.version, undefined, { numeric: true });
    });
  }

  const domains = [];
  for (const event of sortedEvents) {
    let domain = domains.find(item => item.domain === event.domain);
    if (!domain) {
      domain = { domain: event.domain, events: [] };
      domains.push(domain);
    }
    domain.events.push(event);
  }

  return domains;
}

/**
 * A metadata date row, omitted when the event has no such date.
 * @param {string} label
 * @param {string} value
 * @returns {string}
 */
function dateRow(label, value) {
  if (!value) {
    return '';
  }
  return `
        <dt>${label}</dt>
        <dd>${escapeHtml(value)}</dd>`;
}

/**
 * @param {string} eventsDir
 * @param {object} version
 * @param {string} blobBase
 * @returns {string}
 */
function renderVersion(eventsDir, version, blobBase) {
  const id = `${version.domain}-${version.eventName}-${version.version}`
    .replace(/[^A-Za-z0-9-]/g, '');
  const consumers = version.consumers.length === 0
    ? '<dd>none</dd>'
    : version.consumers.map(consumer => `<dd>${escapeHtml(consumer)}</dd>`).join('\n        ');
  const examples = version.examples.length === 0
    ? '<p>No examples.</p>'
    : `<ul>
        ${version.examples.map(examplePath => {
          const name = path.basename(examplePath);
          const href = escapeHtml(blobHref(eventsDir, examplePath, blobBase));
          return `<li><a href="${href}">${escapeHtml(name)}</a></li>`;
        }).join('\n        ')}
      </ul>`;
  const schemaHref = escapeHtml(blobHref(eventsDir, version.schemaPath, blobBase));

  return `<article id="${id}">
      <h3>${escapeHtml(version.version)}</h3>
      <dl>
        <dt>Status</dt>
        <dd>${escapeHtml(version.status)}</dd>
        <dt>Producer</dt>
        <dd>${escapeHtml(version.owner)}</dd>
        <dt>Consumers</dt>
        ${consumers}${dateRow('Deprecated', version.deprecatedAt)}${dateRow('Sunset', version.sunsetDate)}
      </dl>
      <p><a href="${schemaHref}">schema.json</a></p>
      ${examples}
    </article>`;
}

/**
 * @param {string} eventsDir
 * @param {object[]} domains
 * @param {string} blobBase
 * @returns {string}
 */
function renderPage(eventsDir, domains, blobBase) {
  const body = domains.map(domain => {
    const events = domain.events.map(event => {
      const versions = event.versions
        .map(version => renderVersion(eventsDir, version, blobBase))
        .join('\n    ');
      return `<section>
    <h2>${escapeHtml(event.eventName)}</h2>
    <p class="domain">${escapeHtml(event.domain)}</p>
    ${versions}
  </section>`;
    }).join('\n  ');
    return events;
  }).join('\n  ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Event Registry</title>
  <link rel="stylesheet" href="catalog.css">
</head>
<body>
  <header>
    <h1>Event Registry</h1>
    <p>Every published version is listed, including deprecated, sunset, and retired versions.</p>
  </header>
  <main>
  ${body}
  </main>
</body>
</html>
`;
}

const CATALOG_CSS = `body {
  margin: 0;
  font-family: "Segoe UI", sans-serif;
  line-height: 1.5;
  color: #1c1917;
  background: #fafaf9;
}

header, main {
  max-width: 42rem;
  margin: 0 auto;
  padding: 1.5rem;
}

header {
  padding-bottom: 0;
}

h1, h2, h3 {
  line-height: 1.2;
}

h1 {
  margin-bottom: 0.5rem;
  font-size: 1.75rem;
}

h2 {
  margin-bottom: 0.25rem;
  font-size: 1.35rem;
}

.domain {
  margin-top: 0;
  color: #57534e;
}

section {
  margin-top: 2rem;
  padding-top: 0.5rem;
  border-top: 1px solid #e7e5e4;
}

article {
  margin: 1rem 0 1.5rem;
}

dl {
  display: grid;
  grid-template-columns: 7rem 1fr;
  margin: 0;
}

dt {
  grid-column: 1;
  margin: 0;
  color: #57534e;
}

dd {
  grid-column: 2;
  margin: 0;
}

a {
  color: #1d4ed8;
}
`;

/**
 * Write index.html and catalog.css. Returns the index path.
 * @param {string} eventsDir
 * @param {string} outputDir
 * @returns {string}
 */
function writeCatalog(eventsDir, outputDir) {
  const blobBase = githubBlobBase();
  const domains = groupVersions(collectVersions(eventsDir));
  fs.mkdirSync(outputDir, { recursive: true });
  const indexPath = path.join(outputDir, 'index.html');
  fs.writeFileSync(indexPath, renderPage(eventsDir, domains, blobBase));
  fs.writeFileSync(path.join(outputDir, 'catalog.css'), CATALOG_CSS);
  return indexPath;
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
  main
};
