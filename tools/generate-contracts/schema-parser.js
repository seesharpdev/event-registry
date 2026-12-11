/**
 * Schema Parser - Parse JSON Schema into contract definition
 */

const {
  mapJsonTypeToCSharp,
  toCSharpPropertyName,
  toCSharpClassName,
  toCSharpNamespace,
  determineUsings,
  extractNestedClass,
  extractEnum
} = require('./type-mapper');
const { DEFAULT_NAMESPACE } = require('./defaults');
const { eventTypeFor } = require('../validate-schema-helpers');

/**
 * Parse JSON Schema into a contract definition ready for templating
 * @param {object} schema - JSON Schema object
 * @param {string} domain - Domain name (e.g., 'orders')
 * @param {object} options - Additional options
 * @returns {object} Contract definition for template engine
 */
function parseSchema(schema, domain, options = {}) {
  const baseNamespace = options.namespace || DEFAULT_NAMESPACE;
  const className = toCSharpClassName(schema.title);
  const version = options.eventVersion;
  if (!version) {
    throw new Error(
      'eventVersion is required so each schema version gets its own namespace'
    );
  }
  const namespace = toCSharpNamespace(domain, baseNamespace, version);
  
  const required = new Set(schema.required || []);
  const properties = [];
  const nestedClasses = [];
  const enums = [];
  
  // Helper to generate unique nested type names
  const makeNestedTypeName = (propName) => {
    return `${className}${toCSharpPropertyName(propName)}`;
  };
  
  // Process each property
  for (const [propName, propDef] of Object.entries(schema.properties || {})) {
    const isRequired = required.has(propName);
    const csharpName = toCSharpPropertyName(propName);
    
    // Check for enum
    if (propDef.enum) {
      const enumDef = extractEnum(propDef, propName);
      enumDef.enumName = `${className}${toCSharpPropertyName(propName)}`; // Prefix with parent class name
      enums.push(enumDef);
      
      const enumType = isRequired ? enumDef.enumName : `${enumDef.enumName}?`;
      properties.push({
        name: csharpName,
        jsonName: propName,
        type: enumType,
        description: propDef.description || '',
        isRequired: isRequired
      });
      continue;
    }
    
    // Check for nested object
    if (propDef.type === 'object' && propDef.properties) {
      const nestedTypeName = makeNestedTypeName(propName);
      const nestedClass = extractNestedClass(propDef, propName);
      nestedClass.className = nestedTypeName; // Override with prefixed name
      
      // Recursively handle nested objects and enums in nested class
      const nestedEnums = [];
      const deeperNestedClasses = [];
      
      nestedClass.properties.forEach(nestedProp => {
        if (nestedProp.rawProperty.enum) {
          const nestedEnum = extractEnum(nestedProp.rawProperty, nestedProp.jsonName);
          nestedEnum.enumName = `${nestedTypeName}${toCSharpPropertyName(nestedProp.jsonName)}`;
          nestedEnums.push(nestedEnum);
          // Update type reference
          const idx = nestedClass.properties.findIndex(p => p.jsonName === nestedProp.jsonName);
          if (idx !== -1) {
            nestedClass.properties[idx].type = nestedProp.isRequired 
              ? nestedEnum.enumName 
              : `${nestedEnum.enumName}?`;
          }
        }
        
        if (nestedProp.rawProperty.type === 'object' && nestedProp.rawProperty.properties) {
          const deeperNested = extractNestedClass(nestedProp.rawProperty, nestedProp.jsonName);
          deeperNested.className = `${nestedTypeName}${toCSharpPropertyName(nestedProp.jsonName)}`;
          deeperNestedClasses.push(deeperNested);
        }
      });
      
      nestedClass.enums = nestedEnums;
      nestedClass.nestedClasses = deeperNestedClasses;
      nestedClasses.push(nestedClass);
      
      const nestedType = isRequired ? nestedTypeName : `${nestedTypeName}?`;
      properties.push({
        name: csharpName,
        jsonName: propName,
        type: nestedType,
        description: propDef.description || '',
        isRequired: isRequired
      });
      continue;
    }
    
    // Check for array of objects
    if (propDef.type === 'array' && propDef.items) {
      const items = propDef.items;
      
      if (items.type === 'object' && items.properties) {
        // Array of nested objects
        const singularName = propName.replace(/s$/, ''); // Simple singularize
        const nestedTypeName = makeNestedTypeName(singularName);
        const nestedClass = extractNestedClass(items, singularName);
        nestedClass.className = nestedTypeName; // Override with prefixed name
        
        // Handle enums in array items
        const nestedEnums = [];
        nestedClass.properties.forEach(nestedProp => {
          if (nestedProp.rawProperty.enum) {
            const nestedEnum = extractEnum(nestedProp.rawProperty, nestedProp.jsonName);
            nestedEnum.enumName = `${nestedTypeName}${toCSharpPropertyName(nestedProp.jsonName)}`;
            nestedEnums.push(nestedEnum);
            // Update type reference
            const idx = nestedClass.properties.findIndex(p => p.jsonName === nestedProp.jsonName);
            if (idx !== -1) {
              nestedClass.properties[idx].type = nestedProp.isRequired 
                ? nestedEnum.enumName 
                : `${nestedEnum.enumName}?`;
            }
          }
        });
        
        nestedClass.enums = nestedEnums;
        nestedClasses.push(nestedClass);
        
        const listType = `List<${nestedClass.className}>`;
        properties.push({
          name: csharpName,
          jsonName: propName,
          type: isRequired ? listType : `${listType}?`,
          description: propDef.description || '',
          isRequired: isRequired
        });
        continue;
      }
    }
    
    // Standard type mapping
    const csharpType = mapJsonTypeToCSharp(propDef, isRequired);
    properties.push({
      name: csharpName,
      jsonName: propName,
      type: csharpType,
      description: propDef.description || '',
      isRequired: isRequired
    });
  }
  
  // Determine required usings
  const usings = determineUsings(properties);
  
  return {
    namespace: namespace,
    className: className,
    domain: domain,
    version: version,
    // CloudEvents type, for example orders.OrderCreated.v1. Same as the routing key.
    eventType: eventTypeFor({ domain, eventName: schema.title, version }),
    description: schema.description || '',
    properties: properties,
    nestedClasses: nestedClasses,
    enums: enums,
    usings: usings
  };
}

/**
 * Validate schema before parsing
 * @param {object} schema - JSON Schema to validate
 * @returns {Array<string>} Array of validation errors (empty if valid)
 */
function validateSchema(schema) {
  const errors = [];
  
  if (!schema.title) {
    errors.push('Schema must have a title');
  }
  
  if (!schema.description) {
    errors.push('Schema must have a description');
  }
  
  if (schema.type !== 'object') {
    errors.push('Schema root must be type "object"');
  }
  
  if (!schema.properties || Object.keys(schema.properties).length === 0) {
    errors.push('Schema must have at least one property');
  }
  
  return errors;
}

module.exports = {
  parseSchema,
  validateSchema
};
