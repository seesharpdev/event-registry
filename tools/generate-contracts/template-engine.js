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
  DEFAULT_REPOSITORY_URL,
  resolvePackageId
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
    repositoryUrl: DEFAULT_REPOSITORY_URL,
    year: new Date().getFullYear()
  };

  return templates.csproj({ ...defaults, ...options, packageId });
}

module.exports = {
  initializeTemplates,
  generateRecord,
  generateCsproj
};
