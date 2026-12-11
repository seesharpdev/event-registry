/**
 * Default package identity for generated contracts.
 * Callers may override namespace, authors, and company.
 * DEFAULT_PACKAGE_VERSION is the baseline in version.props.
 * The released version is the latest eventcontracts/v* tag.
 */

const { readBaselineVersion } = require('./resolve-package-version');

const DEFAULT_NAMESPACE = 'EventContracts';
const DEFAULT_PACKAGE_VERSION = readBaselineVersion();
const DEFAULT_AUTHORS = 'Carlos Souto';
const DEFAULT_COMPANY = 'Carlos Souto';
const DEFAULT_REPOSITORY_URL = 'https://github.com/seesharpdev/event-registry';

/**
 * Package id follows an explicit package id, then the namespace, then the default.
 * @param {object} options
 * @returns {string}
 */
function resolvePackageId(options = {}) {
  return options.packageId || options.namespace || DEFAULT_NAMESPACE;
}

module.exports = {
  DEFAULT_NAMESPACE,
  DEFAULT_PACKAGE_VERSION,
  DEFAULT_AUTHORS,
  DEFAULT_COMPANY,
  DEFAULT_REPOSITORY_URL,
  resolvePackageId
};
