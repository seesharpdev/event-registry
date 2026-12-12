/**
 * Field table for one event schema.
 *
 * Walks the properties of a JSON Schema and returns one row per field, with nested objects
 * and array items flattened into paths such as `items[].productId`.
 */

/** Keywords the walker does not follow. A schema that uses one gets a "see schema.json" note. */
const UNSUPPORTED_KEYWORDS = [
  '$ref',
  'oneOf',
  'anyOf',
  'allOf',
  'not',
  'if',
  'then',
  'else',
  'patternProperties',
  'prefixItems',
  'dependentSchemas'
];

/** Validation keywords shown as a constraint, in display order. */
const CONSTRAINT_KEYWORDS = [
  'const',
  'minimum',
  'exclusiveMinimum',
  'maximum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
  'default'
];

/**
 * @param {unknown} value
 * @returns {string}
 */
function formatValue(value) {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * @param {object} definition
 * @returns {string}
 */
function typeLabel(definition) {
  const types = Array.isArray(definition.type) ? definition.type : [definition.type];
  const label = types.filter(Boolean).join(' | ');
  if (label) {
    return label;
  }
  return 'const' in definition || 'enum' in definition ? 'value' : 'any';
}

/**
 * @param {object} definition
 * @returns {string[]}
 */
function constraintsOf(definition) {
  return CONSTRAINT_KEYWORDS
    .filter(keyword => keyword in definition)
    .map(keyword => `${keyword}: ${formatValue(definition[keyword])}`);
}

/**
 * @param {object} definition
 * @returns {boolean}
 */
function usesUnsupportedKeyword(definition) {
  const object = definition && typeof definition === 'object' && !Array.isArray(definition);
  if (!object) {
    return true;
  }
  if (UNSUPPORTED_KEYWORDS.some(keyword => keyword in definition)) {
    return true;
  }
  // additionalProperties: {schema} adds fields the table cannot name.
  return typeof definition.additionalProperties === 'object' && definition.additionalProperties !== null;
}

/**
 * @param {object} definition
 * @param {string} path
 * @param {boolean} required
 * @param {object[]} rows
 */
function addRow(definition, path, required, rows) {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
    // A boolean schema (true or false) or a malformed definition: nothing to describe.
    rows.push({
      path,
      type: 'any',
      format: '',
      required,
      description: '',
      constraints: [],
      enumValues: [],
      unsupported: true
    });
    return;
  }

  const row = {
    path,
    type: typeLabel(definition),
    format: typeof definition.format === 'string' ? definition.format : '',
    required,
    description: typeof definition.description === 'string' ? definition.description : '',
    constraints: constraintsOf(definition),
    enumValues: Array.isArray(definition.enum) ? definition.enum.map(formatValue) : [],
    unsupported: usesUnsupportedKeyword(definition)
  };
  rows.push(row);

  // An unsupported keyword flags the row but does not stop the walk: the properties and the
  // items that the schema does list are still shown, and the row's note says the list may be
  // incomplete.
  const isArray = Array.isArray(definition.type) ? definition.type.includes('array') : definition.type === 'array';
  if (isArray && definition.items && typeof definition.items === 'object') {
    row.type = `array<${typeLabel(definition.items)}>`;
    row.itemFormat = typeof definition.items.format === 'string' ? definition.items.format : '';
    // Flag the row even when the items also list properties, which are still walked.
    const itemsUnsupported = usesUnsupportedKeyword(definition.items);
    if (itemsUnsupported) {
      row.unsupported = true;
    }
    if (definition.items.properties) {
      walkProperties(definition.items, `${path}[]`, rows);
    } else if (!itemsUnsupported) {
      row.constraints.push(...constraintsOf(definition.items).map(text => `items ${text}`));
      if (Array.isArray(definition.items.enum)) {
        row.enumValues = definition.items.enum.map(formatValue);
      }
    }
    return;
  }

  if (definition.properties) {
    walkProperties(definition, path, rows);
  }
}

/**
 * @param {object} definition Object schema
 * @param {string} prefix
 * @param {object[]} rows
 */
function walkProperties(definition, prefix, rows) {
  const required = new Set(Array.isArray(definition.required) ? definition.required : []);
  for (const [name, child] of Object.entries(definition.properties || {})) {
    const path = prefix ? `${prefix}.${name}` : name;
    addRow(child, path, required.has(name), rows);
  }
}

/**
 * One row per field of the payload, parents before their children.
 * @param {object} schema Parsed schema.json
 * @returns {{
 *   path: string, type: string, format: string, required: boolean, description: string,
 *   constraints: string[], enumValues: string[], unsupported: boolean
 * }[]}
 */
function describeSchemaFields(schema) {
  const rows = [];
  walkProperties(schema, '', rows);
  return rows;
}

/**
 * Keywords on the root schema that the field table cannot show.
 * @param {object} schema
 * @returns {string[]}
 */
function unsupportedRootKeywords(schema) {
  return UNSUPPORTED_KEYWORDS.filter(keyword => keyword in schema);
}

module.exports = {
  describeSchemaFields,
  unsupportedRootKeywords
};
