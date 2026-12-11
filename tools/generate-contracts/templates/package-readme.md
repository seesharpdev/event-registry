# EventContracts

Strongly-typed C# event contracts generated from the central event registry.

## Overview

This package contains domain event definitions for a message-driven system using MassTransit and Amazon MQ (RabbitMQ). All events are versioned and backward-compatible.

## Usage

```csharp
using EventContracts.Orders.V1;
using EventContracts.Billing.V1;

// Use the strongly-typed event contracts
var orderCreated = new OrderCreated(
    OrderId: Guid.NewGuid(),
    CustomerId: Guid.NewGuid(),
    TotalAmount: 99.99m,
    Currency: "USD",
    CreatedAt: DateTimeOffset.UtcNow,
    Items: new List<OrderCreatedItem>
    {
        new OrderCreatedItem(
            ProductId: Guid.NewGuid(),
            Quantity: 2,
            UnitPrice: 49.99m
        )
    }
);
```

## CloudEvents type and headers

Every contract carries the CloudEvents `type` of its registry folder, the same string as the routing key:

```csharp
EventTypeAttribute.Of<EventContracts.Orders.V1.OrderCreated>(); // "orders.OrderCreated.v1"
```

`CloudEventsHeaders` holds the header names (`cloudEvents_type`, `cloudEvents_correlationid`, ...) for publishers and consumers. `EventEnvelope<T>` is the structured JSON form, for tests, HTTP and docs. On the wire the attributes are message headers next to the payload, on MassTransit's own envelope. See `conventions/envelope.md` in the registry.

## Event Domains

- **Orders** - Order lifecycle events (OrderCreated, OrderCancelled)
- **Billing** - Billing and invoicing events (InvoiceIssued)
- **Shipping** - Shipment events (ShipmentDispatched)

## Features

- ✅ Strongly-typed C# 10 records
- ✅ Nullable reference types enabled
- ✅ XML documentation from JSON Schema descriptions
- ✅ Semantic versioning
- ✅ Backward compatibility guarantees
- ✅ No external dependencies

## Versioning

This package follows semantic versioning:
- **Major** - Breaking changes (new event versions)
- **Minor** - New events or non-breaking additions
- **Patch** - Documentation or metadata fixes

## Source

Generated from: [Event Registry](https://github.com/seesharpdev/event-registry)

## License

MIT
