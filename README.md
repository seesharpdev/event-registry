# Event Registry

[![Schema Validation](https://github.com/seesharpdev/event-registry/actions/workflows/schema-validation.yml/badge.svg?branch=main)](https://github.com/seesharpdev/event-registry/actions/workflows/schema-validation.yml)
[![Compatibility Check](https://github.com/seesharpdev/event-registry/actions/workflows/compatibility-check.yml/badge.svg?branch=main)](https://github.com/seesharpdev/event-registry/actions/workflows/compatibility-check.yml)
[![Generate Contracts](https://github.com/seesharpdev/event-registry/actions/workflows/contract-generation.yml/badge.svg?branch=main)](https://github.com/seesharpdev/event-registry/actions/workflows/contract-generation.yml)
[![Generate Consumers](https://github.com/seesharpdev/event-registry/actions/workflows/consumer-generation.yml/badge.svg?branch=main)](https://github.com/seesharpdev/event-registry/actions/workflows/consumer-generation.yml)
[![Content check](https://github.com/seesharpdev/event-registry/actions/workflows/content-check.yml/badge.svg?branch=main)](https://github.com/seesharpdev/event-registry/actions/workflows/content-check.yml)

Schema-first event contracts for message-driven .NET systems. JSON Schemas live in Git, CI checks that they stay valid and compatible, and a generator turns them into C# records for MassTransit.

Personal project, [MIT](LICENSE). Maintainer: Carlos Souto.

## Why this exists

Services that each keep their own copy of a message shape drift apart. A renamed field or a changed type ships in one service and breaks another.

JSON Schemas in this repository are the shared contract. CI checks that they stay valid and that a published version stays compatible. Generators write the C# records and the consumer classes from those schemas.

Workflows live in [`.github/workflows/`](.github/workflows/) and run on `main` and on pull requests. The badges above track the latest `main` run. A red badge means that run failed.

## Quick start

You need Node.js 20+, Git, and the .NET 10 SDK if you want to generate or build contracts.

```bash
git clone https://github.com/seesharpdev/event-registry.git
cd event-registry
npm install

npm run validate
npm run validate-naming
npm run validate-examples
npm run compatibility
npm run generate
```

Run these from the repository root. `npm install` installs the dependencies the scripts use. `npm run generate` writes C# records to `generated/dotnet/EventContracts/` and builds that project.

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

The generator reads every production schema and writes a `net10.0` project. The default namespace and package id are `EventContracts`. Each schema version is its own namespace (for example `EventContracts.Orders.V1` and `EventContracts.Orders.V2`). The project file is `{output}/EventContracts/EventContracts.csproj`.

```bash
node tools/generate-contracts/dotnet-generator.js --output ./generated/dotnet
node tools/generate-contracts/dotnet-generator.js \
  --event events/orders/OrderCreated/v1/schema.json \
  --output ./generated/dotnet
```

`--namespace`, `--authors`, `--company`, and `--version` override the defaults (Carlos Souto, package version `2.0.0`). Version 2.0.0 moves every contract into a versioned namespace, which changes the C# type and the MassTransit message URN. Details are in [tools/generate-contracts/README.md](tools/generate-contracts/README.md).

Consumer scaffolding runs from the repository root and from `tools/`:

```bash
npm run generate-consumers -- --service billing-service
npm run generate-consumers-all
```

That writes MassTransit `IConsumer<T>` classes under `generated/{service}/`. It does not run a broker.

## Sample

`samples/masstransit/` is a `net10.0` library, console, and xunit project. It references `generated/dotnet/EventContracts`, the same project `npm run generate` writes. The tests deserialize the OrderCreated sample payloads and publish them through MassTransit's in-memory harness. The console does the same and prints which consumer received which version. No broker is required.

Generate the contracts first. They are gitignored.

```bash
npm run generate
dotnet test samples/masstransit/EventRegistry.Sample.slnx -c Release
dotnet run --project samples/masstransit/EventRegistry.Sample.Console -c Release
```

## Publishing

CI packs the project as a build check but never pushes it. [`tools/publish-nuget.js`](tools/publish-nuget.js) can pack or publish when you run it yourself. See [tools/generate-contracts/NUGET_PUBLISHING.md](tools/generate-contracts/NUGET_PUBLISHING.md).

## Architecture

```mermaid
flowchart TD
  schemas["events/{domain}/{EventName}/vN<br/>schema.json and metadata.json"]
  validation["Validation<br/>npm run validate<br/>npm run validate-naming<br/>npm run validate-examples"]
  compatibility["Compatibility check<br/>npm run compatibility"]
  generation["Contract generation<br/>npm run generate"]
  contracts["EventContracts package<br/>generated/dotnet/EventContracts"]
  consumers["Consumer scaffolding<br/>npm run generate-consumers"]
  sample["MassTransit sample<br/>samples/masstransit"]
  schemas --> validation --> compatibility --> generation --> contracts
  contracts --> consumers
  contracts --> sample
```

[schema-validation.yml](.github/workflows/schema-validation.yml) runs the three validate scripts. [compatibility-check.yml](.github/workflows/compatibility-check.yml) runs the compatibility check. [contract-generation.yml](.github/workflows/contract-generation.yml) generates and packs the EventContracts project, then tests the MassTransit sample. [consumer-generation.yml](.github/workflows/consumer-generation.yml) generates the consumer projects and builds them. The same scaffolding is `npm run generate-consumers`.

This repository does not provision a broker or generate infrastructure.

## Layout

```
event-registry/
├── package.json            # npm scripts, run from this directory
├── events/                 # schema.json, metadata.json, examples/
├── conventions/            # naming, versioning, schema rules, governance
├── tools/                  # Node validation, compatibility, generators
├── samples/masstransit/    # .NET 10 MassTransit sample and tests
├── .github/workflows/      # the workflows badged above
└── docs/                   # design notes
```

## Registered events

| Domain | Events |
|--------|--------|
| orders | OrderCreated (v1, v2), OrderCancelled |
| billing | InvoiceIssued |
| shipping | ShipmentDispatched |

`events/test/InvalidTestEvent` is a negative fixture. Validation skips it. The catalog skips it too.

The catalog at https://seesharpdev.github.io/event-registry/ lists every version with its status, producer, and consumers, and links to the schema and examples. `npm run catalog` writes that site to `generated/catalog/`.

## Roadmap

Done:

- Schema validation, naming checks, and example checks
- Compatibility checks
- GitHub Actions in `.github/workflows/`, with the badges above
- .NET 10 contract generation and MassTransit consumer scaffolding
- .NET 10 MassTransit sample that references the generated records and runs under `dotnet test`

Still open:

- Unit tests for the validation tools
- Tests for generated contracts beyond the OrderCreated sample

Out of scope:

- Pushing the contracts package to a NuGet feed

Parked, not part of the current tools:

- Broker or infrastructure generation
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
