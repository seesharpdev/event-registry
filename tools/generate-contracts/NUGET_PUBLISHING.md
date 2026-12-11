# NuGet Publishing Guide

This guide explains how to publish the generated `EventContracts` contracts package yourself. Publishing is manual. CI packs the project as a build check but never pushes it to NuGet, GitHub Packages, or Azure Artifacts.

## Quick Start

### 1. Generate Contracts

```bash
node tools/generate-contracts/dotnet-generator.js --output ./generated/dotnet
```

### 2. Publish Package

```bash
# Dry run (test packaging)
node tools/publish-nuget.js --output ./generated/dotnet --version 2.0.0 --dry-run

# Publish to nuget.org
node tools/publish-nuget.js \
  --output ./generated/dotnet \
  --version 2.0.0 \
  --api-key <your-api-key>
```

## Feed Options

### NuGet.org (Public)

**Setup:**
1. Create an account at https://www.nuget.org
2. Generate an API key in Account Settings > API Keys
3. Grant "Push new packages and package versions" permission

**Publish:**
```bash
node tools/publish-nuget.js \
  --output ./generated/dotnet \
  --version 2.0.0 \
  --api-key <nuget-api-key>

# Or set environment variable
export NUGET_API_KEY=<your-key>
node tools/publish-nuget.js --output ./generated/dotnet --version 2.0.0
```

### Azure Artifacts (Private)

**Setup:**
1. Create a feed in Azure DevOps
2. Generate a Personal Access Token (PAT) with Packaging (Read & Write)
3. Get your feed URL from Azure Artifacts > Connect to Feed

**Publish:**
```bash
node tools/publish-nuget.js \
  --output ./generated/dotnet \
  --version 2.0.0 \
  --feed https://pkgs.dev.azure.com/myorg/myproject/_packaging/myfeed/nuget/v3/index.json \
  --api-key <pat>
```

### GitHub Packages (Private)

**Setup:**
1. Generate a Personal Access Token with `write:packages` scope
2. Authenticate: `dotnet nuget add source https://nuget.pkg.github.com/OWNER/index.json -n github -u USERNAME -p TOKEN`

**Publish:**
```bash
node tools/publish-nuget.js \
  --output ./generated/dotnet \
  --version 2.0.0 \
  --feed https://nuget.pkg.github.com/myorg/index.json \
  --api-key <github-token>
```

## Versioning Strategy

Follow semantic versioning (MAJOR.MINOR.PATCH):

- **MAJOR** - Breaking changes (new event versions, removed events)
  - Example: `1.0.0` → `2.0.0`
  - When: Adding v2 of an event with breaking schema changes

- **MINOR** - New features (new events, new optional fields)
  - Example: `1.0.0` → `1.1.0`
  - When: Adding a new event type (e.g., `PaymentProcessed`)

- **PATCH** - Bug fixes (documentation, metadata)
  - Example: `1.0.0` → `1.0.1`
  - When: Fixing XML comments or descriptions

### Version Examples

The generator's package version is `2.0.0` (`DEFAULT_PACKAGE_VERSION` in `defaults.js`).

```bash
# Current package
node tools/publish-nuget.js --output ./generated/dotnet --version 2.0.0 --api-key $KEY

# Add new event (OrderShipped)
node tools/publish-nuget.js --output ./generated/dotnet --version 2.1.0 --api-key $KEY

# Fix documentation
node tools/publish-nuget.js --output ./generated/dotnet --version 2.1.1 --api-key $KEY

# Breaking change
node tools/publish-nuget.js --output ./generated/dotnet --version 3.0.0 --api-key $KEY
```

## CI

CI packs the generated project as a build check and does not push it. The contract-generation workflow runs `dotnet pack` and uploads the package as a workflow artifact. Pushing to a feed stays a local `tools/publish-nuget.js` command.

## Package Contents

The published package includes:

- **C# Records**: All event contracts in `EventContracts.*` namespaces
- **XML Documentation**: IntelliSense support with descriptions
- **Symbol Package**: `.snupkg` for debugging
- **README**: Package documentation
- **Metadata**: Authors, license, repository URL, tags

## Consuming the Package

**Install:**
```bash
dotnet add package EventContracts --version 2.0.0
```

**In csproj:**
```xml
<PackageReference Include="EventContracts" Version="2.0.0" />
```

**Use in code:**
```csharp
using EventContracts.Orders.V1;

var order = new OrderCreated(
    OrderId: Guid.NewGuid(),
    CustomerId: Guid.NewGuid(),
    TotalAmount: 100.00m,
    Currency: "USD",
    CreatedAt: DateTimeOffset.UtcNow,
    Items: new List<OrderCreatedItem>()
);
```

## Troubleshooting

### Package Already Exists

NuGet.org doesn't allow republishing the same version. Increment the version:
```bash
node tools/publish-nuget.js --output ./generated/dotnet --version 2.0.1 --api-key $KEY
```

### Authentication Failed

- Verify API key has correct permissions
- For Azure Artifacts, ensure PAT has `Packaging (Read & Write)`
- For GitHub Packages, ensure token has `write:packages` scope

### Build Warnings

XML comment warnings (CS1591) don't block package creation. To suppress:
```xml
<NoWarn>CS1591</NoWarn>
```

Add to csproj.hbs template if desired.

## Best Practices

1. **Always test with --dry-run first**
2. **Tag releases in Git** matching package version
3. **Document breaking changes** in release notes
4. **Publish manually** from a commit you have reviewed. CI packs the project and does not push it
5. **Keep registry URL updated** in csproj template
6. **Review package contents** with NuGet Package Explorer

## Related Documentation

- [Contract Generation](./README.md)
- [Main README](../../README.md)
- [NuGet.org Documentation](https://docs.microsoft.com/en-us/nuget/)
