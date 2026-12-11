const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ALREADY_PUBLISHED_EXIT, alreadyPublishedMessage, commitFromNuspec, commitFromPackage, githubPackageVersions, nextLink, ownerFromGitHubFeed, ownerKindFromType, packageVersionsUrl, pushIsConflict, versionIsListed } = require('./publish-nuget');
const { DEFAULT_NAMESPACE } = require('./generate-contracts/defaults');

test('a GitHub Packages feed URL yields its owner', () => {
  expect(ownerFromGitHubFeed('https://nuget.pkg.github.com/example-org/index.json')).toBe('example-org');
  expect(ownerFromGitHubFeed('https://api.nuget.org/v3/index.json')).toBeNull();
});

test('versionIsListed matches the GitHub package version name', () => {
  expect(versionIsListed([{ name: '2.0.0' }, { name: '2.1.0' }], '2.1.0')).toBe(true);
  expect(versionIsListed([{ name: '2.0.0' }], '2.1.0')).toBe(false);
});

test('nextLink reads the GitHub pagination header', () => {
  const header = '<https://api.github.com/next>; rel="next", <https://api.github.com/last>; rel="last"';
  expect(nextLink(header)).toBe('https://api.github.com/next');
  expect(nextLink(null)).toBeNull();
});

test('an existing package tells the reader to create the missing tag', () => {
  const message = alreadyPublishedMessage(DEFAULT_NAMESPACE, '2.0.0');
  expect(ALREADY_PUBLISHED_EXIT).toBe(2);
  expect(message).toContain('Not overwriting');
  expect(message).toContain('commit recorded in the published package');
  expect(message).toContain('gh release create eventcontracts/v2.0.0 --target <SHA>');
  expect(message).toContain('will not guess');
  const recorded = alreadyPublishedMessage(DEFAULT_NAMESPACE, '2.0.0', 'abc1234');
  expect(recorded).toContain('--target abc1234');
  expect(recorded).not.toContain('will not guess');
});

test('commitFromNuspec reads the repository commit', () => {
  const xml = '<package><metadata><repository type="git" url="https://github.com/example-org/event-registry" commit="ABCDEF0" /></metadata></package>';
  expect(commitFromNuspec(xml)).toBe('abcdef0');
  expect(commitFromNuspec('<repository type="git" />')).toBeNull();
});

test('pushIsConflict matches a duplicate version and ignores an auth failure', () => {
  const conflict = 'error: Response status code does not indicate success: 409 (Conflict).';
  expect(pushIsConflict({ stdout: Buffer.from(conflict) })).toBe(true);
  expect(pushIsConflict({ stderr: Buffer.from(conflict) })).toBe(true);
  expect(pushIsConflict({ message: 'The specified version already exists.' })).toBe(true);
  expect(pushIsConflict({ stdout: Buffer.from('Response status code does not indicate success: 401 (Unauthorized).') })).toBe(false);
});

test('commitFromPackage reads the commit from a packed nupkg', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eventcontracts-nupkg-'));
  const commit = 'abc1234def';
  try {
    fs.writeFileSync(path.join(dir, 'Marker.cs'), 'public class Marker {}\n');
    fs.writeFileSync(path.join(dir, 'Marker.csproj'), `
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <PackageId>${DEFAULT_NAMESPACE}</PackageId>
    <Version>2.0.0</Version>
    <RepositoryType>git</RepositoryType>
    <RepositoryUrl>https://github.com/example-org/event-registry</RepositoryUrl>
    <RepositoryCommit>${commit}</RepositoryCommit>
    <ImplicitUsings>disable</ImplicitUsings>
    <Nullable>disable</Nullable>
  </PropertyGroup>
</Project>
`);
    execFileSync('dotnet', ['pack', path.join(dir, 'Marker.csproj'), '--configuration', 'Release', '--output', dir], { stdio: 'pipe' });
    const nupkgName = fs.readdirSync(dir).find(name => name.endsWith('.nupkg'));
    expect(commitFromPackage(fs.readFileSync(path.join(dir, nupkgName)))).toBe(commit);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 120000);

test('the package route follows the owner type', () => {
  expect(ownerKindFromType('Organization')).toBe('orgs');
  expect(ownerKindFromType('User')).toBe('users');
  expect(ownerKindFromType(undefined)).toBe('users');
  expect(packageVersionsUrl('example-org', 'orgs', DEFAULT_NAMESPACE))
    .toBe(`https://api.github.com/orgs/example-org/packages/nuget/${DEFAULT_NAMESPACE}/versions?per_page=100`);
  expect(packageVersionsUrl('someone', 'users', DEFAULT_NAMESPACE))
    .toBe(`https://api.github.com/users/someone/packages/nuget/${DEFAULT_NAMESPACE}/versions?per_page=100`);
});

describe('githubPackageVersions', () => {
  const originalFetch = global.fetch;

  /**
   * @param {Record<string, { status: number, body?: unknown }>} routes
   * @returns {string[]} the URLs that were requested
   */
  function stubFetch(routes) {
    const requested = [];
    global.fetch = jest.fn(async url => {
      requested.push(url);
      const route = routes[url];
      if (!route) {
        return { ok: false, status: 404, headers: { get: () => null }, text: async () => 'Not Found' };
      }
      return {
        ok: route.status >= 200 && route.status < 300,
        status: route.status,
        headers: { get: () => null },
        text: async () => JSON.stringify(route.body || {}),
        json: async () => route.body
      };
    });
    return requested;
  }

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('an organization owner is listed through /orgs', async () => {
    const requested = stubFetch({
      'https://api.github.com/users/example-org': { status: 200, body: { type: 'Organization' } },
      [`https://api.github.com/orgs/example-org/packages/nuget/${DEFAULT_NAMESPACE}/versions?per_page=100`]: {
        status: 200,
        body: [{ name: '2.1.0' }]
      }
    });
    await expect(githubPackageVersions('example-org', DEFAULT_NAMESPACE, 'token')).resolves.toEqual([{ name: '2.1.0' }]);
    expect(requested[1]).toContain('/orgs/example-org/');
  });

  test('a user owner is listed through /users', async () => {
    const requested = stubFetch({
      'https://api.github.com/users/someone': { status: 200, body: { type: 'User' } },
      [`https://api.github.com/users/someone/packages/nuget/${DEFAULT_NAMESPACE}/versions?per_page=100`]: {
        status: 200,
        body: [{ name: '2.0.0' }]
      }
    });
    await expect(githubPackageVersions('someone', DEFAULT_NAMESPACE, 'token')).resolves.toEqual([{ name: '2.0.0' }]);
    expect(requested[1]).toContain('/users/someone/');
  });

  test('a package that does not exist yet is an empty list', async () => {
    stubFetch({
      'https://api.github.com/users/example-org': { status: 200, body: { type: 'Organization' } }
    });
    await expect(githubPackageVersions('example-org', DEFAULT_NAMESPACE, 'token')).resolves.toEqual([]);
  });

  test('an owner that cannot be looked up is an error, not an empty list', async () => {
    stubFetch({});
    await expect(githubPackageVersions('missing-owner', DEFAULT_NAMESPACE, 'token'))
      .rejects.toThrow(/owner lookup failed for missing-owner \(404\)/);
  });
});