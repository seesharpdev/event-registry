# Event Registry - Project Specification

Implemented today: JSON Schemas in Git, validation, compatibility checks, and C# record generation. CDK constructs and Amazon MQ provisioning are not in this repository. Sections that describe them are design notes only.

## Problem Statement

Scaling microservices and adopting message-driven patterns with Amazon MQ and MassTransit surfaces several problems:

- **Scattered Definitions**: Event schemas live in individual service repos, making discovery impossible
- **Inconsistent Naming**: No enforced conventions for event names, properties, or versioning
- **Weak Governance**: No central authority for schema evolution or breaking changes
- **Integration Pain**: People new to a codebase struggle to find and understand existing events
- **Manual Infrastructure**: Queue/exchange setup is manual and error-prone
- **No Validation**: Services can publish malformed events without detection
- **Limited Visibility**: No clear view of event ownership, consumers, or lineage

Without a central registry, an event-driven architecture is hard to scale reliably.

## Target Users

- **.NET developers**: Producing and consuming events with the generated records
- **Readers of the schemas**: Finding the payload, owner, and version of an event

## Core Requirements

### Functional Requirements

#### 1. Event Schema Management
- **FR-1.1**: Store event schemas as JSON Schema (draft-2020-12) in Git
- **FR-1.2**: Organize schemas by domain and version (events/{domain}/{EventName}/{version})
- **FR-1.3**: Support multiple versions of same event with immutability
- **FR-1.4**: Include metadata (owner, consumers, lifecycle status) for each event
- **FR-1.5**: Provide example payloads for each schema

#### 2. Schema Validation & Governance
- **FR-2.1**: Validate JSON Schema correctness in CI pipeline
- **FR-2.2**: Enforce backward compatibility between versions
- **FR-2.3**: Validate naming conventions (PascalCase events, camelCase properties)
- **FR-2.4**: Require PR reviews before schema publication
- **FR-2.5**: Block deployment if contract drift detected

#### 3. Code Generation
- **FR-3.1**: Generate strongly typed .NET records from schemas
- **FR-3.2**: Generate MassTransit consumer scaffolding
- **FR-3.3**: Support C# 12 record types with init-only properties
- **FR-3.4**: Include XML documentation in generated code

#### 4. Infrastructure Automation
- **FR-4.1**: Generate CDK constructs for Amazon MQ resources
- **FR-4.2**: Create exchanges, queues, and bindings automatically
- **FR-4.3**: Configure DLQs and retry policies
- **FR-4.4**: Manage IAM permissions for message publishing
- **FR-4.5**: Support schema-driven routing rules

#### 5. Discoverability & Documentation
- **FR-5.1**: Maintain searchable index of all events
- **FR-5.2**: Track producer and consumer relationships
- **FR-5.3**: Generate documentation from schemas
- **FR-5.4**: Provide deprecation warnings for legacy events

### Non-Functional Requirements

- **Performance**: Schema validation < 5 seconds in CI; code generation < 10 seconds
- **Scalability**: Support 500+ event schemas across 50+ domains
- **Security**: 
  - No PII in schema examples
  - PR reviews required (CODEOWNERS enforcement)
  - IAM least-privilege for message publishing
  - Audit trail via Git history
- **Usability**: 
  - Clear error messages for validation failures
  - Documentation generated automatically
  - Simple onboarding for new developers (< 1 hour)
- **Reliability**: 99.9% CI pipeline uptime; CDK deployments idempotent

## Use Cases

### UC-1: Add New Event Schema
**Actor**: Backend Developer
**Goal**: Define and publish a new domain event
**Preconditions**: Git repository cloned, domain identified
**Steps**:
1. Create directory: `events/{domain}/{EventName}/v1/`
2. Create `schema.json` with JSON Schema definition
3. Create `metadata.json` with owner, consumers, status
4. Create `examples/sample.json` with valid payload
5. Run validation locally: `node tools/validate-schema.js`
6. Submit PR with descriptive title
7. Address review comments from domain owner
8. Merge to main after CI passes

**Postconditions**: 
- Schema published to registry
- .NET contracts generated
- CDK creates queue/exchange/bindings
- Services can import generated types

