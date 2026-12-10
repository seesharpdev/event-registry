# Event Registry

[![Schema Validation](https://github.com/seesharpdev/event-registry/actions/workflows/schema-validation.yml/badge.svg?branch=main)](https://github.com/seesharpdev/event-registry/actions/workflows/schema-validation.yml)
[![Compatibility Check](https://github.com/seesharpdev/event-registry/actions/workflows/compatibility-check.yml/badge.svg?branch=main)](https://github.com/seesharpdev/event-registry/actions/workflows/compatibility-check.yml)
[![Generate Contracts](https://github.com/seesharpdev/event-registry/actions/workflows/contract-generation.yml/badge.svg?branch=main)](https://github.com/seesharpdev/event-registry/actions/workflows/contract-generation.yml)
[![Content check](https://github.com/seesharpdev/event-registry/actions/workflows/content-check.yml/badge.svg?branch=main)](https://github.com/seesharpdev/event-registry/actions/workflows/content-check.yml)

Schema-first event contracts for message-driven .NET systems. JSON Schemas live in Git, CI checks that they stay valid and compatible, and a generator turns them into C# records for MassTransit.

Personal project, [MIT](LICENSE). Maintainer: Carlos Souto.

Workflows live in [`.github/workflows/`](.github/workflows/) and run on `main` and on pull requests. The badges above track the latest `main` run. A red badge means that run failed.

## Quick start

You need Node.js 20+, Git, and the .NET 10 SDK if you want to generate or build contracts.

```bash
git clone https://github.com/seesharpdev/event-registry.git
cd event-registry/tools
npm install

npm run validate
npm run validate-naming
npm run validate-examples
npm run compatibility
npm run generate
```

`npm run generate` writes C# records to `generated/EventContracts/` and builds that project. The same commands from the repository root:

```bash
node tools/validate-schema.js --all
node tools/validate-schema.js --check-naming
node tools/validate-schema.js --validate-examples
node tools/check-compatibility.js --all
node tools/check-compatibility.js --changed-only
node tools/generate-contracts/dotnet-generator.js --output ./generated/dotnet
```

Compatibility against another commit:

```bash
node tools/check-compatibility.js events/orders/OrderCreated/v1/schema.json origin/main
```

## Add an event

Create `events/{domain}/{EventName}/v1/` with `schema.json`, `metadata.json`, and at least one file under `examples/`. Rules are in [conventions/schema-guidelines.md](conventions/schema-guidelines.md) and [conventions/naming.md](conventions/naming.md).

```json
{
  "owner": "orders-service",
  "domain": "orders",
  "eventName": "OrderCreated",
  "version": "v1",
  "status": "active",
  "introducedIn": "2026-03-05",
  "consumers": ["billing-service"],
  "notes": "What this event means."
}
```

Then run the validation scripts above. A worked example is [events/orders/OrderCreated/v1](events/orders/OrderCreated/v1).

## Versioning

Versions are folders (`v1`, `v2`). Additive changes stay in the same version. Breaking changes get a new folder. Published schemas on `main` stay as they were merged. See [conventions/versioning.md](conventions/versioning.md) and [conventions/governance.md](conventions/governance.md).

## Generate contracts

The generator reads every production schema and writes a `net10.0` project. The default namespace and package id are `EventContracts` (for example `EventContracts.Orders`). The project file is `{output}/EventContracts/EventContracts.csproj`.

```bash
node tools/generate-contracts/dotnet-generator.js --output ./generated/dotnet
node tools/generate-contracts/dotnet-generator.js \
  --event events/orders/OrderCreated/v1/schema.json \
  --output ./generated/dotnet
```

`--namespace`, `--authors`, `--company`, and `--version` override the defaults (Carlos Souto, package version `1.0.0`). Details are in [tools/generate-contracts/README.md](tools/generate-contracts/README.md).

Consumer scaffolding, from `tools/`:

```bash
npm run generate-consumers -- --service billing-service
npm run generate-consumers-all
```

That writes MassTransit `IConsumer<T>` classes under `generated/{service}/`. It does not run a broker.

## Publishing

CI does not push a package to NuGet, GitHub Packages, or any other feed. Packing happens only as a local build check. [`tools/publish-nuget.js`](tools/publish-nuget.js) can pack or publish when you run it yourself. See [tools/generate-contracts/NUGET_PUBLISHING.md](tools/generate-contracts/NUGET_PUBLISHING.md).

## Architecture

```
events/{domain}/{EventName}/vN/schema.json
        |
        v
.github/workflows  (on main and pull requests)
  validate schemas, names, and examples
  check compatibility
  generate C# records
        |
        v
EventContracts records, and optional MassTransit consumer scaffolding
```

This repository does not provision a broker or generate infrastructure.

## Layout

```
event-registry/
├── events/                 # schema.json, metadata.json, examples/
├── conventions/            # naming, versioning, schema rules, governance
├── tools/                  # Node validation, compatibility, generators
├── .github/workflows/      # the four workflows badged above
└── docs/                   # design notes
```

## Registered events

| Domain | Events |
|--------|--------|
| orders | OrderCreated (v1, v2), OrderCancelled |
| billing | InvoiceIssued |
| shipping | ShipmentDispatched |

`events/test/InvalidTestEvent` is a negative fixture. Validation skips it.

## Roadmap

Done:

- Schema validation, naming checks, and example checks
- Compatibility checks
- GitHub Actions in `.github/workflows/`, with the badges above
- .NET 10 contract generation and MassTransit consumer scaffolding

Still open:

- Unit tests for the validation tools
- Tests for the generated contracts

Out of scope:

- Publishing packages from CI

Parked, not part of the current tools:

- Broker or infrastructure generation
- A small .NET 10 MassTransit sample that references the generated records
- An AsyncAPI export of these schemas

## Further reading

- [conventions/naming.md](conventions/naming.md)
- [conventions/versioning.md](conventions/versioning.md)
- [conventions/schema-guidelines.md](conventions/schema-guidelines.md)
- [conventions/governance.md](conventions/governance.md)
- [docs/PROJECT_SPEC.md](docs/PROJECT_SPEC.md)
- [docs/PRESENTATION.md](docs/PRESENTATION.md)

## License

[MIT](LICENSE). Copyright (c) 2026 Carlos Souto.

Repository: https://github.com/seesharpdev/event-registry
