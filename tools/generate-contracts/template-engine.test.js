const { initializeTemplates, generateCsproj } = require('./template-engine');
const { DEFAULT_REPOSITORY_URL } = require('./defaults');

const ENV_KEYS = ['GITHUB_SERVER_URL', 'GITHUB_REPOSITORY'];
const saved = {};

beforeAll(() => {
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = saved[key];
    }
  }
});

/**
 * @param {object} [options]
 * @returns {string}
 */
function csproj(options = {}) {
  return generateCsproj(options, initializeTemplates());
}

test('the csproj points at the repository named by the GitHub Actions environment', () => {
  process.env.GITHUB_SERVER_URL = 'https://github.com';
  process.env.GITHUB_REPOSITORY = 'example-org/event-registry';
  const text = csproj();
  expect(text).toContain('<RepositoryUrl>https://github.com/example-org/event-registry</RepositoryUrl>');
  expect(text).toContain('<PackageProjectUrl>https://github.com/example-org/event-registry</PackageProjectUrl>');
});

test('the csproj uses the documented constant when the environment does not name a repository', () => {
  delete process.env.GITHUB_SERVER_URL;
  delete process.env.GITHUB_REPOSITORY;
  const text = csproj();
  // The literal is on purpose: it pins the documented fallback in defaults.js.
  expect(DEFAULT_REPOSITORY_URL).toBe('https://github.com/seesharpdev/event-registry');
  expect(text).toContain('<RepositoryUrl>https://github.com/seesharpdev/event-registry</RepositoryUrl>');
  expect(text).toContain('<PackageProjectUrl>https://github.com/seesharpdev/event-registry</PackageProjectUrl>');
});

test('an explicit repository URL wins over the environment', () => {
  process.env.GITHUB_SERVER_URL = 'https://github.com';
  process.env.GITHUB_REPOSITORY = 'example-org/event-registry';
  expect(csproj({ repositoryUrl: 'https://git.example.com/x/y' }))
    .toContain('<RepositoryUrl>https://git.example.com/x/y</RepositoryUrl>');
});

test('a release version links to its GitHub release in PackageReleaseNotes', () => {
  process.env.GITHUB_SERVER_URL = 'https://github.com';
  process.env.GITHUB_REPOSITORY = 'example-org/event-registry';
  expect(csproj({ version: '2.1.0' })).toContain(
    '<PackageReleaseNotes>https://github.com/example-org/event-registry/releases/tag/eventcontracts/v2.1.0</PackageReleaseNotes>'
  );
});

test('a prerelease version has no PackageReleaseNotes link', () => {
  expect(csproj({ version: '2.1.0-pr.7' })).not.toContain('PackageReleaseNotes');
});