**Alternative Flows**: 
- Schema validation fails → fix errors, re-run
- Compatibility check fails → adjust schema or create v2
- Review rejected → iterate on design

### UC-2: Evolve Existing Event Schema
**Actor**: Backend Developer
**Goal**: Add optional field to existing event
**Preconditions**: Event exists in registry as v1
**Steps**:
1. Navigate to `events/{domain}/{EventName}/v1/`
2. Modify `schema.json` to add new optional property
3. Update `examples/sample.json` to include new field
4. Run compatibility check: `node tools/check-compatibility.js`
5. If backward-compatible → submit PR to update v1
6. If breaking change → create v2 directory instead
7. Update `metadata.json` with change notes
8. Merge after review and CI validation

**Postconditions**: 
- Updated contracts deployed
- Old consumers still work (backward compatibility)
- New consumers can use new field

**Alternative Flows**: 
- Breaking change detected → must create v2
- Multiple consumers → coordinate rollout strategy

### UC-3: Consume Event in MassTransit Service
**Actor**: Backend Developer
**Goal**: Subscribe to and process an event
**Preconditions**: Event exists in registry, service scaffolded
**Steps**:
1. Reference generated contracts NuGet package
2. Import event type: `using EventContracts.Orders.V1;`
3. Create consumer class implementing `IConsumer<OrderCreated>`
4. Register consumer in MassTransit configuration
5. CDK reads metadata.json, adds service to consumers list
6. CDK creates binding from exchange to service's queue
7. Deploy service

**Postconditions**: 
- Service receives events
- Routing configured automatically
- Type safety enforced at compile time

**Alternative Flows**: 
- Event not in registry → cannot consume (no types available)
- DLQ triggers → investigate message format mismatch

### UC-4: Generate Infrastructure from Registry
**Actor**: Developer (not implemented; no infrastructure generator is in this repository)
**Goal**: Deploy Amazon MQ resources for new domain
**Preconditions**: Events defined for domain, CDK configured
**Steps**:
1. CDK stack loads schemas from `events/{domain}/`
2. For each event:
   - Create exchange if not exists
   - For each consumer in metadata:
     - Create queue if not exists
     - Create binding with routing key
     - Create DLQ with retry policy
3. Generate IAM role for producer service
4. Run `cdk deploy`

**Postconditions**: 
- All infrastructure provisioned
- Routing rules match metadata
- No manual broker configuration needed

**Alternative Flows**: 
- Broker at capacity → scale Amazon MQ instance
- Conflicting queue names → fix naming convention

## Data Model

### Entity: Event Schema (schema.json)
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
      "format": "uuid"
    },
    "totalAmount": {
      "type": "number",
      "minimum": 0
    },
    "currency": {
      "type": "string",
      "pattern": "^[A-Z]{3}$"
    },
    "createdAt": {
      "type": "string",
      "format": "date-time"
    }
  },
  "required": ["orderId", "customerId", "totalAmount", "currency", "createdAt"],
  "additionalProperties": false
}
```

### Entity: Metadata (metadata.json)
```json
{
  "owner": "orders-service",
  "domain": "orders",
  "eventName": "OrderCreated",
  "version": "v1",
  "status": "active",
  "introducedIn": "2026-03-05",
  "consumers": [
    "billing-service",
    "shipping-service",
    "analytics-service"
  ],
  "notes": "Initial version. Additive changes only."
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
    DateTimeOffset CreatedAt
);
```

## Message Broker Design

### Exchange Strategy
- **Type**: Topic exchanges for flexible routing
- **Naming**: `{domain}.events` (e.g., `orders.events`)
- **Durability**: Durable (survives broker restarts)
- **Auto-delete**: False

### Queue Strategy
- **Naming**: `{service}.{domain}.{eventName}` (e.g., `billing.orders.OrderCreated`)
- **Durability**: Durable
- **Exclusive**: False
- **Auto-delete**: False
- **TTL**: 7 days for DLQ messages

### Routing Keys
- **Format**: `{domain}.{EventName}.{version}` (e.g., `orders.OrderCreated.v1`)
- **Wildcard subscriptions**: `orders.#` subscribes to all orders events

