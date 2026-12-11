const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ALREADY_PUBLISHED_EXIT, alreadyPublishedMessage, commitFromNuspec, commitFromPackage, nextLink, ownerFromGitHubFeed, pushIsConflict, versionIsListed } = require('./publish-nuget');

test('a GitHub Packages feed URL yields its owner', () => {
  expect(ownerFromGitHubFeed('https://nuget.pkg.github.com/seesharpdev/index.json')).toBe('seesharpdev');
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
  const message = alreadyPublishedMessage('EventContracts', '2.0.0');
  expect(ALREADY_PUBLISHED_EXIT).toBe(2);
  expect(message).toContain('Not overwriting');
  expect(message).toContain('commit recorded in the published package');
  expect(message).toContain('gh release create eventcontracts/v2.0.0 --target <SHA>');
  expect(message).toContain('will not guess');
  const recorded = alreadyPublishedMessage('EventContracts', '2.0.0', 'abc1234');
  expect(recorded).toContain('--target abc1234');
  expect(recorded).not.toContain('will not guess');
});

test('commitFromNuspec reads the repository commit', () => {
  const xml = '<package><metadata><repository type="git" url="https://github.com/seesharpdev/event-registry" commit="ABCDEF0" /></metadata></package>';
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
    <PackageId>EventContracts</PackageId>
    <Version>2.0.0</Version>
    <RepositoryType>git</RepositoryType>
    <RepositoryUrl>https://github.com/seesharpdev/event-registry</RepositoryUrl>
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
