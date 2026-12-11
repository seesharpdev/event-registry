# Naming Conventions

## Event Names

### Rules
- **Format**: PascalCase
- **Pattern**: `{Entity}{PastTenseVerb}` (e.g., `OrderCreated`, `InvoiceIssued`)
- **Tense**: Always past tense (events describe what happened)
- **Specificity**: Use domain-specific names, avoid generic terms

### Examples
✅ **Good**
- `OrderCreated`
- `PaymentProcessed`
- `ShipmentDispatched`
- `CustomerRegistered`
- `InvoiceIssued`

❌ **Bad**
- `Order` (not a verb)
- `CreateOrder` (present tense, sounds like a command)
- `order-created` (wrong case)
- `DataChanged` (too generic)
- `Event` (too generic)

## Domain Names

### Rules
- **Format**: lowercase
- **Pattern**: Plural noun representing bounded context
- **Length**: Single word preferred, use hyphen for compound terms

### Examples
✅ **Good**
- `orders`
- `billing`
- `shipping`
- `inventory`
- `customer-support`

❌ **Bad**
- `Orders` (uppercase)
- `order_management` (underscore)
- `allOrders` (camelCase)

## Service Names

Service names appear in `metadata.json` as the `owner` (the producing service) and in `consumers`. A domain is a bounded context and a service is a deployable. They are different things. One service can own events in more than one domain.

### Rules
- **Format**: lowercase kebab-case ending in `-service`
- **Pattern**: `^[a-z][a-z0-9]*(-[a-z0-9]+)*-service$`
- **Registration**: every service is listed once in `conventions/services.json`. An `owner` or `consumers` entry must be in that list.

### Examples
✅ **Good**
- `orders-service`
- `billing-service`
- `notification-service`

❌ **Bad**
- `Orders-Service` (uppercase)
- `orders_service` (underscore)
- `orders` (missing the `-service` suffix)
- `ordersService` (camelCase)

`node tools/validate-schema.js --all` reports an owner or consumer that is not in the list or breaks the rule, with the `metadata.json` path. `node tools/validate-schema.js --check-services` checks the list itself.

## Property Names

### Rules
- **Format**: camelCase
- **Pattern**: Descriptive noun or noun phrase
- **IDs**: Suffix with `Id` (e.g., `orderId`, `customerId`)
- **Timestamps**: Suffix with `At` (e.g., `createdAt`, `updatedAt`)
- **Booleans**: Prefix with `is`, `has`, `can` (e.g., `isActive`, `hasShipped`)

### Examples
✅ **Good**
- `orderId`
- `customerId`
- `totalAmount`
- `createdAt`
- `isActive`
- `paymentMethod`

❌ **Bad**
- `OrderId` (PascalCase)
- `order_id` (snake_case)
- `id` (ambiguous)
- `created` (timestamp should have `At` suffix)
- `active` (boolean should have prefix)

## File and Folder Names

### Event Folders
- **Format**: PascalCase matching event name
- **Location**: `events/{domain}/{EventName}/{version}/`

### Schema Files
- `schema.json` - JSON Schema definition
- `metadata.json` - Ownership and lifecycle info
- `examples/sample.json` - Example payload

### Version Folders
- **Format**: `v{integer}` (e.g., `v1`, `v2`, `v3`)
- **Rule**: Lowercase 'v' followed by integer, no dots

✅ **Good**
```
events/orders/OrderCreated/v1/
events/orders/OrderCreated/v2/
```

❌ **Bad**
```
events/orders/OrderCreated/V1/
events/orders/OrderCreated/version1/
events/orders/OrderCreated/v1.0/
```

## TypeScript/JavaScript Files
- **Format**: kebab-case
- **Examples**: `validate-schema.js`, `check-compatibility.ts`

## .NET Generated Contracts
- **Format**: PascalCase matching event name
- **Namespace**: `EventContracts.{Domain}.V{version}`
- **Example**: `EventContracts.Orders.V1.OrderCreated` and `EventContracts.Orders.V2.OrderCreated`

## Queue and Exchange Names

### Exchanges
- **Format**: `{domain}.events`
- **Examples**: `orders.events`, `billing.events`

### Queues
- **Format**: `{service}.{domain}.{eventName}`
- **Examples**: `billing.orders.OrderCreated`, `shipping.orders.OrderCreated`

### Routing Keys
- **Format**: `{domain}.{EventName}.{version}`
- **Examples**: `orders.OrderCreated.v1`, `billing.InvoiceIssued.v1`
- The routing key is also the CloudEvents `type` of the event. See [envelope.md](envelope.md).

## Constants and Enums

### In JSON Schema
- **Format**: UPPER_SNAKE_CASE for enum values that are constants
- **Format**: camelCase for enum values that are domain terms

### In .NET
- **Enum Names**: PascalCase
- **Enum Values**: PascalCase

## Abbreviations

### Allowed
- `id` for identifier
- `url` for Uniform Resource Locator
- `ttl` for Time To Live
- `dlq` for Dead Letter Queue

### Avoid
- Generic abbreviations like `num`, `amt`, `qty` (use full words)
- Domain-specific jargon without documentation

## Forbidden Names

❌ **Never use**
- `data`, `info`, `details` (too generic)
- `temp`, `tmp` (temporary data shouldn't be in events)
- `test`, `example` (except in actual examples folder)
- Single-letter names except for loop indices in code
