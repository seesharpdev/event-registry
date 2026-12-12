/**
 * HTML for the catalog: a landing page and one page per event version.
 *
 * Three panes. Left: navigation and search. Middle: what the event is. Right: examples,
 * the version switcher, and the diff from the previous version. Pages are plain HTML. The
 * script only adds search, the theme toggle, tabs and copy buttons.
 */

const { escapeHtml, highlight } = require('./highlight');

const SITE_NAME = 'Event Registry';
const VERSION_DEPTH = 3;

/**
 * @param {object} version
 * @returns {string} Path of the version page from the site root
 */
function versionPagePath(version) {
  return [version.domain, version.eventName, version.version, 'index.html']
    .map(encodeURIComponent)
    .join('/');
}

/**
 * @param {string} status
 * @returns {string}
 */
function statusClass(status) {
  return `status-${String(status).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

/**
 * @param {string} status
 * @returns {string}
 */
function statusTag(status) {
  return `<span class="tag ${statusClass(status)}">${escapeHtml(status)}</span>`;
}

/**
 * @param {string} text
 * @param {'json'|'csharp'|'headers'|'text'} language
 * @param {string} label Accessible name of the copy button
 * @returns {string}
 */
function codeBlock(text, language, label) {
  return `<div class="code">
        <button type="button" class="copy" aria-label="Copy ${escapeHtml(label)}">Copy</button>
        <pre><code class="lang-${language}">${highlight(text, language)}</code></pre>
      </div>`;
}

/**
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
 * @param {object} row Field row from describeSchemaFields
 * @returns {string}
 */
function renderFieldRow(row) {
  const depth = (row.path.match(/\.|\[\]/g) || []).length;
  const format = row.format ? ` <span class="format">${escapeHtml(row.format)}</span>` : '';
  const itemFormat = row.itemFormat ? ` <span class="format">${escapeHtml(row.itemFormat)}</span>` : '';
  const constraints = row.constraints.length === 0
    ? ''
    : `<ul class="constraints">${row.constraints.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul>`;
  const enums = row.enumValues.length === 0
    ? ''
    : `<p class="enum">One of: ${row.enumValues.map(value => `<code>${escapeHtml(value)}</code>`).join(' ')}</p>`;
  const unsupported = row.unsupported
    ? '<p class="note">Uses schema keywords this table does not show. See schema.json.</p>'
    : '';

  return `<tr>
          <td class="field-name" style="--depth: ${depth}"><code>${escapeHtml(row.path)}</code></td>
          <td>${escapeHtml(row.type)}${format}${itemFormat}</td>
          <td>${row.required ? '<span class="tag required">required</span>' : '<span class="tag optional">optional</span>'}</td>
          <td>${escapeHtml(row.description)}${constraints}${enums}${unsupported}</td>
        </tr>`;
}

/**
 * @param {object} version
 * @returns {string}
 */
function renderFields(version) {
  const rootNote = version.unsupportedKeywords.length === 0
    ? ''
    : `<p class="note">This schema uses ${version.unsupportedKeywords.map(name => `<code>${escapeHtml(name)}</code>`).join(', ')}, which the field table does not follow. See schema.json.</p>`;

  if (version.fields.length === 0) {
    return `<p>This schema lists no properties.</p>${rootNote}`;
  }

  return `${rootNote}<div class="table-wrap">
      <table class="fields">
        <thead>
          <tr><th scope="col">Field</th><th scope="col">Type</th><th scope="col">Required</th><th scope="col">Description</th></tr>
        </thead>
        <tbody>
        ${version.fields.map(renderFieldRow).join('\n        ')}
        </tbody>
      </table>
    </div>`;
}

/**
 * @param {object} version
 * @param {(filePath: string) => string} fileHref
 * @returns {string}
 */
function renderLinks(version, fileHref) {
  const examples = version.examples.length === 0
    ? '<p>No examples.</p>'
    : `<ul>
        ${version.examples.map(examplePath => {
          const name = examplePath.split(/[\\/]/).pop();
          return `<li><a href="${escapeHtml(fileHref(examplePath))}">${escapeHtml(name)}</a></li>`;
        }).join('\n        ')}
      </ul>`;

  return `<p><a href="${escapeHtml(fileHref(version.schemaPath))}">schema.json</a></p>
      ${examples}`;
}

/**
 * The middle pane of a version page.
 * @param {object} version
 * @param {(filePath: string) => string} fileHref
 * @returns {string}
 */
function renderVersionDocs(version, fileHref) {
  const consumers = version.consumers.length === 0
    ? '<dd>none</dd>'
    : version.consumers.map(consumer => `<dd>${escapeHtml(consumer)}</dd>`).join('\n        ');
  const notes = version.notes ? `<p class="notes">${escapeHtml(version.notes)}</p>` : '';
  const description = version.description ? `<p class="lead">${escapeHtml(version.description)}</p>` : '';

  return `<header class="doc-head">
      <p class="crumbs">${escapeHtml(version.domain)} / ${escapeHtml(version.eventName)}</p>
      <h1>${escapeHtml(version.eventName)} <span class="pill">${escapeHtml(version.version)}</span> ${statusTag(version.status)}</h1>
      ${description}
    </header>
    <section aria-labelledby="overview">
      <h2 id="overview">Overview</h2>
      <dl>
        <dt>Status</dt>
        <dd>${escapeHtml(version.status)}</dd>
        <dt>Type</dt>
        <dd><code>${escapeHtml(version.type)}</code></dd>
        <dt>Source</dt>
        <dd><code>${escapeHtml(version.source)}</code></dd>
        <dt>Producer</dt>
        <dd>${escapeHtml(version.owner)}</dd>
        <dt>Consumers</dt>
        ${consumers}${dateRow('Introduced', version.introducedIn)}${dateRow('Deprecated', version.deprecatedAt)}${dateRow('Sunset', version.sunsetDate)}
      </dl>
      ${notes}
    </section>
    <section aria-labelledby="fields">
      <h2 id="fields">Payload fields</h2>
      ${renderFields(version)}
    </section>
    <section aria-labelledby="files">
      <h2 id="files">Files</h2>
      ${renderLinks(version, fileHref)}
    </section>`;
}

/**
 * @param {object} change Entry from diffSchemas
 * @returns {string}
 */
function renderDiffChange(change) {
  const verdict = change.breaking === true
    ? ' <span class="tag breaking">breaking</span>'
    : change.breaking === false ? ' <span class="tag compatible">compatible</span>' : '';
  const details = change.details.length === 0 ? '' : ` (${escapeHtml(change.details.join('; '))})`;
  return `<li class="diff-${change.kind}"><span class="kind">${change.kind}</span> <code>${escapeHtml(change.path)}</code>${details}${verdict}</li>`;
}

/**
 * @param {object} version
 * @returns {string}
 */
function renderDiff(version) {
  if (!version.diff) {
    return '<p>First version of this event.</p>';
  }

  const { compatible, changes } = version.diff;
  const previous = escapeHtml(version.previousVersion);
  const verdicts = {
    true: { className: 'verdict-ok', text: `Backward compatible with ${previous}.` },
    false: { className: 'verdict-breaking', text: `Breaking changes from ${previous}.` },
    null: {
      className: 'verdict-unknown',
      text: `Compatibility with ${previous} is not fully known. The compatibility check covers top-level fields only, so changes without a tag below were not classified.`
    }
  };
  const verdict = verdicts[String(compatible)];
  const list = changes.length === 0
    ? '<p>No field changes.</p>'
    : `<ul class="diff">
        ${changes.map(renderDiffChange).join('\n        ')}
      </ul>`;

  return `<p class="${verdict.className}">${verdict.text}</p>
      ${list}`;
}

/**
 * @param {object} version
 * @param {string} root
 * @returns {string}
 */
function renderVersionSwitcher(version, root) {
  return `<nav class="switcher" aria-label="Versions of ${escapeHtml(version.eventName)}">
        ${version.siblings.map(sibling => {
          const target = { ...version, version: sibling.version };
          const current = sibling.version === version.version ? ' aria-current="page"' : '';
          return `<a class="pill ${statusClass(sibling.status)}" href="${root}${versionPagePath(target)}"${current}>${escapeHtml(sibling.version)} <span class="pill-status">${escapeHtml(sibling.status)}</span></a>`;
        }).join('\n        ')}
      </nav>`;
}

/**
 * What a reader needs besides the snippet to use it. It sits outside the code block, so
 * copying the snippet does not copy it.
 * @param {object} version
 * @returns {string}
 */
function renderConsumerNotes(version) {
  const name = escapeHtml(version.consumerClassName);
  return `<div class="prereq">
        <h4>Prerequisites and registration</h4>
        <ul>
          <li>Reference the <code>EventContracts</code> package and <code>MassTransit</code>.</li>
          <li>Turn on implicit usings, or add <code>using System.Threading.Tasks;</code>.</li>
          <li>Register it in your bus setup: <code>x.AddConsumer&lt;${name}&gt;();</code> inside <code>AddMassTransit</code>.</li>
          <li>The snippet handles this version only. <code>npm run generate-consumers</code> writes one class per event that handles every version a service consumes.</li>
        </ul>
      </div>`;
}

/**
 * Tab panels of the right pane.
 * @param {object} version
 * @returns {{ id: string, label: string, html: string }[]}
 */
function examplePanels(version) {
  const panels = [];
  const many = version.envelopeExamples.length > 1;

  version.envelopeExamples.forEach((example, index) => {
    panels.push({
      id: `envelope-${index}`,
      label: many ? `Envelope: ${example.name}` : 'Envelope',
      html: `<p class="hint">The payload from <code>${escapeHtml(example.name)}</code> under <code>data</code>, with the CloudEvents attributes around it.</p>
      ${codeBlock(example.envelope, 'json', `envelope of ${example.name}`)}`
    });
  });

  if (version.envelopeExamples.length > 0) {
    panels.push({
      id: 'headers',
      label: 'Headers',
      html: `<p class="hint">These are CloudEvents-style headers on MassTransit's own envelope, next to the event payload. They are not a CloudEvents binary-mode message.</p>
      ${codeBlock(version.envelopeExamples[0].headers, 'headers', 'message headers')}`
    });
  }

  panels.push({
    id: 'contract',
    label: 'C# contract',
    html: `<p class="hint">Generated into the EventContracts package.</p>
      ${codeBlock(version.contractCode, 'csharp', 'C# contract')}`
  });
  panels.push({
    id: 'consumer',
    label: 'C# consumer',
    html: `<p class="hint">A MassTransit consumer for this version.</p>
      ${codeBlock(version.consumerCode, 'csharp', 'C# consumer')}
      ${renderConsumerNotes(version)}`
  });

  return panels;
}

/**
 * The right pane of a version page.
 * @param {object} version
 * @param {string} root
 * @returns {string}
 */
function renderVersionExamples(version, root) {
  const panels = examplePanels(version);
  const tabs = panels.map((panel, index) => {
    return `<button type="button" role="tab" id="tab-${panel.id}" aria-controls="panel-${panel.id}" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}">${escapeHtml(panel.label)}</button>`;
  }).join('\n        ');
  const bodies = panels.map((panel, index) => {
    return `<section role="tabpanel" class="tabpanel" id="panel-${panel.id}" aria-labelledby="tab-${panel.id}"${index === 0 ? ' data-default' : ''}>
      <h3>${escapeHtml(panel.label)}</h3>
      ${panel.html}
    </section>`;
  }).join('\n    ');

  return `<section aria-labelledby="versions-heading">
      <h2 id="versions-heading">Versions</h2>
      ${renderVersionSwitcher(version, root)}
    </section>
    <section class="tabs-group" aria-label="Examples">
      <div class="tablist" role="tablist" aria-label="Examples">
        ${tabs}
      </div>
    ${bodies}
    </section>
    <section aria-labelledby="changes-heading">
      <h2 id="changes-heading">${version.diff ? `Changes from ${escapeHtml(version.previousVersion)}` : 'Changes'}</h2>
      ${renderDiff(version)}
    </section>`;
}

