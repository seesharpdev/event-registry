/**
 * Default package identity for generated contracts.
 * Callers may override namespace, authors, and company.
 */

const DEFAULT_NAMESPACE = 'EventContracts';
const DEFAULT_PACKAGE_VERSION = '2.0.0';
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
