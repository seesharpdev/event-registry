# .NET Contract Generator Design

## Overview

Generate C# record classes from JSON Schema definitions for use with MassTransit message consumers/producers.

## Goals

1. **Type Safety**: Generate strongly-typed C# records matching schema definitions
2. **Documentation**: Preserve descriptions as XML documentation comments
3. **Nullability**: Respect required fields with nullable reference types
4. **Nested Structures**: Support nested objects and arrays
5. **Maintainability**: Use templates (Handlebars) for easy customization
6. **Automation**: Single command to generate all contracts

## Architecture

```
JSON Schema → Parser → Type Mapper → Template Engine → C# Files
     ↓           ↓          ↓              ↓              ↓
  schema.json  AST      C# Types      Handlebars     OrderCreated.cs
```

## Type Mapping

| JSON Schema | C# Type | Notes |
|-------------|---------|-------|
| `type: string` | `string` | Default string |
| `type: string, format: uuid` | `Guid` | UUID format |
| `type: string, format: date-time` | `DateTimeOffset` | ISO 8601 |
| `type: string, format: date` | `DateOnly` | .NET 6+ |
| `type: string, format: time` | `TimeOnly` | .NET 6+ |
| `type: string, format: email` | `string` | No special C# type |
| `type: string, format: uri` | `Uri` | URI format |
| `type: number` | `decimal` | Better for money |
| `type: integer` | `int` | Default integer |
| `type: integer, format: int64` | `long` | 64-bit integer |
| `type: boolean` | `bool` | Boolean |
| `type: array` | `List<T>` | Mutable for deserialization |
| `type: object` | Nested record | Generate nested class |
| `enum` | C# enum | Generate enum type |

## Nullability Rules

- **Required field**: Non-nullable type (`string`, `int`)
- **Optional field**: Nullable type (`string?`, `int?`)
- **Required array**: Non-nullable list (`List<T>`)
- **Optional array**: Nullable list (`List<T>?`)

## Example Output

### Input: OrderCreated Schema

```json
{
  "title": "OrderCreated",
  "description": "Event emitted when a new order is successfully created.",
  "type": "object",
  "properties": {
    "orderId": {
      "type": "string",
      "format": "uuid",
      "description": "Unique identifier of the order."
    },
    "totalAmount": {
      "type": "number",
      "description": "Total monetary value of the order."
    }
  },
  "required": ["orderId", "totalAmount"]
}
```

### Output: OrderCreated.cs

```csharp
namespace EventContracts.Orders.V1;

/// <summary>
/// Event emitted when a new order is successfully created.
/// </summary>
/// <param name="OrderId">Unique identifier of the order.</param>
/// <param name="TotalAmount">Total monetary value of the order.</param>
public record OrderCreated(
    Guid OrderId,
    decimal TotalAmount
);
```

## File Structure

```
tools/generate-contracts/
├── DESIGN.md
├── dotnet-generator.js           # Main CLI tool
├── schema-parser.js              # Parse JSON Schema
├── type-mapper.js                # Map JSON Schema types to C#
├── template-engine.js            # Handlebars wrapper
├── templates/
│   ├── record.hbs                # Main record template
│   ├── nested-class.hbs          # Nested object template
│   └── enum.hbs                  # Enum template
└── csproj.hbs                    # .csproj template

generated/
└── EventContracts/
    ├── EventContracts.csproj
    ├── Orders/
    │   ├── V1/
    │   │   ├── OrderCreated.cs
    │   │   └── OrderCancelled.cs
    │   └── V2/
    │       └── OrderCreated.cs
    ├── Billing/
    │   └── V1/
    │       └── InvoiceIssued.cs
    └── Shipping/
        └── V1/
            └── ShipmentDispatched.cs
```

## CLI Usage

```bash
# Generate all contracts
node tools/generate-contracts/dotnet-generator.js --output ./generated

# Generate single event
node tools/generate-contracts/dotnet-generator.js \
  --event events/orders/OrderCreated/v1/schema.json \
  --output ./generated

# Specify namespace
node tools/generate-contracts/dotnet-generator.js \
  --output ./generated \
  --namespace MyCompany.EventContracts
```

## Template Variables

### Record Template

```javascript
{
  namespace: "EventContracts.Orders.V1",
  className: "OrderCreated",
  description: "Event emitted when...",
  properties: [
    {
      name: "OrderId",
      type: "Guid",
      description: "Unique identifier...",
      isRequired: true
    }
  ],
  nestedClasses: [/* nested record definitions */],
  enums: [/* enum definitions */]
}
```

## Special Cases

### Nested Objects

Generate as nested classes within the parent record:

```csharp
public record OrderCreated(
    Guid OrderId,
    Address ShippingAddress
)
{
    public record Address(
        string Street,
        string City
    );
}
```

### Arrays of Objects

Use `List<T>` with nested class:

```csharp
public record OrderCreated(
    Guid OrderId,
    List<OrderItem> Items
)
{
    public record OrderItem(
        Guid ProductId,
        int Quantity
    );
}
```

### Enums

Generate as separate enum types:

```csharp
public enum OrderStatus
{
    Pending,
    Confirmed,
    Shipped,
    Delivered
}

public record OrderCreated(
    Guid OrderId,
    OrderStatus Status
);
```

## Validation

Generated contracts should:
1. Compile without errors
2. Serialize/deserialize correctly with System.Text.Json
3. Work with MassTransit message consumers/producers
4. Pass nullable reference type checks (enable in .csproj)

## Future Enhancements

- Generate MassTransit consumer scaffolding
- Generate FluentValidation validators from schema constraints
- Support `oneOf`/`anyOf` with inheritance
- Generate OpenAPI specs from schemas
- Support custom C# attributes via schema extensions
