/**
 * The baseline package version in version.props.
 * It is its own module so defaults.js and resolve-package-version.js can both read it
 * without requiring each other.
 */

const fs = require('fs');
const path = require('path');

/**
 * @returns {string}
 */
function readBaselineVersion() {
  const propsPath = path.join(__dirname, 'version.props');
  const text = fs.readFileSync(propsPath, 'utf8');
  const match = text.match(/<EventContractsPackageVersion>([^<]+)<\/EventContractsPackageVersion>/);
  if (!match) {
    throw new Error(`Baseline package version is missing from ${propsPath}`);
  }
  return match[1].trim();
}

module.exports = { readBaselineVersion };
