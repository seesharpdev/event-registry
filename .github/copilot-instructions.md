# GitHub Copilot Instructions

## Project Context

This is a Git-based event registry for a message-driven system using Amazon MQ (RabbitMQ) and MassTransit. It is the source of truth for domain events, and it extends contract-first discipline to asynchronous messaging.

## Architecture Preferences

- **Architecture Pattern**: Event-Driven Microservices with Message Broker
- **Code Organization**: Domain-based grouping (events/{domain}/{EventName}/{version})
- **Design Patterns**: 
  - Repository pattern for schema storage
  - Factory pattern for contract generation
  - Strategy pattern for different message brokers
  - Builder pattern for CDK constructs

## Coding Conventions

### Naming Conventions
- **Event Names**: PascalCase (e.g., OrderCreated, InvoiceIssued)
- **Domain Folders**: lowercase (e.g., orders, billing, shipping)
- **Version Folders**: v1, v2, v3 (lowercase v + integer)
- **Schema Files**: schema.json, metadata.json (lowercase)
- **TypeScript Files**: kebab-case (e.g., validate-schema.ts)
- **CDK Constructs**: PascalCase (e.g., MessageContract, RabbitMqQueue)
- **Generated .NET Classes**: PascalCase matching event name
- **JSON Properties**: camelCase (e.g., orderId, customerId)

### Code Style
- **TypeScript**: 2 spaces, single quotes, semicolons required, max 100 chars
- **.NET**: 4 spaces, C# conventions, max 120 chars
- **JSON**: 2 spaces, strict JSON formatting

### Comments & Documentation
- Use JSDoc for all TypeScript functions and classes
- XML comments for .NET generated contracts
- Inline comments for schema validation logic only
- Every schema.json must have title and description fields
- Every property in schema must have description

## Technology Specifics

### Language Versions
- Node.js 22+ (CI uses the version in `.node-version`, currently 24)
- TypeScript 5.x
- .NET 10+
- AWS CDK 2.x

### Key Libraries/Frameworks
- **AWS CDK**: Infrastructure as code, contract generation
- **MassTransit**: Message routing, serialization, consumers
- **Amazon MQ**: RabbitMQ-based message broker
- **ajv**: JSON Schema validation in CI pipeline
- **json-schema-diff**: Backward compatibility checking
- **ts-node**: TypeScript execution for tools

### Testing
- **Framework**: Jest for TypeScript, xUnit for .NET
- **Coverage target**: 80%+ for validation tools
- **Test file naming**: *.test.ts, *.Tests.cs
- **Schema testing**: Validate against examples in CI

## Domain Model

### Core Entities
- **Event Schema**: JSON Schema definition with $schema, title, description, properties, required
- **Metadata**: Owner, domain, eventName, version, status, consumers, introducedIn, notes
- **Domain**: Logical grouping of related events (orders, billing, shipping)
- **Version**: Immutable snapshot of event schema (v1, v2, etc.)
- **Consumer**: Service that subscribes to and processes an event
- **Producer**: Service that emits an event

## Important Guidelines

- **Backward Compatibility**: Only additive changes allowed in same major version
- **Versioning**: Breaking changes require new version folder (v1 → v2)
- **Required Fields**: orderId/entityId and timestamps. Do not add correlationId to a schema: the CloudEvents envelope headers carry it (conventions/envelope.md)
- **Immutability**: Published schemas (merged to main) are immutable
- **Ownership**: Every event must have a clear owner service
- **Examples Required**: Every schema must include at least one example
- **No Breaking Changes**: Use new event names instead of modifying existing
- **ISO Standards**: Use ISO 8601 for dates, ISO 4217 for currencies
- **UUIDs**: Use UUIDs for entity identifiers, not integers

## What to Avoid

- Removing required fields from existing schemas
- Changing property types (string → number)
- Renaming properties
- Making optional fields required
- Using proprietary formats (prefer ISO standards)
- Embedding large payloads (use references)
- Circular dependencies between events
- Generic event names (use domain-specific names)

## Error Handling

- CI pipeline fails on schema validation errors
- CI pipeline fails on backward compatibility violations
- CDK deployment blocks if contract drift detected
- Validation errors must include clear remediation steps
- Schema validation uses ajv strict mode

## Security Considerations

- No PII in event examples (use fake/anonymized data)
- Sensitive fields should be documented in metadata
- Access control on repository (PR reviews required)
- IAM roles for publishing managed by CDK
- Audit trail via Git history
