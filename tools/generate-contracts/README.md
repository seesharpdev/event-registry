# .NET Contract Generator

This directory contains templates and logic for generating .NET record classes from JSON Schema event definitions.

## Structure

```
generate-contracts/
├── dotnet-template/
│   ├── EventContract.hbs       # Handlebars template for record classes
│   ├── Consumer.hbs             # Template for MassTransit consumers
│   └── Project.csproj.hbs       # Template for .csproj file
├── dotnet-generator.js          # Main generator script
└── cdk-generator.js             # CDK construct generator
```

## Usage

```bash
# Generate all .NET contracts
node dotnet-generator.js --output ../../generated/dotnet

# Generate for specific domain
node dotnet-generator.js --domain orders --output ../../generated/dotnet
```

## Generated Output

For a schema `events/orders/OrderCreated/v1/schema.json`:

```csharp
namespace EventContracts.Orders;

/// <summary>
/// Event emitted when a new order is successfully created.
/// </summary>
public record OrderCreated(
    Guid OrderId,
    Guid CustomerId,
    decimal TotalAmount,
    string Currency,
    DateTimeOffset CreatedAt,
    OrderItem[] Items
);

public record OrderItem(
    Guid ProductId,
    int Quantity,
    decimal UnitPrice
);
```

## Type Mapping

| JSON Schema | .NET Type |
|------------|-----------|
| `string` (uuid) | `Guid` |
| `string` (date-time) | `DateTimeOffset` |
| `string` | `string` |
| `number` | `decimal` |
| `integer` | `int` |
| `boolean` | `bool` |
| `array` | `T[]` |
| `object` | `record` |

## TODO

- [ ] Implement dotnet-generator.js
- [ ] Create Handlebars templates
- [ ] Add nullable type handling
- [ ] Generate XML documentation from descriptions
- [ ] Generate MassTransit consumer scaffolding
- [ ] Add support for C# 12 features
