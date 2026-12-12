const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, 'assets', 'catalog.js'), 'utf8');

/**
 * Run the catalog script against a page that has only the redirect map and a hash.
 * @param {string} hash
 * @param {string|null} redirects JSON text of data-redirects
 * @returns {string[]} Targets the script replaced the location with
 */
function visit(hash, redirects) {
  const replaced = [];
  const document = {
    documentElement: { getAttribute: () => null, setAttribute() {} },
    body: { getAttribute: name => (name === 'data-redirects' ? redirects : null) },
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener() {}
  };
  const window = {
    location: { hash, replace: target => replaced.push(target) },
    matchMedia: () => ({ matches: false })
  };

  vm.runInNewContext(source, { window, document, navigator: {}, localStorage: {}, setTimeout });
  return replaced;
}

const redirects = JSON.stringify({ 'orders-OrderCreated-v2': 'orders/OrderCreated/v2/index.html' });

test('an old anchor goes to the page of that version', () => {
  expect(visit('#orders-OrderCreated-v2', redirects)).toEqual(['orders/OrderCreated/v2/index.html']);
});

test('an anchor that is not in the map goes nowhere', () => {
  expect(visit('#orders-Unknown-v1', redirects)).toEqual([]);
  expect(visit('', redirects)).toEqual([]);
  expect(visit('#orders-OrderCreated-v2', null)).toEqual([]);
});

test('names inherited from Object do not resolve as anchors', () => {
  for (const hash of ['#constructor', '#toString', '#hasOwnProperty', '#__proto__', '#valueOf']) {
    expect({ hash, replaced: visit(hash, redirects) }).toEqual({ hash, replaced: [] });
  }
});

test('a broken map leaves the page as it is', () => {
  expect(visit('#orders-OrderCreated-v2', '{not json')).toEqual([]);
});
