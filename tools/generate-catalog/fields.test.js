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

test.each([
  ['oneOf', [{ required: ['city'] }]],
  ['anyOf', [{ required: ['city'] }, { required: ['zip'] }]],
  ['allOf', [{ type: 'object' }]],
  ['not', { required: ['note'] }]
])('an object with properties and %s is flagged, and its child fields are listed', (keyword, value) => {
  const rows = describeSchemaFields({
    properties: {
      id: { type: 'string' },
      shipping: {
        type: 'object',
        properties: {
          city: { type: 'string' },
          zip: { type: 'string', pattern: '^[0-9]{5}$' },
          note: { type: 'string' },
          geo: {
            type: 'object',
            properties: { lat: { type: 'number' }, lon: { type: 'number' } },
            required: ['lat']
          }
        },
        required: ['city', 'zip'],
        [keyword]: value
      }
    },
    required: ['id']
  });
  const byPath = Object.fromEntries(rows.map(row => [row.path, row]));

  expect(rows.map(row => row.path)).toEqual([
    'id',
    'shipping',
    'shipping.city',
    'shipping.zip',
    'shipping.note',
    'shipping.geo',
    'shipping.geo.lat',
    'shipping.geo.lon'
  ]);
  expect(byPath.shipping).toMatchObject({ type: 'object', required: false, unsupported: true });
  expect(byPath.id.unsupported).toBe(false);

  // Each child keeps the required flag from the object that lists it, and is not itself flagged.
  expect(byPath['shipping.city']).toMatchObject({ required: true, unsupported: false });
  expect(byPath['shipping.zip']).toMatchObject({ required: true, unsupported: false, constraints: ['pattern: ^[0-9]{5}$'] });
  expect(byPath['shipping.note']).toMatchObject({ required: false, unsupported: false });
  expect(byPath['shipping.geo.lat']).toMatchObject({ required: true, unsupported: false });
  expect(byPath['shipping.geo.lon']).toMatchObject({ required: false, unsupported: false });
});

test('an object that is required and flagged keeps both flags, and children keep their own', () => {
  const rows = describeSchemaFields({
    properties: {
      payment: {
        type: 'object',
        oneOf: [{ required: ['card'] }, { required: ['iban'] }],
        properties: { card: { type: 'string' }, iban: { type: 'string' } }
      }
    },
    required: ['payment']
  });

  expect(rows.map(row => [row.path, row.required, row.unsupported])).toEqual([
    ['payment', true, true],
    ['payment.card', false, false],
    ['payment.iban', false, false]
  ]);
});

test('an object that uses an unsupported keyword without properties is flagged and has no children', () => {
  const rows = describeSchemaFields({
    properties: { either: { type: 'object', oneOf: [{ required: ['a'] }] } }
  });

  expect(rows).toHaveLength(1);
  expect(rows[0].unsupported).toBe(true);
});

test('an array field with an unsupported keyword still lists its items', () => {
  const rows = describeSchemaFields({
    properties: {
      parts: {
        type: 'array',
        anyOf: [{ minItems: 1 }, { maxItems: 0 }],
        items: { type: 'object', properties: { sku: { type: 'string' } }, required: ['sku'] }
      }
    }
  });

  expect(rows.map(row => [row.path, row.required, row.unsupported])).toEqual([
    ['parts', false, true],
    ['parts[].sku', true, false]
  ]);
});

test('a boolean schema is flagged and does not stop the walk', () => {
  const rows = describeSchemaFields({
    properties: { anything: true, nothing: false, id: { type: 'string' } },
    required: ['id']
  });

  expect(rows.map(row => [row.path, row.type, row.unsupported])).toEqual([
    ['anything', 'any', true],
    ['nothing', 'any', true],
    ['id', 'string', false]
  ]);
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
