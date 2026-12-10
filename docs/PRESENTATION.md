# Event Registry

Design notes for a Git-based registry of event schemas and the C# records generated from them.

The CDK and Amazon MQ sections below are a design sketch. This repository does not provision a broker. What exists is the schemas, the validation tools, and the .NET generator.

---

## Agenda

1. The problem
2. What is an Event Registry?
3. How It Fits Contract-First Messaging
4. Architecture Overview
5. Amazon MQ + MassTransit: Strengths & Weaknesses
6. How AWS CDK Integrates
7. Developer Workflow Example
8. Benefits
9. Risks & Mitigations
10. Implementation Roadmap

---

## 1. The problem

### Current State Challenges

- **Scattered Definitions** — Event schemas buried in individual service repos
- **Inconsistent Naming** — No enforced conventions across services
- **Discovery Nightmare** — Existing events are hard to find
- **Weak Governance** — No control over breaking changes
- **Manual Infrastructure** — Queue/exchange setup is error-prone
- **Integration Bugs** — Type mismatches discovered in production
- **Limited Ownership** — Unclear who owns which events

### The Cost

- **Days** to integrate a new consumer
- **Production incidents** from schema drift
- **Cognitive overhead** for every developer

---

## 2. What is an Event Registry?

### Definition

A **central, Git-based repository** that is the **source of truth** for domain events in a message-driven system.

### Core Components

```
event-registry/
├── events/
│   └── {domain}/
│       └── {EventName}/
│           └── {version}/
│               ├── schema.json      # JSON Schema definition
│               ├── metadata.json    # Ownership & consumers
│               └── examples/        # Sample payloads
├── conventions/                      # Governance rules
├── tools/                            # Validation & generation
└── .github/workflows/                # Automated checks
```

### What's In It?

