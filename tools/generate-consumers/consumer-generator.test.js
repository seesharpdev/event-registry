const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { DEFAULT_NAMESPACE, DEFAULT_PACKAGE_VERSION } = require('../generate-contracts/defaults');

const repoRoot = path.join(__dirname, '..', '..');
const generator = path.join(__dirname, 'consumer-generator.js');

test('generated consumer project uses the contracts package version from defaults.js', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consumers-'));

  try {
    execFileSync(process.execPath, [
      generator,
      '--output',
      outputDir,
      '--service',
      'billing-service'
    ], { cwd: repoRoot, stdio: 'pipe' });

    const reference =
      `<PackageReference Include="${DEFAULT_NAMESPACE}" Version="${DEFAULT_PACKAGE_VERSION}" />`;
    const csproj = fs.readFileSync(
      path.join(outputDir, 'billing-service', 'BillingService.Consumers.csproj'),
      'utf8'
    );
    const readme = fs.readFileSync(path.join(outputDir, 'billing-service', 'README.md'), 'utf8');

    expect(csproj).toContain(reference);
    expect(readme).toContain(reference);
    expect(DEFAULT_PACKAGE_VERSION).toBe('2.0.0');
    expect(csproj).not.toContain('Version="1.0.0"');
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});
