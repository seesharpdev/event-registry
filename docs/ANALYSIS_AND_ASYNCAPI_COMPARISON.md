# Event Registry — Analysis & AsyncAPI Comparison

> Generated: July 2026  
> Scope: Full repository review, improvement recommendations, and strategic comparison with AsyncAPI 3.0

---

## Table of Contents

1. [Current State Assessment](#1-current-state-assessment)
2. [Strengths](#2-strengths)
3. [Identified Issues & Bugs](#3-identified-issues--bugs)
4. [Improvement Recommendations](#4-improvement-recommendations)
5. [AsyncAPI Comparison](#5-asyncapi-comparison)
6. [Decision Guidance](#6-decision-guidance)

---

## 1. Current State Assessment

### Architecture Overview

The registry is a **Git-native, schema-first event catalog** built on three pillars:

| Pillar | Implementation |
|--------|---------------|
| **Schema store** | JSON Schema Draft 2020-12 files under `events/{domain}/{EventName}/v{n}/` |
| **Governance** | PR-based review + automated CI validation (ajv + custom compatibility checker) |
| **Artifact generation** | Node.js + Handlebars templates producing C# records and MassTransit consumer boilerplate |

### Inventory (as of latest report)

| Item | Count |
|------|-------|
| Registered events | 5 active (plus 1 test fixture under `events/test/`) |
| Domains | 3 (`orders`, `billing`, `shipping`) plus a `test` domain for validation fixtures |
| Multi-version events | 1 (`OrderCreated` — v1, v2) |
| Generated service consumers | 7 services scaffolded |
| .NET contract generation failures | 1 (test fixture, expected) |

### Completed Phases

- [x] Phase 1 — Git-based schema store with domain/version structure  
- [x] Phase 2 — CI validation pipeline (schema, naming, examples, compatibility)  
- [x] Phase 3 — .NET contract generation + NuGet publishing + consumer scaffolding  
- [ ] Phase 4 — CDK integration for Amazon MQ infrastructure (pending)

---

## 2. Strengths

### Schema Quality
- Enforces **JSON Schema Draft 2020-12** with `additionalProperties: false` — consumers can safely assume only documented fields exist.
- Every property requires a `description`, validated in CI.
- Anti-pattern detection (integer IDs, generic property names, missing UUID formats) runs automatically.

### Governance Model
- Backward-compatibility is enforced in CI via a custom checker (`tools/check-compatibility.js`) before PRs merge — breaking changes cannot slip through undetected. (Note: `json-schema-diff` is a declared dependency and is imported, but the analysis logic is entirely custom; the dependency could be removed or actually used.)
- Distributed domain ownership with a clear approval chain is well-documented in `conventions/governance.md`.
- Git history provides a complete, tamper-evident audit trail with no additional tooling required.

### Code Generation
- C# records are strongly typed from the source schema — no handwritten contracts, no drift.
- Consumer scaffolding reads `metadata.json` to know which services consume which events — no manual wiring.
- Handlebars templates are cleanly separated from generation logic, making template changes low-risk.

### Developer Experience
- Single `npm run validate` covers schema correctness, naming conventions, and example payloads.
- Local validation runs in seconds, catching issues before a PR is opened.
- Clear, actionable error messages in validation output.

---

## 3. Identified Issues & Bugs

### Bug: Multi-version contracts overwrite each other

**Severity: High**

In `tools/generate-contracts/dotnet-generator.js`, the output path is built from the namespace and class name only — the schema version parsed from the event path is never used. Both `OrderCreated/v1` and `OrderCreated/v2` therefore produce the same output path:

```
generated/EventContracts/Orders/OrderCreated.cs
```

The v2 contract silently overwrites v1. Consumers that depend on v1 types get v2 silently. The output path must include the version segment (e.g., `Orders/OrderCreated_v1.cs` or separate namespaces `EventContracts.Orders.V2`).

---

### Bug: CI uses .NET 8 but generated projects target .NET 10

**Severity: High**

`.github/workflows/contract-generation.yml` pins:
```yaml
dotnet-version: '8.0.x'
```

`.github/copilot-instructions.md` specifies **.NET 10+**, and the generated `.csproj` template (`tools/generate-contracts/templates/csproj.hbs`) already targets `net10.0`. Building a `net10.0` project with an 8.0 SDK fails outright (NETSDK1045), so the contract-generation pipeline cannot succeed as configured. (Note: `docs/PROJECT_SPEC.md` does not pin a .NET version.)

---

### Bug: Contract-generation CI references project files that are never generated

**Severity: High**

`.github/workflows/contract-generation.yml` builds, tests, and packs:

```
generated/dotnet/EventRegistry.Contracts.csproj
generated/dotnet/EventRegistry.Contracts.Tests.csproj
```

But `dotnet-generator.js` emits `EventContracts/EventContracts.csproj` (nested one level deeper) and generates no test project at all. Every step after generation — `dotnet build`, `dotnet test`, `dotnet pack` — will fail because the referenced files do not exist.

---

### Bug: CI calls a CDK generator that does not exist

**Severity: High**

The `generate-cdk-constructs` job in `.github/workflows/contract-generation.yml` runs:

```bash
node tools/generate-contracts/cdk-generator.js --output ./generated/cdk
```

There is no `cdk-generator.js` in `tools/generate-contracts/` — CDK integration is Phase 4 and has not been started. The job fails immediately. It should be removed or disabled until Phase 4 delivers the generator.

---

### Issue: README badges are hardcoded

**Severity: Low**

```markdown
![Schema Count](https://img.shields.io/badge/schemas-5-blue)
```

The count is static and will drift as events are added. This should be generated dynamically (e.g., via a `shields.io/endpoint` pointing to a JSON file updated in CI).

---

### Issue: Consumer generation has no CI step

**Severity: Medium**

Consumer scaffolding (`tools/generate-consumers/`) was just added with npm scripts and documentation, but there is no CI workflow to regenerate or validate the generated consumer files on schema changes. The generated files in `generated/*/Consumers/` can drift from the registry.

---

### Bug: `--verify-versions` flag referenced in CI is not implemented

**Severity: High**

`.github/workflows/compatibility-check.yml` calls:
```bash
node tools/check-compatibility.js --verify-versions
```

`tools/check-compatibility.js` does not implement this flag. Its CLI falls through to the single-schema code path, treats `--verify-versions` as a schema file path, prints `Schema file not found`, and exits with code 1 — so the "Verify version increment" step fails on **every** PR that touches `events/**/*.json`, regardless of whether the changes are breaking. The flag must either be implemented or the CI step removed/replaced (e.g., with `--changed-only`).

---

### Issue: No `correlationId` enforcement

**Severity: Medium**

`conventions/schema-guidelines.md` recommends `correlationId` for distributed tracing, but the schema validation tool does not warn when it is absent — and **no registered event schema currently defines it**. This makes production incident investigation across services harder.

---

### Issue: Status lifecycle not enforced in tooling

**Severity: Low**

`metadata.json` supports four statuses: `active`, `deprecated`, `sunset`, `retired`. The validator confirms the value is one of these, but there is no automation around lifecycle transitions:
- No warning when consumers reference a `deprecated` event.
- No CI block when a `retired` event is referenced by a service.
- No `deprecatedIn` / `sunsetDate` fields to communicate timelines.

---

## 4. Improvement Recommendations

### P0 — Fix before next release

#### 4.1 Fix multi-version contract output paths

Namespace generated contracts by version to prevent overwrites:

```
EventContracts.Orders.V1.OrderCreated
EventContracts.Orders.V2.OrderCreated
```

Update `dotnet-generator.js` to include the version in both the namespace and the output file path. Update the NuGet package to export all version namespaces.

#### 4.2 Fix the contract-generation CI workflow

The workflow is currently broken in three independent ways (see Section 3):

1. Update `.github/workflows/contract-generation.yml` to install the SDK matching the generated `net10.0` target:

```yaml
dotnet-version: '10.0.x'
```

2. Point the build/test/pack steps at the project the generator actually emits (`generated/dotnet/EventContracts/EventContracts.csproj`), and either generate a test project or drop the `dotnet test` step until one exists.

3. Remove or disable the `generate-cdk-constructs` job until the Phase 4 CDK generator exists.

#### 4.2a Fix or remove the `--verify-versions` CI step

Either implement `--verify-versions` in `tools/check-compatibility.js` (verify that breaking changes come with a version-folder increment) or replace the CI step with the existing `--changed-only` mode. As written, the step fails every schema PR.

---

### P1 — Near-term improvements

#### 4.3 Add consumer generation CI workflow

Create `.github/workflows/consumer-generation.yml` that runs on `push` to `main` when `events/**/*.json` changes. It should regenerate all consumer scaffolding and commit the result, or open a PR with the diff.

```yaml
- name: Regenerate consumers
  run: node tools/generate-consumers/consumer-generator.js --output ./generated --all-services
```

#### 4.4 Add a machine-readable event index

Generate a `generated/event-index.json` in CI — a flat list of all events with their metadata — so tools (portals, dashboards, IDEs) can consume it without walking the filesystem:

```json
[
  {
    "domain": "orders",
    "eventName": "OrderCreated",
    "version": "v1",
    "status": "active",
    "owner": "orders-service",
    "consumers": ["billing-service", "shipping-service", "analytics-service"]
  }
]
```

This also enables dynamic README badge counts via a `shields.io/endpoint`.

#### 4.5 Enforce `correlationId` in schema validation

Add a check in `validate-schema.js` that warns (or errors) when a schema does not define a `correlationId` or equivalent tracing property. This can be a convention warning rather than a hard failure to ease adoption.

#### 4.6 Add `deprecatedIn` and `sunsetDate` to metadata

Extend the metadata schema:
```json
{
  "status": "deprecated",
  "deprecatedIn": "2026-06-01",
  "sunsetDate": "2026-12-01",
  "replacedBy": "orders/OrderCreated/v2"
}
```

Update the validator to:
- Warn when a consumer references a deprecated event.
- Block merges when a consumer references a retired event.

#### 4.7 Add CODEOWNERS

Create `.github/CODEOWNERS` to enforce domain ownership in GitHub:
```
events/orders/    @orders-team
events/billing/   @billing-team
events/shipping/  @shipping-team
```

Without this, the governance model documented in `conventions/governance.md` is not automatically enforced by GitHub.

#### 4.8 Add a PR template

Create `.github/pull_request_template.md` to guide contributors to include the right information (schema path, backward compatibility check output, test evidence).

---

### P2 — Strategic improvements

#### 4.9 Event portal / discovery UI

The biggest discoverability gap is the lack of a browsable catalog. Options in order of effort:

| Option | Effort | Outcome |
|--------|--------|---------|
| GitHub Pages from generated index | Low | Searchable static site |
| Backstage Software Catalog plugin | Medium | Full developer portal |
| AsyncAPI Studio + asyncapi.yml adapter | Medium | Industry-standard UI |
| Custom portal (Next.js) | High | Full control |

A GitHub Pages static site generated from `event-index.json` would cover 80% of discoverability needs with minimal ongoing maintenance.

#### 4.10 Secret and dependency scanning

Add to CI:
- `actions/dependency-review-action` on PRs (blocks vulnerable dependencies).
- `trufflesecurity/trufflehog` or GitHub secret scanning on all pushes (prevent PII or credentials in examples).

#### 4.11 Test coverage for tooling

`tools/package.json` includes Jest but there are no tests for `consumer-generator.js` or the contract generator. Add integration tests that:
1. Run generation against the example event schemas.
2. Assert the output files match snapshots.
3. Assert the generated C# compiles.

#### 4.12 Standard event envelope

Consider defining a standard envelope that wraps all event payloads, enforcing tracing, versioning, and source metadata at the transport level rather than requiring each schema to repeat these fields:

```json
{
  "specVersion": "1.0",
  "id": "<uuid>",
  "source": "orders-service",
  "type": "orders.OrderCreated.v1",
  "time": "2026-07-22T10:00:00Z",
  "correlationId": "<uuid>",
  "data": { /* event-specific payload */ }
}
```

This mirrors the **CloudEvents** specification, which has native MassTransit support.

---

## 5. AsyncAPI Comparison

[AsyncAPI](https://www.asyncapi.com/) is the open standard for describing event-driven APIs, analogous to OpenAPI for REST. Version 3.0 is the current stable specification.

### What AsyncAPI Is

An AsyncAPI document is a single YAML/JSON file that describes:
- **Channels** — logical addresses where messages are exchanged (queues, topics, exchanges).
- **Operations** — `send` or `receive` operations on those channels.
- **Messages** — the payload schemas (can embed JSON Schema, Avro, or Protobuf).
- **Servers** — the broker endpoints (AMQP, Kafka, MQTT, etc.) with bindings.
- **Components** — reusable schemas, messages, security schemes.

```yaml
# asyncapi.yml — minimal example
asyncapi: '3.0.0'
info:
  title: Orders Events
  version: '1.0.0'
channels:
  orders/OrderCreated:
    address: orders.OrderCreated
    messages:
      orderCreated:
        $ref: '#/components/messages/OrderCreated'
operations:
  sendOrderCreated:
    action: send
    channel:
      $ref: '#/channels/orders~1OrderCreated'
components:
  messages:
    OrderCreated:
      payload:
        $ref: './events/orders/OrderCreated/v1/schema.json'
```

### Side-by-Side Comparison

| Dimension | This Solution | AsyncAPI 3.0 |
|-----------|--------------|--------------|
| **Schema format** | JSON Schema Draft 2020-12 (raw files) | AsyncAPI spec wrapping JSON Schema / Avro / Protobuf |
| **Transport description** | Not in schemas; CDK reads `metadata.json` to wire queues | First-class: channels, servers, bindings all in one document |
| **Multi-protocol support** | RabbitMQ / AMQP only | AMQP, Kafka, MQTT, WebSocket, SNS/SQS, Redis Pub/Sub, and more |
| **Code generation** | Custom Node.js + Handlebars (.NET only) | `asyncapi-generator` with 30+ official templates (Go, Java, Python, .NET, Node.js, …) |
| **Documentation generation** | README per event, no HTML portal | `@asyncapi/html-template` generates a full interactive portal |
| **Validation tooling** | Custom (ajv + custom compatibility checker) | `asyncapi validate` CLI, `asyncapi diff` for breaking changes |
| **Discovery UI** | Filesystem / GitHub UI | AsyncAPI Studio (web), Microcks (mock server), Backstage plugin |
| **Backward compatibility** | Custom `check-compatibility.js` | `asyncapi diff` (built-in, schema-aware) |
| **Versioning strategy** | Folder-per-version (`v1/`, `v2/`) | Channel address versioning or info.version |
| **Ownership / metadata** | Custom `metadata.json` | AsyncAPI `info.contact`, `tags`, `externalDocs` |
| **MassTransit integration** | Native — templates and consumers wired directly | No official MassTransit binding; community templates available |
| **CDK / infra automation** | Planned (Phase 4) | No native AWS CDK integration; possible via custom CDK constructs |
| **Consumer contract tracking** | `metadata.json` consumers list | Not in core spec; handled by governance tooling externally |
| **Learning curve** | Low — JSON Schema is widely known | Moderate — AsyncAPI spec has its own concepts and YAML verbosity |
| **Ecosystem maturity** | Early / custom-built | Large OSS ecosystem, Linux Foundation project |
| **Git-native workflow** | Yes — files in repo, PRs, CI | Yes — spec files in repo, `asyncapi` CLI in CI |
| **CloudEvents compatibility** | Not yet (would require envelope change) | First-class support in AsyncAPI 3.0 |

### What AsyncAPI Does Better

**1. Protocol-agnostic design.**  
If the platform ever adds Kafka topics, SNS/SQS queues, or WebSocket streams alongside RabbitMQ, AsyncAPI captures all of them in one document. This solution would require custom tooling per broker.

**2. Documentation portal out of the box.**  
A single `asyncapi generate fromFile asyncapi.yml -o docs/ -t @asyncapi/html-template` command produces a full, searchable HTML portal with schema details, examples, and channel descriptions. This solution has no equivalent today.

**3. Multi-language code generation.**  
The `asyncapi-generator` has maintained templates for a wide range of languages. Adding a Python or Java consumer would not require building new templates from scratch.

**4. Standard toolchain.**  
`asyncapi validate`, `asyncapi diff`, `asyncapi generate`, and AsyncAPI Studio are all maintained by the AsyncAPI Initiative. This solution relies on custom tools that must be maintained internally.

**5. CloudEvents envelope.**  
AsyncAPI 3.0 has native CloudEvents binding support. Adopting CloudEvents as the message envelope here would improve interoperability and observability tooling (Jaeger, OpenTelemetry auto-instrumentation).

### What This Solution Does Better

**1. Deep MassTransit integration.**  
Generated consumers implement `IConsumer<T>` and reference the exact contract types. AsyncAPI has no MassTransit-specific generator; a custom template would still be needed.

**2. AWS CDK wiring (planned).**  
Reading `metadata.json` to drive CDK construct creation is a powerful pattern for infrastructure-as-code driven by the schema registry. AsyncAPI does not model this.

**3. Tightly controlled governance.**  
Domain ownership, consumer lists, and status lifecycle in `metadata.json` go beyond what AsyncAPI's `info` block models natively. This custom governance layer would need to be rebuilt on top of AsyncAPI.

**4. Lower operational complexity.**  
No external tools, no servers, no accounts. Everything runs in the existing Git + GitHub + CI environment.

**5. Team alignment.**  
The team is .NET-first and RabbitMQ-specific. This solution speaks the team's language without introducing a new specification format.

### Hybrid Approach (Recommended Path)

These two approaches are not mutually exclusive. A practical migration path:

```
Phase 1 (now)       → Continue with this solution; fix identified bugs.
Phase 2 (3-6 months)→ Generate asyncapi.yml from existing schemas in CI.
                       Use AsyncAPI Studio for discovery/documentation portal.
Phase 3 (6-12 months)→ Adopt asyncapi diff for breaking change detection.
                        Evaluate asyncapi-generator templates for non-.NET consumers.
Phase 4 (optional)  → Full AsyncAPI adoption if multi-protocol or multi-language 
                        needs emerge.
```

A CI step that emits an `asyncapi.yml` from the registry (iterating `events/` and `metadata.json` files) would give the team an AsyncAPI-compatible document without requiring any schema rewrites, since AsyncAPI messages can reference external JSON Schema files directly.

---

## 6. Decision Guidance

### Keep This Solution As-Is If:
- The platform remains **RabbitMQ + MassTransit + .NET** for the foreseeable future.
- CDK-driven queue/exchange automation is a priority.
- The team has no bandwidth to learn the AsyncAPI specification.
- Consumer count stays manageable (< 20 services, < 100 events).

### Introduce AsyncAPI If:
- A non-.NET service (Python, Java, Node) needs to consume events.
- A second message broker or cloud-native messaging service (SNS, EventBridge) is adopted.
- External consumers (partners, SaaS integrations) need discoverable API documentation.
- The event catalog grows beyond what GitHub file browsing can comfortably navigate.

### Adopt CloudEvents Envelope If:
- OpenTelemetry tracing across services is a requirement.
- Multi-cloud or multi-broker routing is on the roadmap.
- The team wants to reduce the per-schema boilerplate of `correlationId`, `createdAt`, and `source` fields.

---

*Document produced by automated repository analysis. Last reviewed: July 22, 2026.*
