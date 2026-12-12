const { describeSchemaFields, unsupportedRootKeywords } = require('./fields');

test('nested objects and array items become paths, and required is per object', () => {
  const rows = describeSchemaFields({
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid', description: 'Id.' },
      items: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: { sku: { type: 'string' }, qty: { type: 'integer', minimum: 1 } },
          required: ['sku']
        }
      },
      address: {
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city']
      }
    },
    required: ['id', 'items']
  });

  expect(rows.map(row => [row.path, row.required])).toEqual([
    ['id', true],
    ['items', true],
    ['items[].sku', true],
    ['items[].qty', false],
    ['address', false],
    ['address.city', true]
  ]);
  expect(rows[0]).toMatchObject({ type: 'string', format: 'uuid', description: 'Id.' });
  expect(rows[1].type).toBe('array<object>');
  expect(rows[1].constraints).toEqual(['minItems: 1']);
  expect(rows[3].constraints).toEqual(['minimum: 1']);
});

test('enum values, constraints and type unions are shown', () => {
  const [status, code, maybe] = describeSchemaFields({
    properties: {
      status: { type: 'string', enum: ['a', 'b'] },
      code: { type: 'string', pattern: '^[A-Z]{3}$', minLength: 3, maxLength: 3 },
      maybe: { type: ['string', 'null'] }
    }
  });

  expect(status.enumValues).toEqual(['a', 'b']);
  expect(code.constraints).toEqual(['minLength: 3', 'maxLength: 3', 'pattern: ^[A-Z]{3}$']);
  expect(maybe.type).toBe('string | null');
});

test('keywords the walker does not follow are marked', () => {
  const [either, ref, open] = describeSchemaFields({
    properties: {
      either: { oneOf: [{ type: 'string' }, { type: 'integer' }] },
      ref: { $ref: '#/$defs/x' },
      open: { type: 'object', additionalProperties: { type: 'string' } }
    }
  });

  expect(either.unsupported).toBe(true);
  expect(ref.unsupported).toBe(true);
  expect(open.unsupported).toBe(true);
  expect(unsupportedRootKeywords({ allOf: [], properties: {} })).toEqual(['allOf']);
});

test('array items with properties and an unsupported keyword are flagged, and still walked', () => {
  const rows = describeSchemaFields({
    properties: {
      parts: {
        type: 'array',
        items: {
          type: 'object',
          properties: { sku: { type: 'string' } },
          oneOf: [{ required: ['sku'] }]
        }
      },
      plain: {
        type: 'array',
        items: { type: 'object', properties: { sku: { type: 'string' } } }
      }
    }
  });
  const byPath = Object.fromEntries(rows.map(row => [row.path, row]));

  expect(byPath.parts.unsupported).toBe(true);
  expect(byPath['parts[].sku']).toBeDefined();
  expect(byPath.plain.unsupported).toBe(false);
});

test('array items that use an unsupported keyword without properties are flagged', () => {
  const [row] = describeSchemaFields({
    properties: { tags: { type: 'array', items: { $ref: '#/$defs/tag' } } }
  });

  expect(row.unsupported).toBe(true);
});

test('a schema without properties has no rows', () => {
  expect(describeSchemaFields({ type: 'object' })).toEqual([]);
});
