# JSON Schema Guidelines

## Schema Format

All event schemas must use **JSON Schema Draft 2020-12**.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "EventName",
  "description": "Brief description of when this event is emitted",
  "type": "object",
  "properties": { },
  "required": [ ],
  "additionalProperties": false
}
```

## Required Top-Level Fields

Every schema MUST include:

### $schema
```json
"$schema": "https://json-schema.org/draft/2020-12/schema"
```
Declares the JSON Schema version.

### title
```json
"title": "OrderCreated"
```
- Must match event name (PascalCase)
- Must be unique within the domain

### description
```json
"description": "Event emitted when a new order is successfully created."
```
- Explain **when** the event is emitted
- Explain **why** consumers might care
- Keep it concise (1-2 sentences)

### type
```json
"type": "object"
```
All events are objects. Arrays and primitives are not allowed as root types.

### properties
```json
"properties": {
  "orderId": {
    "type": "string",
    "format": "uuid",
    "description": "Unique identifier of the order."
  }
}
```
- Every property MUST have a description
- Use appropriate types and formats
- Use constraints where applicable

### required
```json
"required": ["orderId", "customerId", "createdAt"]
```
- List all mandatory fields
- Think carefully before making fields required
- Required fields cannot be removed without a version bump

### additionalProperties
```json
"additionalProperties": false
```
- Use `false` to prevent unexpected properties
- Ensures schema validation catches typos
- Consumers can safely assume only documented fields exist

## Recommended Event Properties

Every event SHOULD include:

### Entity Identifier
```json
"orderId": {
  "type": "string",
  "format": "uuid",
  "description": "Unique identifier of the order."
}
```

### Timestamp
```json
"createdAt": {
  "type": "string",
  "format": "date-time",
  "description": "Timestamp when the order was created (ISO 8601)."
}
```

### Correlation and tracing (in the envelope, not the payload)

Do not add `correlationId`, `traceId` or `source` to an event schema. Every event carries the CloudEvents attributes `correlationid` and `traceparent` as message headers, so a payload field would repeat them.
`node tools/validate-schema.js` warns when a payload defines `correlationId`.

See [envelope.md](envelope.md).

## Property Type Guidelines

### Strings

#### UUID
```json
"orderId": {
  "type": "string",
  "format": "uuid",
  "description": "Unique identifier."
}
```

#### Date-Time (ISO 8601)
```json
"createdAt": {
  "type": "string",
  "format": "date-time",
  "description": "Timestamp in ISO 8601 format."
}
```

#### Currency Code (ISO 4217)
```json
"currency": {
  "type": "string",
  "pattern": "^[A-Z]{3}$",
  "description": "ISO 4217 currency code (e.g., USD, EUR)."
}
```

#### Email
```json
"email": {
  "type": "string",
  "format": "email",
  "description": "Customer email address."
}
```

#### URL
```json
"websiteUrl": {
  "type": "string",
  "format": "uri",
  "description": "Customer website URL."
}
```

#### Enum
```json
"status": {
  "type": "string",
  "enum": ["pending", "processing", "completed", "failed"],
  "description": "Current order status."
}
```

### Numbers

#### Decimal (for money)
```json
"totalAmount": {
  "type": "number",
  "minimum": 0,
  "description": "Total monetary value."
}
```

#### Integer
```json
"quantity": {
  "type": "integer",
  "minimum": 1,
  "description": "Number of items."
}
```

### Booleans
```json
"isActive": {
  "type": "boolean",
  "description": "Indicates whether the order is currently active."
}
```

### Arrays
```json
"items": {
  "type": "array",
  "description": "List of order items.",
  "minItems": 1,
  "items": {
    "type": "object",
    "properties": {
      "productId": { "type": "string", "format": "uuid" },
      "quantity": { "type": "integer", "minimum": 1 }
    },
    "required": ["productId", "quantity"],
    "additionalProperties": false
  }
}
```

### Nested Objects
```json
"shippingAddress": {
  "type": "object",
  "description": "Delivery address for the order.",
  "properties": {
    "street": { "type": "string" },
    "city": { "type": "string" },
    "postalCode": { "type": "string" },
    "country": { "type": "string", "pattern": "^[A-Z]{2}$" }
  },
  "required": ["street", "city", "postalCode", "country"],
  "additionalProperties": false
}
```

### Nullable Fields (Optional)
```json
"notes": {
  "type": ["string", "null"],
  "description": "Optional notes about the order."
}
```
Or use separate optional field:
```json
{
  "properties": {
    "notes": { "type": "string" }
  },
  "required": ["orderId"] // notes not listed
}
```

## Constraints and Validation

### String Constraints
```json
"orderNumber": {
  "type": "string",
  "minLength": 1,
  "maxLength": 50,
  "pattern": "^ORD-[0-9]{6}$",
  "description": "Order number in format ORD-XXXXXX."
}
```

### Number Constraints
```json
"price": {
  "type": "number",
  "minimum": 0,
  "maximum": 1000000,
  "multipleOf": 0.01,
  "description": "Price in USD (up to 2 decimal places)."
}
```

### Array Constraints
```json
"tags": {
  "type": "array",
  "minItems": 1,
  "maxItems": 10,
  "uniqueItems": true,
  "items": { "type": "string" }
}
```

## Standard Formats to Use

| Data Type | Format | Example |
|-----------|--------|---------|
| Identifiers | UUID v4 | `"550e8400-e29b-41d4-a716-446655440000"` |
| Timestamps | ISO 8601 | `"2026-03-05T22:15:30Z"` |
| Dates | ISO 8601 date | `"2026-03-05"` |
| Currency | ISO 4217 | `"USD"`, `"EUR"` |
| Country | ISO 3166-1 alpha-2 | `"US"`, `"DE"` |
| Language | ISO 639-1 | `"en"`, `"de"` |
| Phone | E.164 | `"+14155552671"` |

## Anti-Patterns to Avoid

### ❌ Integer IDs Instead of UUIDs
```json
"orderId": { "type": "integer" }  // Bad: exposes internal DB IDs
```
Use UUIDs for public identifiers.

### ❌ Proprietary Date Formats
```json
"created": { "type": "string", "pattern": "^[0-9]{8}$" }  // Bad: 20260305
```
Use ISO 8601.

### ❌ Ambiguous Field Names
```json
"id": { "type": "string" }  // Bad: ID of what?
```
Be specific: `orderId`, `customerId`, `productId`.

### ❌ Embedding Large Payloads
```json
"productCatalog": {
  "type": "array",
  "items": { /* thousands of products */ }
}
```
Reference external data instead.

### ❌ No Descriptions
```json
"status": { "type": "string" }  // Bad: what values are valid?
```
Always document properties.

### ❌ Using `any` / Empty Constraints
```json
"data": { "type": "object" }  // Bad: no structure defined
```
Define explicit schemas for nested objects.

### ❌ Mixing Units
```json
"weight": { "type": "number" }  // Bad: kg? lbs? grams?
```
Document units in description or use separate unit field.

## Examples to Include

Every schema MUST include at least one valid example in `examples/sample.json`.

**Purpose**:
- Validates schema correctness
- Helps onboarding
- Used in automated tests

Example file:
```json
{
  "orderId": "d8a4c3f2-9b8e-4f4a-9c2b-1c2f3a4b5c6d",
  "customerId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "totalAmount": 149.99,
  "currency": "EUR",
  "createdAt": "2026-03-05T22:15:30Z"
}
```

**Rules for examples**:
- ✅ Use realistic fake data
- ✅ No real customer information (GDPR/privacy)
- ✅ All required fields present
- ✅ Valid according to schema
- ❌ No "test", "example", "foo" values

## Schema Validation Checklist

Before submitting a schema, verify:

- [ ] `$schema` points to draft-2020-12
- [ ] `title` matches event name (PascalCase)
- [ ] `description` explains when event is emitted
- [ ] All properties have descriptions
- [ ] `required` array lists mandatory fields
- [ ] `additionalProperties` is set to false
- [ ] Uses standard formats (UUID, ISO 8601, etc.)
- [ ] Nested objects have explicit schemas
- [ ] Example file validates against schema
- [ ] No PII in examples
- [ ] Schema passes `validate-schema.js` tool
