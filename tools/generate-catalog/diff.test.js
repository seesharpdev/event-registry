const { diffSchemas } = require('./diff');

const base = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    total: { type: 'number', minimum: 0 },
    status: { type: 'string', enum: ['open', 'closed'] }
  },
  required: ['id', 'total']
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test('an added optional field is compatible, and its children are not listed again', () => {
  const next = clone(base);
  next.properties.address = {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city']
  };

  const diff = diffSchemas(base, next, 'x');

  expect(diff.compatible).toBe(true);
  expect(diff.changes).toEqual([
    { path: 'address', kind: 'added', details: ['optional'], breaking: false }
  ]);
});

test('a removed required field is breaking', () => {
  const next = clone(base);
  delete next.properties.total;
  next.required = ['id'];

  const diff = diffSchemas(base, next, 'x');

  expect(diff.compatible).toBe(false);
  expect(diff.changes).toContainEqual({ path: 'total', kind: 'removed', details: [], breaking: true });
});

test('changed attributes are described', () => {
  const next = clone(base);
  next.properties.total.type = 'integer';
  next.properties.status.enum = ['open', 'closed', 'void'];

  const diff = diffSchemas(base, next, 'x');
  const total = diff.changes.find(change => change.path === 'total');
  const status = diff.changes.find(change => change.path === 'status');

  expect(diff.compatible).toBe(false);
  expect(total).toMatchObject({ kind: 'changed', breaking: true });
  expect(total.details).toContain('type number → integer');
  expect(status.details).toEqual(['enum added void']);
  expect(status.breaking).toBe(false);
});

test('a nested change has no verdict, and the diff is not reported as compatible', () => {
  const before = { properties: { a: { type: 'object', properties: { b: { type: 'string' } } } } };
  const after = { properties: { a: { type: 'object', properties: { b: { type: 'integer' } } } } };

  const diff = diffSchemas(before, after, 'x');

  expect(diff.changes).toEqual([
    { path: 'a.b', kind: 'changed', details: ['type string → integer'], breaking: null }
  ]);
  expect(diff.compatible).toBeNull();
});

test('a new required nested field is unknown, not compatible', () => {
  const before = {
    properties: { a: { type: 'object', properties: { b: { type: 'string' } }, required: ['b'] } },
    required: ['a']
  };
  const after = {
    properties: {
      a: { type: 'object', properties: { b: { type: 'string' }, c: { type: 'string' } }, required: ['b', 'c'] }
    },
    required: ['a']
  };

  const diff = diffSchemas(before, after, 'x');

  expect(diff.changes).toEqual([
    { path: 'a.c', kind: 'added', details: ['required'], breaking: null }
  ]);
  expect(diff.compatible).toBeNull();
});

test('a breaking top-level change wins over an unclassified nested one', () => {
  const before = {
    properties: { id: { type: 'string' }, a: { type: 'object', properties: { b: { type: 'string' } } } },
    required: ['id']
  };
  const after = {
    properties: { a: { type: 'object', properties: { b: { type: 'integer' } } } },
    required: []
  };

  const diff = diffSchemas(before, after, 'x');

  expect(diff.changes.map(change => change.breaking)).toContain(null);
  expect(diff.compatible).toBe(false);
});

test('a nested change next to classified compatible changes is still unknown', () => {
  const before = { properties: { a: { type: 'object', properties: { b: { type: 'string' } } } } };
  const after = {
    properties: {
      a: { type: 'object', properties: { b: { type: 'integer' } } },
      extra: { type: 'string' }
    }
  };

  const diff = diffSchemas(before, after, 'x');

  expect(diff.changes.find(change => change.path === 'extra').breaking).toBe(false);
  expect(diff.compatible).toBeNull();
});

test('identical schemas have no changes', () => {
  expect(diffSchemas(base, clone(base), 'x')).toEqual({ compatible: true, changes: [] });
});