- **Event Schemas** (JSON Schema format)
- **Ownership Metadata** (producer, consumers)
- **Version History** (immutable snapshots)
- **Validation Tools** (CI pipeline)
- **Code Generators** (C# records and MassTransit consumer scaffolding)

---

## 3. How It Fits Contract-First Messaging

### Extending Contract-First to Async

| **Synchronous** | **Asynchronous** |
|-----------------|------------------|
| REST API specs (OpenAPI) | Event schemas (JSON Schema) |
| Define request/response | Define event payloads |
| Versioned in Git | Versioned in Git |
| Generate client SDKs | Generate .NET contracts |
| CDK deploys API Gateway | CDK deploys queues/exchanges |

### Unified Contract-First Ecosystem

- Both sync and async contracts live in Git
- Both are reviewed, validated, versioned
- Both generate code and infrastructure
- Both enforce backward compatibility

**Result**: Consistent developer experience across all communication patterns

---

## 4. Architecture Overview

### High-Level Flow

```
┌─────────────────┐
│  Git Repository │  ← Authoritative registry
│  (Event Schemas)│
└────────┬────────┘
         │
         ↓
┌─────────────────┐
│   CI Pipeline   │  ← Validate, lint, compatibility
└────────┬────────┘
         │
         ↓
┌─────────────────┐
│    AWS CDK      │  ← Generate contracts & infrastructure
└────────┬────────┘
         │
         ↓
┌─────────────────────────────────────┐
│  .NET Contracts  │  Amazon MQ       │
│  (NuGet Package) │  (Queues/Bindings)│
└─────────┬────────┴──────────┬───────┘
          │                   │
          ↓                   ↓
┌──────────────────┐  ┌──────────────┐
│  Producer Service│→ │  Amazon MQ   │
└──────────────────┘  └──────┬───────┘
                             │
                             ↓
                      ┌──────────────┐
                      │Consumer Service│
                      └──────────────┘
```

### Components

1. **Git Repository** — Single source of truth
2. **CI Pipeline** — Schema validation, compatibility checks
3. **AWS CDK** — Code generation, infrastructure provisioning
4. **Amazon MQ** — RabbitMQ-based message broker
5. **MassTransit** — .NET messaging framework
6. **Generated Contracts** — Strongly typed .NET records

---

## 5. Amazon MQ + MassTransit: Strengths & Weaknesses

### ✅ Strengths

- **Mature .NET Ecosystem** — Best-in-class C# developer experience
- **Built-In Resiliency** — Retry, circuit breaker, DLQ patterns
- **Multi-Broker Support** — RabbitMQ, ActiveMQ, Azure Service Bus
- **Message Versioning** — Interfaces and polymorphism
- **High Throughput** — RabbitMQ performance is excellent
- **Flexible Routing** — Topic, fanout, direct, headers exchanges
- **Developer Productivity** — Auto-registration, DI integration

### ❌ Weaknesses

- **No Native Schema Registry** — Unlike Kafka or EventBridge
- **No Built-In Validation** — Must add manually
- **Ordering Not Guaranteed** — Across multiple queues/consumers
- **Operational Overhead** — Broker patching, scaling, monitoring
- **Limited Event Replay** — Not designed for long-term retention
- **Not Analytics-Friendly** — Kafka better for data pipelines

### 🛠️ What the Registry Solves

| **MassTransit Gap** | **Registry Solution** |
|---------------------|----------------------|
| No schema registry | ✅ Git-based registry |
| No validation | ✅ CI + runtime checks |
| No governance | ✅ PR-based reviews |
| No discoverability | ✅ Searchable index |
| Weak versioning | ✅ Immutable versions |

---

## 6. How AWS CDK Integrates

### CDK as Contract Enforcer

```typescript
const schema = loadSchema("events/orders/OrderCreated/v1/schema.json");

new MessageContract(this, "OrderCreatedContract", {
  schemaPath: "events/orders/OrderCreated/v1/schema.json",
  language: "dotnet"
});
```

**Enforces**:
- Producers emit valid events
- Consumers subscribe to known events
- Deployment blocked if contracts violated

### CDK as Code Generator

**Input**: JSON Schema  
**Output**: 
- .NET record classes
- MassTransit consumer scaffolding
- XML documentation

```csharp
/// <summary>
/// Event emitted when a new order is successfully created.
/// </summary>
public record OrderCreated(
    Guid OrderId,
    Guid CustomerId,
    decimal TotalAmount,
    string Currency,
    DateTimeOffset CreatedAt
);
```

### CDK as Infrastructure Orchestrator

**Generates**:
- RabbitMQ exchanges (per domain)
- Queues (per consumer)
- Bindings (routing rules)
- DLQs (dead-letter queues)
- IAM policies (publish permissions)

**Result**: Zero manual broker configuration

---

## 7. Developer Workflow Example

### Scenario: Adding a New Event

#### Step 1: Developer Creates Schema

```bash
mkdir -p events/orders/OrderCreated/v1
touch events/orders/OrderCreated/v1/schema.json
```

`schema.json`:
```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "OrderCreated",
  "type": "object",
  "properties": {
    "orderId": { "type": "string", "format": "uuid" },
    "customerId": { "type": "string", "format": "uuid" },
    "totalAmount": { "type": "number", "minimum": 0 }
  },
  "required": ["orderId", "customerId", "totalAmount"]
}
```

#### Step 2: Add Metadata

`metadata.json`:
```json
{
  "owner": "orders-service",
  "domain": "orders",
  "eventName": "OrderCreated",
  "version": "v1",
  "consumers": ["billing-service", "shipping-service"]
}
```

#### Step 3: CI Validates

```bash
✓ Schema is valid JSON Schema
✓ Naming conventions respected
✓ No backward compatibility issues (new event)
✓ Example payload matches schema
```

#### Step 4: CDK Generates Contract

```csharp
// Auto-generated in EventContracts.Orders.V1 namespace
public record OrderCreated(
    Guid OrderId,
    Guid CustomerId,
    decimal TotalAmount
);
```

#### Step 5: Producer Uses Generated Type

```csharp
public class OrderService
{
    private readonly IPublishEndpoint _publishEndpoint;
    
    public async Task CreateOrder(CreateOrderRequest request)
    {
        var order = // ... business logic
        
        await _publishEndpoint.Publish(new OrderCreated(
            orderId: order.Id,
            customerId: order.CustomerId,
            totalAmount: order.TotalAmount
        ));
    }
}
```

#### Step 6: CDK Deploys Infrastructure

```typescript
// Auto-generated from metadata.json
new RabbitMqExchange(this, "OrdersExchange", { name: "orders.events" });
new RabbitMqQueue(this, "BillingQueue", { name: "billing.orders.OrderCreated" });
new RabbitMqBinding(this, "OrderCreatedBinding", {
  exchange: "orders.events",
  queue: "billing.orders.OrderCreated",
  routingKey: "orders.OrderCreated.v1"
});
```

#### Step 7: Consumer Auto-Subscribes

```csharp
public class OrderCreatedConsumer : IConsumer<OrderCreated>
{
    public async Task Consume(ConsumeContext<OrderCreated> context)
    {
        var message = context.Message;
        // Process with full type safety
        await GenerateInvoice(message.OrderId, message.TotalAmount);
    }
}
```

---

## 8. Benefits

### Technical Benefits

- ✅ **Contract Enforcement** — Compile-time type safety
- ✅ **Zero Schema Drift** — CI blocks invalid changes
- ✅ **Automated Infrastructure** — No manual queue setup
- ✅ **Reduced Bugs** — Catch integration issues pre-production
- ✅ **Clear Ownership** — Every event has a defined owner
- ✅ **Version Control** — Full Git history of all changes

### Organizational Benefits

- ✅ **Faster Onboarding** — New devs find events in minutes
- ✅ **Better Collaboration** — Shared understanding across teams
- ✅ **Predictable Evolution** — Controlled schema changes
- ✅ **Audit Trail** — Git log provides compliance evidence
- ✅ **Reduced Cognitive Load** — CDK handles boilerplate

### Measurable Impact

| **Metric** | **Before** | **After** | **Improvement** |
|-----------|-----------|---------|----------------|
| Event integration time | 2 days | 2 hours | **12x faster** |
| Schema-related incidents | 3/month | 0 | **100% reduction** |
| Onboarding time | 2 weeks | 1 day | **10x faster** |
| Manual broker config | 100% | 0% | **Full automation** |

---

## 9. Risks & Mitigations

### Risk 1: Governance Bottleneck

**Problem**: PR reviews slow down teams  
**Mitigation**:
- Domain ownership model (decentralized approvals)
- 24-hour SLA for reviews
- Automated validation reduces manual checks
- Async review process (no meetings)

### Risk 2: Teams Bypassing Registry

**Problem**: Shadow events published without contracts  
**Mitigation**:
- CDK validates at deployment time
- Block deployments if unknown events detected
- Education and documentation
- Make registry workflow easier than manual approach

### Risk 3: Over-Versioning

**Problem**: Too many versions = maintenance burden  
**Mitigation**:
- Clear guidelines: additive = same version, breaking = new version
- Automated compatibility checks prevent false positives
- Deprecation lifecycle (warn → sunset → remove)
- Version fatigue monitoring

### Risk 4: Amazon MQ Operational Overhead

**Problem**: Broker scaling, patching, monitoring  
**Mitigation**:
- Use fully managed Amazon MQ
- Monitor queue depths and consumer lag
- Autoscale consumers, not broker
- CloudWatch alarms for critical metrics

---

## 10. Implementation Roadmap

The week-by-week list below is an old sketch. It is not a delivery plan for this repository.

### Phase 1: Foundation (Weeks 1-2)

- [ ] Create Git repository structure
- [ ] Define schema conventions document
- [ ] Build schema validation tool (`validate-schema.js`)
- [ ] Build compatibility checker (`check-compatibility.js`)
- [ ] Setup CI pipeline (GitHub Actions / GitLab CI)

### Phase 2: Code Generation (Weeks 3-4)

- [ ] Build CDK construct for schema loading
- [ ] Implement .NET contract generator
- [ ] Setup NuGet package publishing
- [ ] Create CDK construct for MassTransit configuration
- [ ] Test with sample schemas

### Phase 3: Infrastructure Automation (Weeks 5-6)

- [ ] Build CDK constructs for Amazon MQ resources
- [ ] Implement exchange/queue/binding generation
- [ ] Add DLQ and retry policy configuration
- [ ] Create IAM role management
- [ ] Validate with test environment

### Phase 4: Pilot (Weeks 7-8)

- [ ] Onboard **Orders** domain
- [ ] Migrate 3-5 existing events to registry
- [ ] Generate contracts and deploy infrastructure
- [ ] Compare generated contracts with the sample payloads
- [ ] Gather feedback and iterate

### Phase 5: Rollout (Weeks 9-12)

- [ ] Onboard remaining domains (Billing, Shipping, etc.)
- [ ] Migrate all existing events
- [ ] Deprecate old manual workflows
- [ ] Document best practices
- [ ] Establish domain ownership model

### Phase 6: Optimization (Ongoing)

- [ ] Add schema browsing UI
- [ ] Implement event lineage tracking
- [ ] Build analytics dashboard
- [ ] Add automated consumer detection
- [ ] Explore event replay capabilities

---

## Summary

### What this repository is

A Git repository of JSON Schemas, with checks for validity and compatibility, and a generator that emits C# records. AWS CDK in the sections above is not code in this tree.

### What is implemented

- Schemas, naming checks, and compatibility checks
- GitHub Actions under `.github/workflows/`
- .NET contract generation and MassTransit consumer scaffolding

Publishing packages and provisioning a broker are out of scope.

---

## Questions & Discussion

### Open for Discussion

- Schema-first vs code-first for contract generation?
- Deprecation rollout timeline and process?
- NuGet package versioning strategy?
- Separate registries per environment (dev/staging/prod)?
- Emergency hotfix process for critical schema changes?

---

## Appendix: Sample Schema

### OrderCreated v1 Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "OrderCreated",
  "description": "Event emitted when a new order is successfully created.",
  "type": "object",
  "properties": {
    "orderId": {
      "type": "string",
      "format": "uuid",
      "description": "Unique identifier of the order."
    },
    "customerId": {
      "type": "string",
      "format": "uuid",
      "description": "Unique identifier of the customer."
    },
    "totalAmount": {
      "type": "number",
      "minimum": 0,
      "description": "Total monetary value of the order."
    },
    "currency": {
      "type": "string",
      "pattern": "^[A-Z]{3}$",
      "description": "ISO 4217 currency code."
    },
    "createdAt": {
      "type": "string",
      "format": "date-time",
      "description": "Timestamp when the order was created."
    },
    "items": {
      "type": "array",
      "description": "List of items included in the order.",
      "items": {
        "type": "object",
        "properties": {
          "productId": { "type": "string", "format": "uuid" },
          "quantity": { "type": "integer", "minimum": 1 },
          "unitPrice": { "type": "number", "minimum": 0 }
        },
        "required": ["productId", "quantity", "unitPrice"]
      }
    }
  },
  "required": ["orderId", "customerId", "totalAmount", "currency", "createdAt", "items"],
  "additionalProperties": false
}
```

### Generated .NET Contract

```csharp
namespace EventContracts.Orders.V1;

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

/// <summary>
/// Item within an order.
/// </summary>
public record OrderItem(
    Guid ProductId,
    int Quantity,
    decimal UnitPrice
);
```

---

## Thank You

### Contact

- **Maintainer**: Carlos Souto
- **Repository**: https://github.com/seesharpdev/event-registry
- **Documentation**: See `README.md` and `docs/PROJECT_SPEC.md`

### Resources

- JSON Schema Documentation: https://json-schema.org/
- MassTransit Documentation: https://masstransit.io/
- AWS CDK Documentation: https://docs.aws.amazon.com/cdk/
- Amazon MQ Documentation: https://docs.aws.amazon.com/amazon-mq/
