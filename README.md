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

You need Node.js 22+ (CI uses 24, set in [.node-version](.node-version)), Git, and the .NET 10 SDK if you want to generate or build contracts.

```bash
git clone https://github.com/seesharpdev/event-registry.git
cd event-registry
npm install

npm run validate
npm run validate-naming
npm run validate-examples
npm run validate-services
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

## Event envelope

Every event carries the CloudEvents 1.0 attributes (`id`, `source`, `type`, `time`, `correlationid`, `traceparent`) as message headers on MassTransit's own envelope. The event payload is the message, so event schemas stay as they are. `type` is `{domain}.{EventName}.{version}`, for example `orders.OrderCreated.v1`, the same as the routing key. `source` is `/services/{owner}`. The generated contracts carry their `type` as `[EventType("orders.OrderCreated.v1")]`, and the MassTransit sample stamps and reads the headers.

`envelope/v1/envelope.schema.json` describes the same attributes as one JSON document, for docs and catalog examples. `npm run validate-envelope` wraps every example in it and checks `type`, `source` and `data`. See [conventions/envelope.md](conventions/envelope.md).

## Generate contracts

The generator reads every production schema and writes a `net10.0` project. The default namespace and package id are `EventContracts`. Each schema version is its own namespace (for example `EventContracts.Orders.V1` and `EventContracts.Orders.V2`). The project file is `{output}/EventContracts/EventContracts.csproj`.

```bash
node tools/generate-contracts/dotnet-generator.js --output ./generated/dotnet
node tools/generate-contracts/dotnet-generator.js \
  --event events/orders/OrderCreated/v1/schema.json \
  --output ./generated/dotnet
```

`--namespace`, `--authors`, `--company`, and `--version` override the defaults (Carlos Souto). The package version written into the project is the latest `eventcontracts/v*` tag, or the baseline `2.0.0` in [tools/generate-contracts/version.props](tools/generate-contracts/version.props) when no tag exists. Version 2.0.0 is that baseline: it moved every contract into a versioned namespace, which changes the C# type and the MassTransit message URN. Details are in [tools/generate-contracts/README.md](tools/generate-contracts/README.md).

Consumer scaffolding runs from the repository root and from `tools/`:

```bash
npm run generate-consumers -- --service billing-service
npm run generate-consumers-all
```

That writes MassTransit `IConsumer<T>` classes under `generated/{service}/`. It does not run a broker.

## Sample

`samples/masstransit/` is a `net10.0` library, console, and xunit project. It sets `UseLocalContracts` so it compiles against `generated/dotnet/EventContracts`, the same project `npm run generate` writes. The tests deserialize the OrderCreated sample payloads and publish them through MassTransit's in-memory harness, and check the CloudEvents headers on what the consumers receive. The console does the same and prints which consumer received which version and which `type` and `source` came with it. No broker is required.

Generate the contracts first. They are gitignored.

```bash
npm run generate
dotnet test samples/masstransit/EventRegistry.Sample.slnx -c Release
dotnet run --project samples/masstransit/EventRegistry.Sample.Console -c Release
```

## Publishing

A push to `main` packs `EventContracts` and publishes it to GitHub Packages when the tree differs from the latest `eventcontracts/vX.Y.Z` tag. The workflow creates that tag, and a GitHub Release, only after the package publish succeeds. It does not commit to `main`. The token is `GITHUB_TOKEN`.

[tools/generate-contracts/version.props](tools/generate-contracts/version.props) is the baseline (`2.0.0`) used when no tag exists. After the first release, the tag is the released version. A breaking schema change or a removed schema bumps the major version. An added schema or other compatible schema edit bumps the minor version. Any other change under `events/`, `tools/generate-contracts/`, `tools/publish-nuget.js`, or `tools/validate-schema-helpers.js` bumps the patch version. `tools/check-compatibility.js` only classifies the bump and does not change the package, so it does not publish. Docs, workflows, and other files do not publish.

Pull requests do not publish. They pack a prerelease such as `2.1.0-pr.17` into a local folder feed and build the generated consumers from that feed.

Each GitHub Release body lists the schema changes since the previous tag, grouped by event and schema version, and marks each change as breaking or non-breaking using the same analysis as the compatibility check. The release also has a `CHANGELOG.md` asset with every release. Nothing is committed to `main`, and the package does not contain the changelog. Generate either one locally:

```bash
npm run changelog                                   # writes CHANGELOG.md in the repository root, which is gitignored
node tools/generate-changelog/changelog-generator.js --release
node tools/generate-changelog/changelog-generator.js --from eventcontracts/v2.0.0 --to HEAD
```

Generated consumers restore the `EventContracts` package unless the build passes `-p:UseLocalContracts=true`, which uses the generated project instead. The sample sets that property so a clean clone builds after `npm run generate`.

[`tools/publish-nuget.js`](tools/publish-nuget.js) can still pack or publish to another feed when you run it yourself. See [tools/generate-contracts/NUGET_PUBLISHING.md](tools/generate-contracts/NUGET_PUBLISHING.md).

## Architecture

```mermaid
flowchart TD
  schemas["events/{domain}/{EventName}/vN<br/>schema.json and metadata.json"]
  validation["Validation<br/>npm run validate<br/>npm run validate-naming<br/>npm run validate-examples"]
  compatibility["Compatibility check<br/>npm run compatibility"]
  generation["Contract generation<br/>npm run generate"]
  contracts["EventContracts package<br/>generated/dotnet/EventContracts"]
  publish["GitHub Packages<br/>tag eventcontracts/vX.Y.Z"]
  consumers["Consumer scaffolding<br/>npm run generate-consumers"]
  sample["MassTransit sample<br/>samples/masstransit"]
  schemas --> validation --> compatibility --> generation --> contracts
  contracts --> publish
  contracts --> consumers
  contracts --> sample
