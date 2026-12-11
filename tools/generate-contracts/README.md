# .NET Contract Generator

Generates a `net10.0` C# project of record types from the JSON Schemas under `events/`.

## Tree

```
generate-contracts/
├── defaults.js                 # namespace, authors, package id
├── dotnet-generator.js         # CLI
├── schema-parser.js            # schema to a contract definition
├── template-engine.js          # Handlebars
├── type-mapper.js              # JSON Schema types to C# types
├── DESIGN.md
├── NUGET_PUBLISHING.md         # GitHub Packages on main; manual publish for other feeds
├── README.md
└── templates/
    ├── csproj.hbs
    ├── enum.hbs
    ├── nestedClass.hbs
    ├── package-readme.md
    ├── record.hbs
    └── siblingClass.hbs
```

## Usage

From the repository root:

```bash
npm run generate

node tools/generate-contracts/dotnet-generator.js --output ./generated/dotnet

node tools/generate-contracts/dotnet-generator.js \
  --event events/orders/OrderCreated/v1/schema.json \
  --output ./generated/dotnet
```

From `tools/`:

```bash
npm run generate
```

That script passes `--output ../generated/dotnet`.

There is no `--domain` flag. Omit `--event` to generate every production schema. `events/test/InvalidTestEvent` is skipped.

## Options

| Flag | Default |
|------|---------|
| `--output <dir>` | required |
| `--event <schema>` | all production schemas |
| `--namespace <ns>` | `EventContracts` (also the package id) |
| `--version <ver>` | latest `eventcontracts/v*` tag, or the baseline in `version.props` |
| `--authors <name>` | Carlos Souto |
| `--company <name>` | Carlos Souto |

## Output

```
{output}/EventContracts/
├── EventContracts.csproj
├── README.md
└── {Domain}/
    └── {Version}/
        └── {EventName}.cs
```

Each schema version gets its own namespace and file, so `OrderCreated` v1 and v2 do not overwrite each other: `EventContracts.Orders.V1` and `EventContracts.Orders.V2`. The generator builds the project when `dotnet` is on the PATH.

```csharp
namespace EventContracts.Orders.V1;

public record OrderCreated(
    Guid OrderId,
    Guid CustomerId,
    decimal TotalAmount,
    string Currency,
    DateTimeOffset CreatedAt,
    List<OrderCreatedItem> Items
);
```

## Type mapping

| JSON Schema | C# |
|-------------|----|
| `string` | `string` |
| `string` (uuid) | `Guid` |
| `string` (date-time) | `DateTimeOffset` |
| `number` | `decimal` |
| `integer` | `int` |
| `boolean` | `bool` |
| `array` | `List<T>` |
| `object` | `record` |

Optional properties are nullable. The project targets `net10.0`.

A push to `main` publishes that package to GitHub Packages and tags `eventcontracts/vX.Y.Z` after the push succeeds. `version.props` is only the `2.0.0` baseline used when no tag exists. See [NUGET_PUBLISHING.md](NUGET_PUBLISHING.md).
