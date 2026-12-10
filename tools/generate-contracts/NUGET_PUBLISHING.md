# NuGet Publishing Guide

This guide explains how to publish the generated `EventContracts` contracts package to NuGet feeds.

## Quick Start

### 1. Generate Contracts

```bash
node tools/generate-contracts/dotnet-generator.js --output ./generated
```

### 2. Publish Package

```bash
# Dry run (test packaging)
node tools/publish-nuget.js --output ./generated --version 1.2.0 --dry-run

# Publish to nuget.org
node tools/publish-nuget.js \
  --output ./generated \
  --version 1.2.0 \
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
  --output ./generated \
  --version 1.2.0 \
  --api-key <nuget-api-key>

# Or set environment variable
export NUGET_API_KEY=<your-key>
node tools/publish-nuget.js --output ./generated --version 1.2.0
```

### Azure Artifacts (Private)

**Setup:**
1. Create a feed in Azure DevOps
2. Generate a Personal Access Token (PAT) with Packaging (Read & Write)
3. Get your feed URL from Azure Artifacts > Connect to Feed

**Publish:**
```bash
node tools/publish-nuget.js \
  --output ./generated \
  --version 1.2.0 \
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
  --output ./generated \
  --version 1.2.0 \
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

```bash
# Initial release
node tools/publish-nuget.js --output ./generated --version 1.0.0 --api-key $KEY

# Add new event (OrderShipped)
node tools/publish-nuget.js --output ./generated --version 1.1.0 --api-key $KEY

# Fix documentation
node tools/publish-nuget.js --output ./generated --version 1.1.1 --api-key $KEY

# Breaking change (OrderCreated v2)
node tools/publish-nuget.js --output ./generated --version 2.0.0 --api-key $KEY
```

## CI/CD Integration

### GitHub Actions

```yaml
name: Publish NuGet Package

on:
  release:
    types: [published]

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      
      - name: Setup .NET
        uses: actions/setup-dotnet@v3
        with:
          dotnet-version: '10.0.x'
      
      - name: Setup Node.js
        uses: actions/setup-node@v3
        with:
          node-version: '20'
      
      - name: Install dependencies
        run: |
          cd tools
          npm install
      
      - name: Generate contracts
        run: |
          node tools/generate-contracts/dotnet-generator.js --output ./generated
      
      - name: Publish to NuGet
        run: |
          node tools/publish-nuget.js \
            --output ./generated \
            --version ${{ github.ref_name }} \
            --api-key ${{ secrets.NUGET_API_KEY }}
        env:
          NUGET_API_KEY: ${{ secrets.NUGET_API_KEY }}
```

### GitLab CI

```yaml
publish-nuget:
  stage: deploy
  image: mcr.microsoft.com/dotnet/sdk:10.0
  only:
    - tags
  script:
    - apt-get update && apt-get install -y nodejs npm
    - cd tools && npm install && cd ..
    - node tools/generate-contracts/dotnet-generator.js --output ./generated
    - node tools/publish-nuget.js --output ./generated --version $CI_COMMIT_TAG
  variables:
    NUGET_API_KEY: $NUGET_API_KEY
```

### Azure DevOps

```yaml
trigger:
  tags:
    include:
      - v*

pool:
  vmImage: 'ubuntu-latest'

steps:
- task: NodeTool@0
  inputs:
    versionSpec: '20.x'

- task: UseDotNet@2
  inputs:
    version: '10.0.x'

- script: |
    cd tools
    npm install
  displayName: 'Install Node dependencies'

- script: |
    node tools/generate-contracts/dotnet-generator.js --output ./generated
  displayName: 'Generate contracts'

- script: |
    node tools/publish-nuget.js \
      --output ./generated \
      --version $(Build.SourceBranchName) \
      --feed $(NUGET_FEED_URL) \
      --api-key $(NUGET_API_KEY)
  displayName: 'Publish to NuGet'
  env:
    NUGET_API_KEY: $(NUGET_API_KEY)
```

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
dotnet add package EventContracts --version 1.2.0
```

**In csproj:**
```xml
<PackageReference Include="EventContracts" Version="1.2.0" />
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
node tools/publish-nuget.js --output ./generated --version 1.0.1 --api-key $KEY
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
4. **Use CI/CD** for consistent publishing
5. **Keep registry URL updated** in csproj template
6. **Review package contents** with NuGet Package Explorer

## Related Documentation

- [Contract Generation](./README.md)
- [Main README](../../README.md)
- [NuGet.org Documentation](https://docs.microsoft.com/en-us/nuget/)