### MassTransit Configuration
```csharp
services.AddMassTransit(x =>
{
    x.AddConsumer<OrderCreatedConsumer>();
    
    x.UsingRabbitMq((context, cfg) =>
    {
        cfg.Host("amqps://broker.mq.amazonaws.com", h =>
        {
            h.Username("username");
            h.Password("password");
        });
        
        cfg.ConfigureEndpoints(context);
    });
});
```

### Publishing Pattern
```csharp
public class OrderService
{
    private readonly IPublishEndpoint _publishEndpoint;
    
    public async Task CreateOrder(CreateOrderRequest request)
    {
        // ... business logic
        
        await _publishEndpoint.Publish(new OrderCreated(
            orderId: order.Id,
            customerId: order.CustomerId,
            totalAmount: order.TotalAmount,
            currency: "EUR",
            createdAt: DateTimeOffset.UtcNow
        ));
    }
}
```

## CDK Integration Architecture

### Code Generation Flow
1. CDK reads schema.json from Git
2. Parses JSON Schema into AST
3. Generates C# record with properties matching schema
4. Publishes contracts to internal NuGet feed
5. Services reference contracts package

### Infrastructure Provisioning Flow
1. CDK scans `events/` directory
2. For each metadata.json:
   - Create MessageContract construct
   - Load producer/consumer info
3. Generate RabbitMQ resources:
   - Exchange per domain
   - Queue per consumer
   - Binding per event-consumer pair
4. Generate IAM roles for producers
5. Deploy via CloudFormation

## Out of Scope

- Schema registry UI (Git-based workflow only for now)
- Real-time event replay (Amazon MQ limitation)
- Long-term event storage (use separate archival solution)
- Analytics pipelines (Kafka better suited)
- Multi-region message routing
- Schema evolution automation (manual PR-based for safety)
- Event versioning beyond major versions (v1, v2 only)

## Future Considerations

- Web UI for schema browsing and search
- Visual event flow diagrams (producer → consumers)
- Event lineage tracking (correlation IDs)
- Automated consumer detection via static analysis
- Schema evolution suggestions based on common patterns
- Integration with OpenAPI specs for sync-async correlation
- Dead letter queue analytics and monitoring
- Event replay capability (requires external storage)
- Multi-tenancy support for event isolation
- Schema versioning with semantic versioning (v1.2.3)

## Success Metrics

- **Adoption**: 80%+ of services using generated contracts within 6 months
- **Discovery**: New developers find events in < 5 minutes
- **Governance**: 100% of events have defined owner and consumers
- **Quality**: 0 production incidents due to schema mismatch
- **Velocity**: Reduce event integration time from 2 days to 2 hours
- **Consistency**: 100% naming convention compliance
- **Automation**: 90%+ of broker resources managed by CDK

## Risks and Mitigations

### Risk: Governance Bottleneck
**Impact**: PRs pile up, teams blocked
**Mitigation**: 
- Domain ownership model (each domain has approver)
- Automated validation reduces review burden
- 24-hour SLA for PR reviews

### Risk: Teams Bypassing Registry
**Impact**: Shadow events, broken contracts
**Mitigation**: 
- CDK validates events against registry at deployment
- Block deployments if unknown event detected
- Education and documentation

### Risk: Over-Versioning
**Impact**: Version fatigue, maintenance burden
**Mitigation**: 
- Clear guidelines: additive = same version, breaking = new version
- Deprecation lifecycle (warn → sunset → remove)
- Automated compatibility checks prevent unnecessary versions

### Risk: Amazon MQ Operational Overhead
**Impact**: Maintenance windows, scaling challenges
**Mitigation**: 
- Use managed Amazon MQ (AWS handles patching)
- Monitor queue depths and consumer lag
- Autoscaling for consumers, not broker

## Open Questions

- [ ] Should we enforce schema-first or code-first for contract generation?
- [ ] How do we handle event deprecation rollout (timeline, notifications)?
- [ ] What's the NuGet package versioning strategy (semver? calendar?)
- [ ] Do we need separate registries per environment (dev/staging/prod)?
- [ ] How do we handle cross-domain events (e.g., billing emitting order event)?
- [ ] Should metadata.json track SLAs for event processing?
- [ ] What's the process for emergency schema hotfixes?
- [ ] Do we need schema validation at runtime (in addition to CI)?
