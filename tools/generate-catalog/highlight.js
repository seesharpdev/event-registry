/**
 * Build-time syntax highlighting for the catalog.
 *
 * Small on purpose: it covers the JSON, C# and header text the catalog prints, and it ships no
 * script to the browser. Every piece of source text is HTML-escaped; only the spans are markup.
 */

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
 * @param {string} text
 * @param {RegExp} pattern Global regex. Every match is passed to classify.
 * @param {(match: RegExpExecArray) => string|null} classify Token class, or null to leave plain.
 * @returns {string}
 */
function tokenize(text, pattern, classify) {
  let html = '';
  let last = 0;
  pattern.lastIndex = 0;
  let match = pattern.exec(text);

  while (match) {
    if (match[0].length === 0) {
      pattern.lastIndex += 1;
    } else {
      const tokenClass = classify(match);
      html += escapeHtml(text.slice(last, match.index));
      html += tokenClass
        ? `<span class="${tokenClass}">${escapeHtml(match[0])}</span>`
        : escapeHtml(match[0]);
      last = match.index + match[0].length;
    }
    match = pattern.exec(text);
  }

  return html + escapeHtml(text.slice(last));
}

/**
 * @param {string} json
 * @returns {string}
 */
function highlightJson(json) {
  const pattern = /(?<key>"(?:[^"\\\n]|\\.)*")(?=\s*:)|(?<string>"(?:[^"\\\n]|\\.)*")|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g;
  return tokenize(json, pattern, match => {
    if (match.groups.key) {
      return 'tok-key';
    }
    if (match.groups.string) {
      return 'tok-string';
    }
    return /^(true|false|null)$/.test(match[0]) ? 'tok-keyword' : 'tok-number';
  });
}

const CSHARP_KEYWORDS = new Set([
  'namespace', 'using', 'public', 'private', 'internal', 'protected', 'record', 'class', 'sealed',
  'static', 'return', 'await', 'async', 'new', 'var', 'null', 'true', 'false', 'this'
]);

const CSHARP_TYPES = new Set([
  'string', 'int', 'long', 'decimal', 'double', 'bool', 'object', 'void',
  'Guid', 'DateTimeOffset', 'DateTime', 'List', 'Task', 'IConsumer', 'ConsumeContext',
  'EventTypeAttribute', 'CloudEventsHeaders', 'Dictionary', 'IReadOnlyList'
]);

/**
 * @param {string} code
 * @returns {string}
 */
function highlightCSharp(code) {
  const pattern = /\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b/g;
  return tokenize(code, pattern, match => {
    const token = match[0];
    if (token.startsWith('//')) {
      return 'tok-comment';
    }
    if (token.startsWith('"')) {
      return 'tok-string';
    }
    if (/^\d/.test(token)) {
      return 'tok-number';
    }
    if (CSHARP_KEYWORDS.has(token)) {
      return 'tok-keyword';
    }
    return CSHARP_TYPES.has(token) ? 'tok-type' : null;
  });
}

/**
 * Lines of `name: value`, as message headers are written.
 * @param {string} text
 * @returns {string}
 */
function highlightHeaders(text) {
  return text.split('\n').map(line => {
    const separator = line.indexOf(': ');
    if (separator < 0) {
      return escapeHtml(line);
    }
    return `<span class="tok-key">${escapeHtml(line.slice(0, separator))}</span>: `
      + `<span class="tok-string">${escapeHtml(line.slice(separator + 2))}</span>`;
  }).join('\n');
}

const HIGHLIGHTERS = {
  json: highlightJson,
  csharp: highlightCSharp,
  headers: highlightHeaders
};

/**
 * Escaped, highlighted HTML for a code block body.
 * @param {string} text
 * @param {'json'|'csharp'|'headers'|'text'} language
 * @returns {string}
 */
function highlight(text, language) {
  const normalized = String(text).replace(/\r\n?/g, '\n');
  const highlighter = HIGHLIGHTERS[language];
  return highlighter ? highlighter(normalized) : escapeHtml(normalized);
}

module.exports = {
  escapeHtml,
  highlight
};
