# NuGet Publishing Guide

`main` publishes `EventContracts` to GitHub Packages. The release record is the git tag `eventcontracts/vX.Y.Z`, created only after that publish succeeds. The workflow does not commit to `main`.

[version.props](version.props) holds the baseline `2.0.0`. It is used only when no `eventcontracts/v*` tag exists. After the first release, the latest tag is the version generators write unless `--version` is passed.

You can still pack or push to another feed with `tools/publish-nuget.js`.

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

### GitHub Packages

`main` publishes here with `GITHUB_TOKEN`. A manual push uses a personal access token with `write:packages` and a username:

```bash
node tools/publish-nuget.js \
  --output ./generated/dotnet \
  --version 2.0.0 \
  --feed https://nuget.pkg.github.com/OWNER/index.json \
  --username OWNER \
  --fail-if-exists \
  --api-key <github-token>
```

`--fail-if-exists` stops when that version is already on the feed. `2.0.0` in the example is the baseline in `version.props`. CI chooses the version; pass `--version` only for a manual push.

Installing the package also needs a token with `read:packages`, including when the package is public. Pull-request builds do not use this feed. They pack a prerelease into a local folder.

## Versioning

The next version is the latest `eventcontracts/vX.Y.Z` tag plus one bump. With no tag, the version stays the `2.0.0` baseline and that baseline is what the first push publishes.

| Diff since the latest tag | Bump |
|---|---|
| Breaking schema change, or a schema file removed | major (`2.0.0` → `3.0.0`) |
| New schema, or a compatible edit of an existing schema | minor (`2.0.0` → `2.1.0`) |
| Any other change under `events/`, `tools/generate-contracts/`, `tools/publish-nuget.js`, or `tools/validate-schema-helpers.js` | patch (`2.0.0` → `2.0.1`) |
| Docs, workflows, dependency updates, or no diff | do not publish |

A new event version folder is a new schema, so it is a minor bump. The previous schema version stays in the package. An in-place break of a published schema still fails the compatibility check before merge.

That path list is `RELEASE_PATHS` in [resolve-package-version.js](resolve-package-version.js). It holds what can change the package contents: the schemas, the generator, the publish script, and `validate-schema-helpers.js`, which the generator loads to find schemas and name their types. `tools/check-compatibility.js` is not on the list. It only classifies a schema diff as major, minor, or patch and writes nothing into the package, so a change to it would publish an identical package. A test fails if the generator starts loading another shared file that is not on the list. Workflow path filters decide whether CI runs. They do not decide the release. With no tag yet, the first push still publishes the baseline.

`node tools/generate-contracts/resolve-package-version.js` prints the decision as JSON.

## Release notes and changelog

[tools/generate-changelog/changelog-generator.js](../generate-changelog/changelog-generator.js) builds both from schema diffs between two refs, normally two `eventcontracts/vX.Y.Z` tags. Entries are grouped by package version, then by event, then by schema version (`v1`, `v2`). Each entry lists the added, changed, or removed fields and says whether the change is breaking. Breaking or non-breaking comes from `analyzeSchemaChange()` in `tools/check-compatibility.js`, the same analysis the compatibility check and the version bump use, so the changelog cannot disagree with them. Only schema changes are listed, and each release ends with a compare link from the previous tag to the new one.

```bash
node tools/generate-changelog/changelog-generator.js --release       # release body for the version about to publish
node tools/generate-changelog/changelog-generator.js --history       # CHANGELOG.md text: every release, newest first
node tools/generate-changelog/changelog-generator.js --from <ref> --to <ref> --version <label>
```

The generator is not in `RELEASE_PATHS`, so changing it does not publish a version. The package does not contain the changelog. Its `PackageReleaseNotes` is a one-line link to the GitHub Release for that version, and a prerelease has no link.

The check reads only top-level `properties` and `required`. A change it does not classify, such as a description or a nested property, appears as "Other edits that the compatibility check does not classify", including when the same schema also has classified changes.

## CI

On a push to `main`, after the sample tests pass, the publish job:

1. Resolves the version from the tags. The checkout fetches tags. It then writes `release-notes.md` and `CHANGELOG.md`, before anything is published, so a generator failure cannot leave a package without a tag.
2. Publishes with `tools/publish-nuget.js`. The package records the commit it was packed from. If that version is already on GitHub Packages, the job exits `2`. It then creates the missing tag only when the recorded commit is the current one. A later commit is not tagged. If the tag already exists, the job fails and does not overwrite it.
3. Creates the tag and GitHub Release after a new publish, or when recovering the missing tag for this same commit. `release-notes.md` is the release body and `CHANGELOG.md` is attached as an asset. Nothing is committed to `main`.

