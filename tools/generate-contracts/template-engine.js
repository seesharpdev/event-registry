/**
 * Template Engine - Handlebars wrapper with helpers and partials
 */

const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');
const {
  DEFAULT_AUTHORS,
  DEFAULT_COMPANY,
  DEFAULT_PACKAGE_VERSION,
  RELEASE_TAG_PREFIX,
  resolvePackageId,
  resolveRepositoryUrl
} = require('./defaults');

/**
 * Initialize Handlebars with templates and helpers
 */
function initializeTemplates() {
  const templatesDir = path.join(__dirname, 'templates');
  
  // Register partials
  const enumTemplate = fs.readFileSync(path.join(templatesDir, 'enum.hbs'), 'utf8');
  Handlebars.registerPartial('enum', enumTemplate);
  
  const nestedClassTemplate = fs.readFileSync(path.join(templatesDir, 'nestedClass.hbs'), 'utf8');
  Handlebars.registerPartial('nestedClass', nestedClassTemplate);
  
  const siblingClassTemplate = fs.readFileSync(path.join(templatesDir, 'siblingClass.hbs'), 'utf8');
  Handlebars.registerPartial('siblingClass', siblingClassTemplate);
  
  // Register helpers
  Handlebars.registerHelper('concat', function(...args) {
    // Remove the options object from the args
    args.pop();
    return args.join('');
  });
  
  // Load main templates
  const recordTemplate = fs.readFileSync(path.join(templatesDir, 'record.hbs'), 'utf8');
  const csprojTemplate = fs.readFileSync(path.join(templatesDir, 'csproj.hbs'), 'utf8');
  
  return {
    record: Handlebars.compile(recordTemplate),
    csproj: Handlebars.compile(csprojTemplate)
  };
}

/**
 * Generate C# record from contract definition
 * @param {object} contractDef - Contract definition from schema parser
 * @param {object} templates - Compiled templates
 * @returns {string} Generated C# code
 */
function generateRecord(contractDef, templates) {
  return templates.record(contractDef);
}

/**
 * Files every contract depends on, written once at the root of the project:
 * the EventType attribute, the CloudEvents header names and the structured envelope.
 * They belong to the root namespace, so a contract in {namespace}.Orders.V1 finds them
 * without a using.
 * @param {string} namespace - Base namespace of the generated contracts
 * @returns {{ fileName: string, content: string }[]}
 */
function generateSupportFiles(namespace) {
  const supportDir = path.join(__dirname, 'templates', 'support');

  return fs.readdirSync(supportDir)
    .filter(name => name.endsWith('.cs.hbs'))
    .sort()
    .map(name => ({
      fileName: name.slice(0, -'.hbs'.length),
      content: Handlebars.compile(fs.readFileSync(path.join(supportDir, name), 'utf8'))({ namespace })
    }));
}

/**
 * Generate .csproj file
 * @param {object} options - Project options
 * @param {object} templates - Compiled templates
 * @returns {string} Generated .csproj content
 */
function generateCsproj(options, templates) {
  const packageId = resolvePackageId(options);
  const defaults = {
    packageId,
    version: DEFAULT_PACKAGE_VERSION,
    authors: DEFAULT_AUTHORS,
    company: DEFAULT_COMPANY,
    repositoryUrl: resolveRepositoryUrl(),
    year: new Date().getFullYear()
  };

  const values = { ...defaults, ...options, packageId };
  return templates.csproj({ ...values, releaseNotesUrl: releaseNotesUrl(values) });
}

/**
 * One-line link to the GitHub release for a published version. A prerelease or other
 * non-release version has no GitHub release, so it gets no link.
 * @param {{ version: string, repositoryUrl: string }} values
 * @returns {string}
 */
function releaseNotesUrl(values) {
  if (!/^\d+\.\d+\.\d+$/.test(values.version)) {
    return '';
  }
  return `${values.repositoryUrl}/releases/tag/${RELEASE_TAG_PREFIX}${values.version}`;
}

module.exports = {
  initializeTemplates,
  generateRecord,
  generateSupportFiles,
  generateCsproj
};