/**
 * @param {object[]} domains
 * @param {string} root
 * @param {object|null} current
 * @returns {string}
 */
function renderNav(domains, root, current) {
  const body = domains.map(domain => {
    const events = domain.events.map(event => {
      const search = [
        event.domain,
        event.eventName,
        ...event.versions.flatMap(version => [version.owner, version.status, ...version.consumers, ...version.fields.map(row => row.path)])
      ].join(' ').toLowerCase();
      const versions = event.versions.map(version => {
        const isCurrent = current
          && current.domain === version.domain
          && current.eventName === version.eventName
          && current.version === version.version;
        return `<a class="pill ${statusClass(version.status)}" href="${root}${versionPagePath(version)}"${isCurrent ? ' aria-current="page"' : ''}>${escapeHtml(version.version)} <span class="pill-status">${escapeHtml(version.status)}</span></a>`;
      }).join('\n            ');
      return `<li class="nav-event" data-search="${escapeHtml(search)}">
          <span class="nav-event-name">${escapeHtml(event.eventName)}</span>
          <span class="nav-versions">
            ${versions}
          </span>
        </li>`;
    }).join('\n        ');
    return `<details class="nav-domain" open>
        <summary>${escapeHtml(domain.domain)}</summary>
        <ul>
        ${events}
        </ul>
      </details>`;
  }).join('\n      ');

  return `<nav class="nav" aria-label="Events">
      <div class="nav-head">
        <a class="brand" href="${root}index.html">${SITE_NAME}</a>
        <button type="button" class="theme-toggle" aria-label="Switch between light and dark theme">Theme</button>
      </div>
      <label class="visually-hidden" for="nav-search">Search events and fields</label>
      <input type="search" id="nav-search" placeholder="Search events and fields" autocomplete="off">
      <div class="nav-tree">
      ${body}
      </div>
      <p class="nav-empty" hidden>No events match.</p>
    </nav>`;
}

