# Versioning Conventions

## Versioning Philosophy

Event schemas follow **semantic versioning principles** adapted for event-driven architecture:

- **Major versions** (`v1`, `v2`, `v3`) indicate breaking changes
- **Same version** allows additive (backward-compatible) changes
- **Published schemas are immutable** once merged to main branch

## Version Numbering

### Format
- Use format: `v{integer}` (e.g., `v1`, `v2`, `v3`)
- No dots, no leading zeros
- Sequential integers only

### Initial Version
- Every event starts at `v1`
- Even if you plan breaking changes, ship v1 first

## What Requires a New Version?

### Breaking Changes (Requires v2, v3, etc.)

❌ **Removing a required field**
```json
// v1
"required": ["orderId", "customerId", "amount"]

// v2 - BREAKING: customerId removed
"required": ["orderId", "amount"]
```

❌ **Changing a property type**
```json
// v1
"totalAmount": { "type": "number" }

// v2 - BREAKING: changed to string
"totalAmount": { "type": "string" }
```

❌ **Renaming a property**
```json
// v1
"customerId": { "type": "string" }

// v2 - BREAKING: renamed
"clientId": { "type": "string" }
```

❌ **Making an optional field required**
```json
// v1
"required": ["orderId"]

// v2 - BREAKING: shippingAddress now required
"required": ["orderId", "shippingAddress"]
```

❌ **Adding new constraints to existing fields**
```json
// v1
"status": { "type": "string" }

// v2 - BREAKING: now restricted
"status": { "type": "string", "enum": ["pending", "completed"] }
```

❌ **Changing the structure of nested objects**
```json
// v1
"address": {
  "type": "object",
  "properties": {
    "fullAddress": { "type": "string" }
  }
}

// v2 - BREAKING: structure changed
"address": {
  "type": "object",
  "properties": {
    "street": { "type": "string" },
    "city": { "type": "string" }
  }
}
```

### Additive Changes (Same Version OK)

✅ **Adding optional fields**
```json
// v1
{
  "properties": {
    "orderId": { "type": "string" },
    "customerId": { "type": "string" }
  },
  "required": ["orderId", "customerId"]
}

// v1 updated - OK: new optional field
{
  "properties": {
    "orderId": { "type": "string" },
    "customerId": { "type": "string" },
    "referralCode": { "type": "string" }  // NEW: optional
  },
  "required": ["orderId", "customerId"]
}
```

✅ **Relaxing constraints**
```json
// v1
"quantity": { "type": "integer", "minimum": 1, "maximum": 100 }

// v1 updated - OK: less restrictive
"quantity": { "type": "integer", "minimum": 1, "maximum": 1000 }
```

✅ **Adding enum values** (if consumers handle unknown values gracefully)
```json
// v1
"status": { "enum": ["pending", "completed"] }

// v1 updated - OK if consumers have default handling
"status": { "enum": ["pending", "completed", "cancelled"] }
```

✅ **Improving documentation**
```json
// v1
"orderId": { "type": "string" }

// v1 updated - OK: added description
"orderId": { 
  "type": "string",
  "description": "Unique identifier of the order"
}
```

## Version Migration Strategy

### Creating a New Major Version

1. **Create new version folder**
   ```
   events/orders/OrderCreated/v1/  (existing)
   events/orders/OrderCreated/v2/  (new)
   ```

2. **Copy schema and metadata**
   - Start with v1 content
   - Make breaking changes
   - Update metadata.json with migration notes

3. **Document changes**
   ```json
   {
     "version": "v2",
     "notes": "Breaking change: Removed 'customerId', added 'customer' object with expanded details."
   }
   ```

4. **Support both versions**
   - v1 remains active for existing consumers
   - New consumers adopt v2
   - Plan deprecation timeline for v1

### Deprecation Process

#### Stage 1: Active (status: "active")
- Full support
- Default version for new consumers

#### Stage 2: Deprecated (status: "deprecated")
- Still supported but discouraged
- Warnings in logs
- Documentation shows migration path

#### Stage 3: Sunset (status: "sunset")
- Support ends in X months
- Critical consumers must migrate
- New consumers blocked

#### Stage 4: Retired (status: "retired")
- Event no longer published
- Schema retained for historical reference

### Metadata Example
```json
{
  "version": "v1",
  "status": "deprecated",
  "deprecatedAt": "2026-06-01",
  "sunsetDate": "2026-12-01",
  "replacedBy": "v2",
  "notes": "Migrate to v2 before sunset. See migration guide in docs/migrations/OrderCreated-v1-to-v2.md"
}
```

## Version Coexistence

### Multiple Active Versions
- Producers can emit multiple versions during transition
- Consumers choose which version to subscribe to
- Routing keys include version: `orders.OrderCreated.v1`, `orders.OrderCreated.v2`

### MassTransit Handling
```csharp
// Producer emits both versions during migration
await _publishEndpoint.Publish(new OrderCreatedV1(...));
await _publishEndpoint.Publish(new OrderCreatedV2(...));

// Consumer subscribes to specific version
public class OrderCreatedV2Consumer : IConsumer<OrderCreatedV2> { }
```

## Semantic Versioning Comparison

| Semantic Version | Event Registry Equivalent | Meaning |
|-----------------|--------------------------|---------|
| 1.0.0 | v1 | Initial release |
| 1.1.0 | v1 (additive change) | New optional features |
| 1.2.0 | v1 (additive change) | More optional features |
| 2.0.0 | v2 | Breaking changes |
| 3.0.0 | v3 | More breaking changes |

## Best Practices

### Before Publishing v1
- ✅ Get feedback from potential consumers
- ✅ Include all known required fields
- ✅ Use standard formats (ISO 8601, ISO 4217, etc.)
- ✅ Plan for optional fields you might add later

### When Evolving
- ✅ Prefer additive changes whenever possible
- ✅ Create new events instead of breaking changes
- ✅ Communicate deprecations early
- ✅ Maintain backwards compatibility for at least 6 months

### When Creating v2
- ✅ Document what changed and why
- ✅ Provide migration guide
- ✅ Support v1 during transition period
- ✅ Monitor adoption before retiring v1

## Anti-Patterns

❌ **Version Sprawl**
- Creating v2, v3, v4 too quickly
- Each version adds maintenance burden

❌ **Implicit Breaking Changes**
- Making breaking changes without version bump
- Causes runtime failures for consumers

❌ **No Deprecation Period**
- Removing v1 immediately after releasing v2
- Breaks existing consumers without warning

❌ **Over-Engineering v1**
- Trying to predict all future needs
- Ship v1, iterate based on real usage
