# Event Registry

![CI Status](https://img.shields.io/badge/CI-passing-brightgreen)
![Schema Count](https://img.shields.io/badge/schemas-5-blue)
![Latest Version](https://img.shields.io/badge/version-1.0.0-blue)

A central, Git-based event registry that is the source of truth for domain events in a message-driven system using Amazon MQ and MassTransit.

## 📁 Repository Structure

```
event-registry/
├── README.md
├── .github/
│   ├── copilot-instructions.md    # Copilot guidance
│   └── workflows/
│       ├── schema-validation.yml      # CI validation pipeline
│       ├── compatibility-check.yml    # Backward compatibility checks
│       ├── contract-generation.yml    # .NET contract generation
│       └── content-check.yml          # Tracked-file term check
├── docs/
│   ├── PROJECT_SPEC.md            # Detailed specification
│   └── PRESENTATION.md            # Stakeholder presentation
├── conventions/
│   ├── naming.md                  # Naming conventions
│   ├── versioning.md              # Versioning rules
│   ├── schema-guidelines.md       # JSON Schema standards
│   └── governance.md              # Change approval process
├── events/
│   ├── orders/
│   │   ├── OrderCreated/
│   │   │   ├── v1/                # Version 1
│   │   │   │   ├── schema.json
│   │   │   │   ├── metadata.json
│   │   │   │   └── examples/
│   │   │   └── v2/                # Version 2 (example)
│   │   └── OrderCancelled/
│   ├── billing/
│   │   └── InvoiceIssued/
│   └── shipping/
│       └── ShipmentDispatched/
├── tools/
│   ├── validate-schema.js         # Schema validation
│   ├── check-compatibility.js     # Breaking change detection
│   ├── package.json
│   └── generate-contracts/
│       └── README.md
```

## 🚀 Quick Start

### Prerequisites

- Node.js 20+
- .NET 10+ (for contract generation)
- AWS CDK 2.x (for infrastructure)
- Git

### Clone and Setup

```bash
git clone <repository-url>
cd event-registry

# Install validation tools
cd tools
npm install
```

### Validate Schemas

```bash
# Validate all schemas
npm run validate

# Check naming conventions
npm run validate-naming

# Validate example payloads
npm run validate-examples
```

### Adding a New Event

1. **Create directory structure**:
   ```bash
   mkdir -p events/{domain}/{EventName}/v1/examples
   ```

2. **Create `schema.json`** (see [conventions/schema-guidelines.md](conventions/schema-guidelines.md))

3. **Create `metadata.json`**:
   ```json
   {
     "owner": "your-service",
     "domain": "your-domain",
     "eventName": "EventName",
     "version": "v1",
     "status": "active",
     "introducedIn": "2026-03-06",
     "consumers": ["consumer-service-1"],
     "notes": "Description of the event"
   }
   ```

4. **Create `examples/sample.json`** with valid payload

5. **Validate locally**:
   ```bash
   node tools/validate-schema.js events/{domain}/{EventName}/v1/schema.json
   ```

6. **Submit PR** for review

## 📋 Example Events

### OrderCreated

A complete example showing how to define an event:

- **Schema**: [events/orders/OrderCreated/v1/schema.json](events/orders/OrderCreated/v1/schema.json)
- **Metadata**: [events/orders/OrderCreated/v1/metadata.json](events/orders/OrderCreated/v1/metadata.json)
- **Example**: [events/orders/OrderCreated/v1/examples/sample.json](events/orders/OrderCreated/v1/examples/sample.json)

## 📖 Documentation

- **[Project Specification](docs/PROJECT_SPEC.md)** - Detailed requirements and use cases
- **[Naming Conventions](conventions/naming.md)** - Event naming rules
- **[Versioning Guide](conventions/versioning.md)** - How to version events
- **[Schema Guidelines](conventions/schema-guidelines.md)** - JSON Schema standards
- **[Governance Model](conventions/governance.md)** - PR review process and the content-check secret
- **[Presentation](docs/PRESENTATION.md)** - Stakeholder deck

## 🔧 Tools

### Schema Validation

```bash
node tools/validate-schema.js <path-to-schema>
node tools/validate-schema.js --all
node tools/validate-schema.js --check-naming
node tools/validate-schema.js --validate-examples
```

### Compatibility Check

```bash
node tools/check-compatibility.js <schema-path> origin/main
node tools/check-compatibility.js --all
node tools/check-compatibility.js --changed-only
```

### Contract Generation

Generates C# record classes from JSON Schema definitions with the default namespace `EventContracts.*`

**Features:**
- Targets .NET 10 with implicit usings enabled
- Generates strongly-typed records with proper nullability
- Supports nested classes, enums, and collections
- Automatic build validation after generation

```bash
# Generate all C# contracts (default namespace: EventContracts)
node tools/generate-contracts/dotnet-generator.js --output ./generated

# Generate single event
node tools/generate-contracts/dotnet-generator.js \
  --event events/orders/OrderCreated/v1/schema.json \
  --output ./generated

# Custom namespace and version
node tools/generate-contracts/dotnet-generator.js \
  --output ./generated \
  --namespace Acme.EventContracts \
  --version 2.0.0 \
  --company "Acme Corporation" \
  --authors "Engineering Team"
```

**CLI Options:**
- `--output <dir>` - Output directory (required)
- `--event <path>` - Generate single event schema
- `--namespace <ns>` - Base namespace (default: `EventContracts`)
- `--version <ver>` - NuGet package version (default: `1.0.0`)
- `--company <name>` - Company name (default: `Carlos Souto`)
- `--authors <name>` - Package authors (default: `Carlos Souto`)

**Default Namespace Configuration:**
- Base namespace: `EventContracts` 
- Generated namespaces: `EventContracts.Orders`, `EventContracts.Billing`, `EventContracts.Shipping`
- Configured in: [tools/generate-contracts/type-mapper.js](tools/generate-contracts/type-mapper.js) and [tools/generate-contracts/schema-parser.js](tools/generate-contracts/schema-parser.js)

### Consumer Scaffolding

Generates MassTransit consumer boilerplate for services that consume events. Reads `metadata.json` files to determine which services consume which events.

**Features:**
- Generates consumer classes implementing `IConsumer<TEvent>`
- Includes logging and error handling structure
- Deduplicates multiple event versions (generates one consumer per event type)
- Creates project file with MassTransit and required dependencies
- Generates comprehensive README with setup instructions

```bash
# Generate consumers for a specific service
node tools/generate-consumers/consumer-generator.js \
  --output ./generated \
  --service billing-service

# Generate consumers for all services
node tools/generate-consumers/consumer-generator.js \
  --output ./generated \
  --all-services

# Custom namespace
node tools/generate-consumers/consumer-generator.js \
  --output ./generated \
  --service billing-service \
  --namespace Acme.BillingService.EventConsumers

# Using npm scripts
npm run generate-consumers -- --service billing-service
npm run generate-consumers-all
```

**CLI Options:**
- `--output <dir>` - Output directory (required)
- `--service <name>` - Generate consumers for specific service
- `--all-services` - Generate consumers for all services
- `--namespace <ns>` - Custom namespace (default: `<ServiceName>.Consumers`)

**Generated Structure:**
```
generated/
└── billing-service/
    ├── BillingService.Consumers.csproj
    ├── README.md
    └── Consumers/
        ├── OrderCreatedConsumer.cs
        └── OrderCancelledConsumer.cs
```

**Example Consumer:**
```csharp
public class OrderCreatedConsumer : IConsumer<OrderCreated>
{
    private readonly ILogger<OrderCreatedConsumer> _logger;

    public OrderCreatedConsumer(ILogger<OrderCreatedConsumer> logger)
    {
        _logger = logger;
    }

    public async Task Consume(ConsumeContext<OrderCreated> context)
    {
        var message = context.Message;
        
        // TODO: Implement your business logic here
        await Task.CompletedTask;
    }
}
```

### NuGet Publishing

Publish generated contracts to a NuGet feed for consumption by services.

**Features:**
- Automatic packing with metadata and symbols
- Support for multiple feeds (nuget.org, Azure Artifacts, GitHub Packages)
- Semantic versioning
- Dry-run mode for validation

```bash
# Publish to nuget.org
node tools/publish-nuget.js \
  --output ./generated \
  --version 1.2.0 \
  --api-key <your-api-key>

# Publish to Azure Artifacts
node tools/publish-nuget.js \
  --output ./generated \
  --version 1.2.0 \
  --feed https://pkgs.dev.azure.com/myorg/myproject/_packaging/myfeed/nuget/v3/index.json \
  --api-key <pat>

# Publish to GitHub Packages
node tools/publish-nuget.js \
  --output ./generated \
  --version 1.2.0 \
  --feed https://nuget.pkg.github.com/myorg/index.json \
  --api-key <github-token>

# Dry run (pack without publishing)
node tools/publish-nuget.js \
  --output ./generated \
  --version 1.2.0 \
  --dry-run

# Using npm scripts
npm run publish-nuget -- --version 1.2.0 --api-key <key>
npm run publish-nuget-dry-run -- --version 1.2.0
```

**CLI Options:**
- `--output <dir>` - Output directory containing generated contracts (required)
- `--version <ver>` - Package version (default: uses version from csproj)
- `--feed <url>` - NuGet feed URL (default: nuget.org)
- `--api-key <key>` - NuGet API key (or set `NUGET_API_KEY` env var)
- `--skip-build` - Skip building before packing
- `--dry-run` - Pack but don't publish

**CI/CD Integration:**

```yaml
# GitHub Actions example
- name: Publish to NuGet
  run: |
    node tools/publish-nuget.js \
      --output ./generated \
      --version ${{ github.ref_name }} \
      --api-key ${{ secrets.NUGET_API_KEY }}
  env:
    NUGET_API_KEY: ${{ secrets.NUGET_API_KEY }}
```

**Package Metadata:**
- **PackageId**: `EventContracts`
- **Authors**: Carlos Souto
- **Company**: Carlos Souto
- **License**: MIT
- **Tags**: events, domain-events, contracts, masstransit, rabbitmq, amazonmq, messaging

## 🎯 Goals

- ✅ Single source of truth for all domain events
- ✅ Enforce backward-compatible schema evolution
- ✅ Automate .NET contract generation
- ✅ Automate Amazon MQ infrastructure provisioning
- ✅ Improve discoverability and developer experience
- ✅ Reduce integration bugs and onboarding time

## 🏗️ Architecture

```
Git Repository → CI Validation → CDK Generation → Infrastructure + Contracts
     ↓               ↓                ↓                    ↓
  Events/        Schema OK?      NuGet Package      Amazon MQ Queues
  Domains        Naming OK?      .NET Records       Exchanges/Bindings
                 Examples OK?    MassTransit        IAM Policies
```

## 📝 TODO

### Phase 1: Validation Tools (Week 1-2)
- [x] Implement full schema validation in `validate-schema.js`
  - [x] Validate against JSON Schema meta-schema
  - [x] Check required top-level fields
  - [x] Validate naming conventions (PascalCase, camelCase)
  - [x] Check for anti-patterns
- [x] Implement compatibility checker in `check-compatibility.js`
  - [x] Detect removed required fields
  - [x] Detect type changes
  - [x] Detect renamed properties
  - [x] Detect added constraints
- [ ] Add unit tests for validation tools
- [x] Generate validation reports (JSON/Markdown)

### Phase 2: CI/CD Pipeline (Week 2-3)
- [ ] Setup GitHub Actions / GitLab CI
- [ ] Configure CODEOWNERS for domain ownership
- [ ] Add PR templates
- [ ] Setup automated schema validation on PRs
- [ ] Setup compatibility checks on PRs
- [ ] Add status badges to README
- [ ] Configure branch protection rules

### Phase 3: Contract Generation (Week 3-5)
- [x] Implement .NET contract generator
  - [x] Create Handlebars templates
  - [x] Map JSON Schema types to C# types
  - [x] Generate XML documentation from descriptions
  - [x] Handle nullable types
  - [x] Support nested objects and arrays
- [x] Create .csproj template for EventContracts
- [x] Setup NuGet package publishing
- [x] Generate MassTransit consumer scaffolding
- [ ] Add tests for generated contracts

### Phase 4: CDK Integration (Week 5-7)
- [ ] Create CDK constructs for message contracts
- [ ] Implement schema loader (read from registry)
- [ ] Generate RabbitMQ resources
  - [ ] Exchanges (per domain)
  - [ ] Queues (per consumer)
  - [ ] Bindings (routing rules)
  - [ ] DLQs and retry policies
- [ ] Generate IAM policies for producers
- [ ] Add CDK deployment pipeline
- [ ] Create CDK construct documentation

### Phase 5: Documentation & Tooling (Week 7-8)
- [ ] Create migration guide templates
- [ ] Add CONTRIBUTING.md
- [ ] Create event discovery tool/script
- [ ] Generate schema catalog (HTML/Markdown)
- [ ] Add examples for each convention document
- [ ] Create onboarding guide for new team members
- [ ] Record demo video

### Phase 6: Pilot & Rollout (Week 8-12)
- [ ] Onboard Orders domain (3-5 events)
- [ ] Migrate existing OrderCreated event
- [ ] Train orders team
- [ ] Gather feedback and iterate
- [ ] Onboard Billing domain
- [ ] Onboard Shipping domain
- [ ] Document lessons learned
- [ ] Establish support rotation

### Future Enhancements
- [ ] Web UI for schema browsing
- [ ] Event lineage visualization
- [ ] Automated consumer detection via static analysis
- [ ] Schema evolution suggestions
- [ ] Integration with OpenAPI specs
- [ ] Dead letter queue analytics
- [ ] Event replay capability (requires external storage)
- [ ] Multi-tenancy support

## 🤝 Contributing

1. Read [conventions/governance.md](conventions/governance.md)
2. Follow [conventions/schema-guidelines.md](conventions/schema-guidelines.md)
3. Validate locally before submitting PR
4. Include clear PR description
5. Get domain owner approval

## 📊 Current Status

| Domain | Events | Status |
|--------|--------|--------|
| Orders | 2 | ✅ Active |
| Billing | 1 | ✅ Active |
| Shipping | 1 | ✅ Active |

## 🔗 Related Projects

- **Orders Service** - Producer of order events
- **Billing Service** - Producer of billing events, consumer of order events
- **Shipping Service** - Producer of shipping events, consumer of order events
- **Platform CDK** - Infrastructure as code using event registry

## 📄 License

MIT

## 📧 Contact

- **Maintainer**: Carlos Souto
- **Repository**: https://github.com/seesharpdev/event-registry
- **Documentation**: See [docs/](docs/) folder