/**
 * Landing page: every event and its latest version.
 * @param {object[]} domains
 * @param {string} root
 * @returns {string}
 */
function renderOverviewDocs(domains, root) {
  const rows = domains.flatMap(domain => domain.events.map(event => {
    const latest = event.versions[event.versions.length - 1];
    const versions = event.versions
      .map(version => `<a class="pill ${statusClass(version.status)}" href="${root}${versionPagePath(version)}">${escapeHtml(version.version)} <span class="pill-status">${escapeHtml(version.status)}</span></a>`)
      .join(' ');
    return `<tr>
          <td>${escapeHtml(event.domain)}</td>
          <td><a href="${root}${versionPagePath(latest)}">${escapeHtml(event.eventName)}</a></td>
          <td>${versions}</td>
          <td>${escapeHtml(latest.owner)}</td>
        </tr>`;
  }));

  return `<header class="doc-head">
      <h1>${SITE_NAME}</h1>
      <p class="lead">Every published version is listed, including deprecated, sunset, and retired versions.</p>
    </header>
    <section aria-labelledby="events-heading">
      <h2 id="events-heading">Events</h2>
      <div class="table-wrap">
        <table class="fields">
          <thead>
            <tr><th scope="col">Domain</th><th scope="col">Event</th><th scope="col">Versions</th><th scope="col">Producer</th></tr>
          </thead>
          <tbody>
          ${rows.join('\n          ')}
          </tbody>
        </table>
      </div>
    </section>`;
}