The publish job is the only job with `contents: write` and `packages: write`. A concurrency group runs one publish at a time. `workflow_dispatch` builds and packs, and does not publish.

Pull requests pack `X.Y.Z-pr.<pull request number>`. That prerelease version is in the `dotnet-contracts` artifact and in `generated/nuget-feed`, and the job builds every generated consumer project against `generated/nuget.config`. `UseLocalContracts` is unset, so a failed pack or restore fails the job. The same job shows the release notes the change would publish in the job summary.

The package id (`EventContracts`) comes from `defaults.js`. The version step writes it to the workflow as `package-id`, so the workflows do not repeat it. `OWNER` in the examples is your GitHub user or organization. CI uses `github.repository_owner`. The version lookup works for both: it asks GitHub whether the owner is a user or an organization before it calls the packages API.

The repository URL written into the package is `GITHUB_SERVER_URL` and `GITHUB_REPOSITORY` when both are set, which is always true in GitHub Actions. A local run uses `DEFAULT_REPOSITORY_URL` in `defaults.js`.

## Package Contents

The published package includes:

- **C# Records**: All event contracts in `EventContracts.*` namespaces
- **XML Documentation**: IntelliSense support with descriptions
- **Symbol Package**: `.snupkg` for debugging
- **README**: Package documentation
- **Metadata**: Authors, license, repository URL, tags

## Consuming the Package

The released version is the latest `eventcontracts/v*` tag. `2.0.0` below is the baseline from `version.props`, used before that tag exists.

**Install:**
```bash
dotnet add package EventContracts --version 2.0.0
```

**In csproj:**
```xml
<PackageReference Include="EventContracts" Version="2.0.0" />
```

Generated consumer projects already contain that reference. `dotnet build -p:UseLocalContracts=true` uses the local generated project instead.

**GitHub Packages source.** A nuget.org-only restore fails with `NU1101`. Put this `nuget.config` next to the consuming project. `%GITHUB_TOKEN%` is a token with `read:packages`. Do not commit the token.

```xml
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <clear />
    <add key="github" value="https://nuget.pkg.github.com/OWNER/index.json" />
    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" />
  </packageSources>
  <packageSourceCredentials>
    <github>
      <add key="Username" value="OWNER" />
      <add key="ClearTextPassword" value="%GITHUB_TOKEN%" />
    </github>
  </packageSourceCredentials>
  <packageSourceMapping>
    <packageSource key="github">
      <package pattern="EventContracts" />
    </packageSource>
    <packageSource key="nuget.org">
      <package pattern="*" />
    </packageSource>
  </packageSourceMapping>
</configuration>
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

### Package already published, tag missing

NuGet and GitHub Packages both refuse to overwrite a version. If the package publish succeeded and the tag step did not, later runs keep resolving the same version, because the tag is what advances it.

The published package records the commit it was packed from. CI exits `2` and creates `eventcontracts/vX.Y.Z` only when that commit is the current one. If `main` has moved, CI fails and does not tag the later commit. Create the tag for the recorded commit:

```bash
gh release create eventcontracts/v2.0.0 --target <SHA> --title "EventContracts 2.0.0"
```

The error names that SHA when the package contains it. Publishing a different version by hand does not repair the missing tag. `2.0.0` in the example is the baseline. Use the version named in the error.

### Authentication Failed

- Verify API key has correct permissions
- For Azure Artifacts, ensure PAT has `Packaging (Read & Write)`
- For GitHub Packages, the token needs `write:packages` to publish and `read:packages` to install. CI uses `GITHUB_TOKEN` and does not need a personal access token.

### Build Warnings

XML comment warnings (CS1591) don't block package creation. To suppress:
```xml
<NoWarn>CS1591</NoWarn>
```

Add to csproj.hbs template if desired.

## Best Practices

1. **Always test with --dry-run first** when publishing to a feed other than the CI job
2. **Let CI create the `eventcontracts/v*` tag** after a successful GitHub Packages publish
3. **Read the bump** from `resolve-package-version.js` before a manual publish
4. **Keep the repository URL** in the contract project so GitHub links the package to this repo
5. **Review package contents** with NuGet Package Explorer

## Related Documentation

- [Contract Generation](./README.md)
- [Main README](../../README.md)
- [NuGet.org Documentation](https://docs.microsoft.com/en-us/nuget/)
