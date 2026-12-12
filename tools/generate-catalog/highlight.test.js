const { highlight } = require('./highlight');

test('JSON keys, strings, numbers and keywords get their own classes', () => {
  const html = highlight('{"a": "b", "n": -1.5e2, "ok": true, "x": null}', 'json');

  expect(html).toContain('<span class="tok-key">&quot;a&quot;</span>');
  expect(html).toContain('<span class="tok-string">&quot;b&quot;</span>');
  expect(html).toContain('<span class="tok-number">-1.5e2</span>');
  expect(html).toContain('<span class="tok-keyword">true</span>');
  expect(html).toContain('<span class="tok-keyword">null</span>');
});

test('C# comments, strings, keywords and known types are marked', () => {
  const html = highlight('public record A(Guid Id); // note\nvar s = "x";', 'csharp');

  expect(html).toContain('<span class="tok-keyword">public</span>');
  expect(html).toContain('<span class="tok-type">Guid</span>');
  expect(html).toContain('<span class="tok-comment">// note</span>');
  expect(html).toContain('<span class="tok-string">&quot;x&quot;</span>');
});

test('source text is escaped in every language, and line endings are LF', () => {
  expect(highlight('<script>"&"</script>', 'json')).not.toContain('<script>');
  expect(highlight('/// <summary>x</summary>', 'csharp')).toContain('&lt;summary&gt;');
  expect(highlight('a: <b>', 'headers')).toContain('&lt;b&gt;');
  expect(highlight('<i>', 'text')).toBe('&lt;i&gt;');
  expect(highlight('a\r\nb', 'text')).toBe('a\nb');
});

test('header lines split at the first colon and space', () => {
  const html = highlight('cloudEvents_time: 2026-03-05T22:15:31Z', 'headers');

  expect(html).toBe('<span class="tok-key">cloudEvents_time</span>: <span class="tok-string">2026-03-05T22:15:31Z</span>');
});