/**
 * @param {string} envelopeUrl Link to the envelope convention
 * @returns {string}
 */
function renderOverviewExamples(envelopeUrl) {
  return `<section aria-labelledby="envelope-heading">
      <h2 id="envelope-heading">The envelope</h2>
      <p>Every event carries CloudEvents attributes next to its payload: <code>specversion</code>, <code>id</code>, <code>source</code>, <code>type</code>, <code>time</code>, <code>datacontenttype</code>, and the <code>correlationid</code> and <code>traceparent</code> extensions.</p>
      <p>Each event page shows its example payload inside the envelope, the same attributes as message headers, and the C# a producer and a consumer use.</p>
      <p><a href="${escapeHtml(envelopeUrl)}">Envelope convention</a></p>
    </section>`;
}

/**
 * Map from the old single-page anchors to the new pages, for links that were already shared.
 * @param {object[]} domains
 * @returns {Record<string, string>}
 */
function legacyAnchors(domains) {
  const anchors = {};
  domains.forEach(domain => domain.events.forEach(event => event.versions.forEach(version => {
    const id = `${version.domain}-${version.eventName}-${version.version}`.replace(/[^A-Za-z0-9-]/g, '');
    anchors[id] = versionPagePath(version);
  })));
  return anchors;
}

/**
 * @param {{
 *   title: string, root: string, domains: object[], current: object|null,
 *   docs: string, examples: string, anchors?: Record<string, string>
 * }} page
 * @returns {string}
 */
function renderShell(page) {
  const redirects = page.anchors ? ` data-redirects="${escapeHtml(JSON.stringify(page.anchors))}"` : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(page.title)}</title>
  <script>(function () { try { var t = localStorage.getItem('catalog-theme'); if (t) { document.documentElement.setAttribute('data-theme', t); } } catch (e) {} document.documentElement.classList.add('js'); })();</script>
  <link rel="stylesheet" href="${page.root}catalog.css">
  <script src="${page.root}catalog.js" defer></script>
</head>
<body${redirects}>
  <div class="layout">
    ${renderNav(page.domains, page.root, page.current)}
    <main class="docs">
    ${page.docs}
    </main>
    <aside class="examples" aria-label="Examples">
    ${page.examples}
    </aside>
  </div>
</body>
</html>
`;
}

/**
 * @param {object[]} domains
 * @param {{ fileHref: (filePath: string) => string, envelopeUrl: string }} options
 * @returns {{ path: string, html: string }[]} Pages, with paths relative to the site root
 */
function renderSite(domains, options) {
  const pages = [{
    path: 'index.html',
    html: renderShell({
      title: SITE_NAME,
      root: '',
      domains,
      current: null,
      docs: renderOverviewDocs(domains, ''),
      examples: renderOverviewExamples(options.envelopeUrl),
      anchors: legacyAnchors(domains)
    })
  }];

  domains.forEach(domain => domain.events.forEach(event => event.versions.forEach(version => {
    const root = '../'.repeat(VERSION_DEPTH);
    pages.push({
      path: decodeURIComponent(versionPagePath(version)),
      html: renderShell({
        title: `${version.eventName} ${version.version} - ${SITE_NAME}`,
        root,
        domains,
        current: version,
        docs: renderVersionDocs(version, options.fileHref),
        examples: renderVersionExamples(version, root)
      })
    });
  })));

  return pages;
}

module.exports = {
  renderSite,
  versionPagePath
};
