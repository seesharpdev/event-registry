/**
 * Type Mapper - Maps JSON Schema types to C# types
 */

const { DEFAULT_NAMESPACE } = require('./defaults');

/**
 * Map JSON Schema property to C# type
 * @param {object} property - JSON Schema property definition
 * @param {boolean} isRequired - Whether the property is required
 * @returns {string} C# type string
 */
function mapJsonTypeToCSharp(property, isRequired = true) {
  const type = property.type;
  const format = property.format;
  const enumValues = property.enum;

  // Handle enums
  if (enumValues) {
    // Enum type name will be determined by context (property name)
    return null; // Signal that this needs an enum
  }

  // Handle arrays
  if (type === 'array') {
    const itemType = mapJsonTypeToCSharp(property.items, true);
    const baseType = `List<${itemType}>`;
    return isRequired ? baseType : `${baseType}?`;
  }

  // Handle objects (nested)
  if (type === 'object') {
    // Nested class name will be determined by context (property name)
    return null; // Signal that this needs a nested class
  }

  // String types with formats
  if (type === 'string') {
    if (format === 'uuid') {
      return isRequired ? 'Guid' : 'Guid?';
    }
    if (format === 'date-time') {
      return isRequired ? 'DateTimeOffset' : 'DateTimeOffset?';
    }
    if (format === 'date') {
      return isRequired ? 'DateOnly' : 'DateOnly?';
    }
    if (format === 'time') {
      return isRequired ? 'TimeOnly' : 'TimeOnly?';
    }
    if (format === 'uri' || format === 'uri-reference') {
      return isRequired ? 'Uri' : 'Uri?';
    }
    // Default string (email, hostname, etc. stay as string)
    return isRequired ? 'string' : 'string?';
  }

  // Numeric types
  if (type === 'number') {
    // Use decimal for better precision (especially for money)
    return isRequired ? 'decimal' : 'decimal?';
  }

  if (type === 'integer') {
    if (format === 'int64') {
      return isRequired ? 'long' : 'long?';
    }
    if (format === 'int32' || !format) {
      return isRequired ? 'int' : 'int?';
    }
  }

  // Boolean
  if (type === 'boolean') {
    return isRequired ? 'bool' : 'bool?';
  }

  // Fallback to object
  return isRequired ? 'object' : 'object?';
}

/**
 * Convert JSON property name (camelCase) to C# property name (PascalCase)
 * @param {string} jsonName - JSON property name
 * @returns {string} C# property name
 */
function toCSharpPropertyName(jsonName) {
  if (!jsonName) return jsonName;
  return jsonName.charAt(0).toUpperCase() + jsonName.slice(1);
}

/**
 * Convert event name to C# class name (already PascalCase)
 * @param {string} eventName - Event name from schema
 * @returns {string} C# class name
 */
function toCSharpClassName(eventName) {
  return eventName; // Already PascalCase per conventions
}

/**
 * Escape text placed in an XML documentation comment.
 * @param {string} value
 * @returns {string}
 */
function xmlText(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Convert enum value to C# enum member name
 * @param {string} value - Enum value from schema
 * @returns {string} C# enum member name (PascalCase)
 */
function toCSharpEnumMemberName(value) {
  if (typeof value !== 'string') {
    return String(value);
  }
  
  // Convert kebab-case or snake_case to PascalCase
  return value
    .split(/[-_]/)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join('');
}

/**
 * PascalCase domain segment used in namespaces and output folders.
 * @param {string} domain - Domain name (lowercase)
 * @returns {string}
 */
function toCSharpDomainName(domain) {
  if (!domain) {
    throw new Error('Domain is required');
  }
  return domain.charAt(0).toUpperCase() + domain.slice(1);
}

/**
 * Map a schema version folder (v1, v2) to a C# namespace segment (V1, V2).
 * @param {string} version
 * @returns {string}
 */
function toCSharpVersionSegment(version) {
  const match = /^v(\d+)$/.exec(String(version || ''));
  if (!match) {
    throw new Error(
      `Invalid schema version "${version}". Expected a folder name like v1 or v2.`
    );
  }
  return `V${match[1]}`;
}

/**
 * Namespace for one schema version.
 * Each version is its own namespace so OrderCreated v1 and v2 stay distinct types.
 * @param {string} domain - Domain name (lowercase)
 * @param {string} baseNamespace - Base namespace (default: EventContracts)
 * @param {string} version - Schema version folder (v1, v2, ...)
 * @returns {string} Full C# namespace, e.g. EventContracts.Orders.V1
 */
function toCSharpNamespace(domain, baseNamespace = DEFAULT_NAMESPACE, version) {
  const domainName = toCSharpDomainName(domain);
  const versionSegment = toCSharpVersionSegment(version);
  return `${baseNamespace}.${domainName}.${versionSegment}`;
}

/**
 * Determine required usings based on types used
 * @param {Array} properties - Property definitions with types
 * @returns {Array<string>} List of using statements
 */
function determineUsings(properties) {
  const usings = new Set();
  
  // With ImplicitUsings enabled, System and System.Collections.Generic are automatic
  // Only add usings for types not covered by implicit usings
  
  return Array.from(usings).sort();
}

/**
 * Extract nested class definitions from schema
 * @param {object} property - Property with nested object
 * @param {string} propertyName - Name of the property (for class name)
 * @param {Array} requiredFields - Required fields from parent
 * @returns {object} Nested class definition
 */
function extractNestedClass(property, propertyName, requiredFields = []) {
  if (property.type !== 'object' || !property.properties) {
    return null;
  }

  const className = toCSharpPropertyName(propertyName);
  const required = new Set(property.required || []);
  
  const properties = Object.entries(property.properties).map(([name, prop]) => {
    const isRequired = required.has(name);
    const csharpName = toCSharpPropertyName(name);
    let csharpType = mapJsonTypeToCSharp(prop, isRequired);
    
    // Handle nested objects and enums
    if (csharpType === null) {
      if (prop.type === 'object') {
        csharpType = isRequired ? csharpName : `${csharpName}?`;
      } else if (prop.enum) {
        csharpType = isRequired ? csharpName : `${csharpName}?`;
      }
    }
    
    return {
      name: csharpName,
      jsonName: name,
      type: csharpType,
      description: prop.description || '',
      isRequired: isRequired,
      rawProperty: prop
    };
  });

  return {
    className: className,
    description: property.description || '',
    properties: properties
  };
}

/**
 * Extract enum definition from property
 * @param {object} property - Property with enum values
 * @param {string} propertyName - Name of the property (for enum name)
 * @returns {object} Enum definition
 */
function extractEnum(property, propertyName) {
  if (!property.enum) {
    return null;
  }

  const enumName = toCSharpPropertyName(propertyName);
  const members = property.enum.map(value => ({
    name: toCSharpEnumMemberName(value),
    value: value,
    description: `Schema value ${xmlText(value)}.`
  }));

  return {
    enumName: enumName,
    description: property.description || '',
    members: members
  };
}

module.exports = {
  mapJsonTypeToCSharp,
  toCSharpPropertyName,
  toCSharpClassName,
  toCSharpEnumMemberName,
  toCSharpDomainName,
  toCSharpVersionSegment,
  toCSharpNamespace,
  determineUsings,
  extractNestedClass,
  extractEnum
};
