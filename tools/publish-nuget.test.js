const { ALREADY_PUBLISHED_EXIT, alreadyPublishedMessage, nextLink, ownerFromGitHubFeed, versionIsListed } = require('./publish-nuget');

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
  expect(message).toContain('gh release create eventcontracts/v2.0.0 --target <SHA>');
});
