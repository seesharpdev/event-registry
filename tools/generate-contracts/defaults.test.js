const { DEFAULT_REPOSITORY_URL, resolveRepositoryUrl } = require('./defaults');

test('the repository URL comes from the GitHub Actions environment', () => {
  expect(resolveRepositoryUrl({
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_REPOSITORY: 'example-org/event-registry'
  })).toBe('https://github.com/example-org/event-registry');
});

test('a trailing slash and a GitHub Enterprise host are kept correct', () => {
  expect(resolveRepositoryUrl({
    GITHUB_SERVER_URL: 'https://github.example.com/',
    GITHUB_REPOSITORY: 'platform/contracts'
  })).toBe('https://github.example.com/platform/contracts');
});

test('the documented constant is used when the environment does not name the repository', () => {
  expect(resolveRepositoryUrl({})).toBe(DEFAULT_REPOSITORY_URL);
  expect(resolveRepositoryUrl({ GITHUB_SERVER_URL: 'https://github.com' })).toBe(DEFAULT_REPOSITORY_URL);
  expect(resolveRepositoryUrl({ GITHUB_REPOSITORY: 'example-org/event-registry' })).toBe(DEFAULT_REPOSITORY_URL);
});

test('a malformed environment falls back to the constant', () => {
  expect(resolveRepositoryUrl({
    GITHUB_SERVER_URL: 'git@github.com',
    GITHUB_REPOSITORY: 'example-org/event-registry'
  })).toBe(DEFAULT_REPOSITORY_URL);
  expect(resolveRepositoryUrl({
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_REPOSITORY: 'not-a-repository'
  })).toBe(DEFAULT_REPOSITORY_URL);
});