```

[schema-validation.yml](.github/workflows/schema-validation.yml) runs the three validate scripts and the envelope check. [compatibility-check.yml](.github/workflows/compatibility-check.yml) runs the compatibility check. [contract-generation.yml](.github/workflows/contract-generation.yml) generates and packs the EventContracts project, tests the MassTransit sample, and on `main` publishes the package. [consumer-generation.yml](.github/workflows/consumer-generation.yml) packs a local feed and builds the generated consumer projects against it. The same scaffolding is `npm run generate-consumers`.

This repository does not provision a broker or generate infrastructure.

## Layout

```
event-registry/
├── package.json            # npm scripts, run from this directory
├── events/                 # schema.json, metadata.json, examples/
├── conventions/            # naming, versioning, schema rules, governance, envelope
├── envelope/               # JSON Schema of the structured CloudEvents envelope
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

The catalog at https://seesharpdev.github.io/event-registry/ is a static, three-pane reference. Every version, including deprecated, sunset and retired ones, has its own page, for example `orders/OrderCreated/v2/index.html`, so it can be linked to.

- **Left:** navigation grouped by domain and event, with a version badge and status tag per version, and a search box that also matches field names, owners and consumers. Press `/` to focus it.
- **Middle:** the description, the CloudEvents `type` and `source`, producer, consumers, lifecycle dates, and a table of the payload fields (type, required, description, constraints and enum values) read from `schema.json`.
- **Right:** the example payload inside the CloudEvents envelope, the same attributes as message headers, the generated C# contract, a MassTransit `IConsumer<T>`, a version switcher, and the field changes from the previous version.
- A light and dark theme toggle. No server is needed.

`npm run catalog` writes the site to `generated/catalog/`. Links between pages are relative, so `generated/catalog/index.html` opens straight from disk. The code is in `tools/generate-catalog/`: `model.js` reads the registry, `fields.js` and `diff.js` build the field table and the diff, `snippets.js` builds the examples, and `render.js` writes the HTML.

## Roadmap

Done:

- Schema validation, naming checks, and example checks
- Compatibility checks
- GitHub Actions in `.github/workflows/`, with the badges above
- .NET 10 contract generation and MassTransit consumer scaffolding
- .NET 10 MassTransit sample that references the generated records and runs under `dotnet test`
- EventContracts published to GitHub Packages from `main`, versioned from the compatibility diff

Still open:

- Unit tests for the validation tools
- Tests for generated contracts beyond the OrderCreated sample

Parked, not part of the current tools:

- Broker or infrastructure generation
- An AsyncAPI export of these schemas

## Further reading

- [conventions/naming.md](conventions/naming.md)
- [conventions/versioning.md](conventions/versioning.md)
- [conventions/schema-guidelines.md](conventions/schema-guidelines.md)
- [conventions/governance.md](conventions/governance.md)
- [conventions/envelope.md](conventions/envelope.md)
- [docs/PROJECT_SPEC.md](docs/PROJECT_SPEC.md)
- [docs/PRESENTATION.md](docs/PRESENTATION.md)

## License

[MIT](LICENSE). Copyright (c) 2026 Carlos Souto.

Repository: https://github.com/seesharpdev/event-registry
