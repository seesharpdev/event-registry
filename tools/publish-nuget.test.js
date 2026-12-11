const { ALREADY_PUBLISHED_EXIT, alreadyPublishedMessage, commitFromNuspec, nextLink, ownerFromGitHubFeed, pushIsConflict, versionIsListed } = require('./publish-nuget');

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
  expect(pushIsConflict({ stderr: Buffer.from('Response status code does not indicate success: 409 (Conflict).') })).toBe(true);
  expect(pushIsConflict({ message: 'The specified version already exists.' })).toBe(true);
  expect(pushIsConflict({ stderr: Buffer.from('Response status code does not indicate success: 401 (Unauthorized).') })).toBe(false);
});
