/**
 * Default package identity for generated contracts.
 * Callers may override namespace, authors, and company.
 * DEFAULT_PACKAGE_VERSION is the baseline in version.props.
 * The released version is the latest eventcontracts/v* tag.
 */

const { readBaselineVersion } = require('./baseline-version');

const DEFAULT_NAMESPACE = 'EventContracts';
const DEFAULT_PACKAGE_VERSION = readBaselineVersion();
// Release tags are RELEASE_TAG_PREFIX plus the package version. resolve-package-version.js reads
// them, and the package release notes link points at the GitHub release for the same tag.
const RELEASE_TAG_PREFIX = 'eventcontracts/v';
const DEFAULT_AUTHORS = 'Carlos Souto';
const DEFAULT_COMPANY = 'Carlos Souto';

/**
 * Used when the repository is not known from the environment, such as a local run.
 * In GitHub Actions GITHUB_SERVER_URL and GITHUB_REPOSITORY give the real URL, so a fork
 * or a renamed repository does not publish a package that points at this one.
 */
const DEFAULT_REPOSITORY_URL = 'https://github.com/seesharpdev/event-registry';

/**
 * Package id follows an explicit package id, then the namespace, then the default.
 * @param {object} options
 * @returns {string}
 */
function resolvePackageId(options = {}) {
  return options.packageId || options.namespace || DEFAULT_NAMESPACE;
}

/**
 * Repository URL from GITHUB_SERVER_URL and GITHUB_REPOSITORY when both are set and valid,
 * otherwise DEFAULT_REPOSITORY_URL. The git remote is not read, so SSH, HTTPS, and fork
 * remotes need no handling.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
function resolveRepositoryUrl(env = process.env) {
  const server = (env.GITHUB_SERVER_URL || '').trim().replace(/\/+$/, '');
  const repository = (env.GITHUB_REPOSITORY || '').trim();
  if (/^https?:\/\/[^/\s]+$/.test(server) && /^[^/\s]+\/[^/\s]+$/.test(repository)) {
    return `${server}/${repository}`;
  }
  return DEFAULT_REPOSITORY_URL;
}

module.exports = {
  DEFAULT_NAMESPACE,
  DEFAULT_PACKAGE_VERSION,
  DEFAULT_AUTHORS,
  DEFAULT_COMPANY,
  DEFAULT_REPOSITORY_URL,
  RELEASE_TAG_PREFIX,
  resolvePackageId,
  resolveRepositoryUrl
};
