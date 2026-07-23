const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yauzl = require('yauzl');

const root = path.resolve(__dirname, '..');
const manifestPath = path.join(root, 'package.json');
const manifestText = fs.readFileSync(manifestPath, 'utf8');
const manifest = JSON.parse(manifestText);
const extensionSource = fs.readFileSync(path.join(root, 'src', 'extension.ts'), 'utf8');

function unique(values, label) {
  assert.equal(new Set(values).size, values.length, `Duplicate ${label}.`);
}

function validateMetadata() {
  for (const field of ['name', 'displayName', 'description', 'publisher', 'version', 'license', 'main', 'repository', 'homepage', 'bugs']) {
    assert.ok(manifest[field], `Missing package metadata: ${field}.`);
  }
  assert.equal(manifest.version, '0.6.0');
  assert.equal(manifest.license, 'MIT');
  assert.equal(manifest.engines.vscode, '^1.85.0');
  assert.equal(manifest.main, './out/extension.js');
  assert.equal(
    manifest.scripts?.['test:v1-certification'],
    'npm run lint && npm test && npm run package && npm run test:vsix-activation && npm run test:performance && npm run test:release-readiness'
  );
  assert.deepEqual(manifest.activationEvents, []);
  assert.ok(Array.isArray(manifest.categories) && manifest.categories.length > 0);
  assert.ok(Array.isArray(manifest.keywords) && manifest.keywords.length >= 5);
  assert.match(manifest.repository.url, /^https:\/\/github\.com\/Rikslabs\/jarvis-vscode-extension(?:\.git)?$/);
  assert.match(manifest.homepage, /^https:\/\/github\.com\/Rikslabs\/jarvis-vscode-extension/);
  assert.match(manifest.bugs.url, /^https:\/\/github\.com\/Rikslabs\/jarvis-vscode-extension\/issues$/);
  assert.match(manifest.galleryBanner.color, /^#[0-9A-F]{6}$/i);
  assert.ok(['dark', 'light'].includes(manifest.galleryBanner.theme));
  assert.ok(manifest.contributes.viewsContainers?.activitybar?.some((item) => item.id === 'jarvis-sidebar' && item.icon === 'media/jarvis.svg'));
  assert.ok(manifest.contributes.views?.['jarvis-sidebar']?.some((item) => item.id === 'jarvis.chat' && item.type === 'webview'));
  assert.equal(manifest.icon, undefined, 'Do not add an unverified Marketplace icon.');
  assert.equal(manifest.badges, undefined, 'Do not add unverified Marketplace badges.');
}

function validateContributions() {
  const contributedCommands = manifest.contributes.commands.map((item) => item.command);
  const registeredCommands = [...extensionSource.matchAll(/registerCommand\(\s*['"]([^'"]+)['"]/g)].map((match) => match[1]);
  unique(contributedCommands, 'command contribution identifiers');
  unique(registeredCommands, 'registered command identifiers');
  assert.deepEqual([...registeredCommands].sort(), [...contributedCommands].sort(), 'Registered and contributed commands differ.');

  const settingKeys = [...manifestText.matchAll(/"(jarvis\.[A-Za-z0-9.]+)"\s*:/g)].map((match) => match[1]);
  unique(settingKeys, 'setting keys');
  assert.equal(settingKeys.length, Object.keys(manifest.contributes.configuration.properties).length);

  const keybindings = manifest.contributes.keybindings ?? [];
  assert.ok(keybindings.length > 0, 'At least one keyboard entry point is required.');
  for (const binding of keybindings) assert.ok(contributedCommands.includes(binding.command), `Unknown keybinding command: ${binding.command}.`);
}

const REQUIRED_README_HEADINGS = [
  'Key capabilities', 'Architecture principles', 'Requirements', 'Install from the packaged VSIX',
  'Open JARVIS', 'First-run workflow', 'Repository Intelligence', 'Mission Workspace',
  'Smart Code Review', 'Architecture Explorer', 'Impact Analysis', 'Engineering Memory',
  'Repository Search', 'Settings and keyboard control', 'Recovery behavior', 'Commands',
  'Privacy and local processing', 'Known limitations', 'Troubleshooting',
  'Development and verification', 'License', 'Marketplace asset status',
];

function markdownFiles() {
  const files = ['README.md', 'CHANGELOG.md'];
  for (const name of fs.readdirSync(path.join(root, 'docs'))) {
    if (name.endsWith('.md')) files.push(path.join('docs', name).replace(/\\/g, '/'));
  }
  return files;
}

function headings(markdown) {
  return new Set([...markdown.matchAll(/^#{1,6}\s+(.+)$/gm)].map((match) => slug(match[1])));
}

function slug(value) {
  return value.toLowerCase().trim().replace(/[`*_]/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-').replace(/-+/g, '-');
}

function validateDocumentation() {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const readmeHeadings = headings(readme);
  for (const heading of REQUIRED_README_HEADINGS) assert.ok(readmeHeadings.has(slug(heading)), `README section missing: ${heading}.`);

  for (const relative of markdownFiles()) {
    const absolute = path.join(root, relative);
    const markdown = fs.readFileSync(absolute, 'utf8');
    for (const match of markdown.matchAll(/!?\[[^\]]*]\(([^)]+)\)/g)) {
      const rawTarget = match[1].trim().replace(/^<|>$/g, '');
      if (/^(?:https?:|mailto:)/i.test(rawTarget)) continue;
      const [filePart, anchor] = rawTarget.split('#');
      const targetFile = filePart ? path.resolve(path.dirname(absolute), decodeURIComponent(filePart)) : absolute;
      assert.ok(targetFile === root || targetFile.startsWith(`${root}${path.sep}`), `Link escapes repository: ${relative} -> ${rawTarget}.`);
      assert.ok(fs.existsSync(targetFile), `Broken documentation link: ${relative} -> ${rawTarget}.`);
      if (anchor && fs.statSync(targetFile).isFile() && path.extname(targetFile).toLowerCase() === '.md') {
        const targetHeadings = headings(fs.readFileSync(targetFile, 'utf8'));
        assert.ok(targetHeadings.has(anchor.toLowerCase()), `Broken documentation anchor: ${relative} -> ${rawTarget}.`);
      }
    }
  }
}

function validateSensitiveContent() {
  const files = markdownFiles().concat(['package.json']);
  const forbidden = [
    { label: 'Windows user path', pattern: /[A-Za-z]:\\Users\\/i },
    { label: 'macOS user path', pattern: /\/Users\/[^/\s]+/ },
    { label: 'Linux home path', pattern: /\/home\/[^/\s]+/ },
    { label: 'private key block', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
    { label: 'GitHub token', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
    { label: 'OpenAI-style secret', pattern: /\bsk-[A-Za-z0-9]{20,}\b/ },
    { label: 'AWS access key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  ];
  for (const relative of files) {
    const content = fs.readFileSync(path.join(root, relative), 'utf8');
    for (const rule of forbidden) assert.doesNotMatch(content, rule.pattern, `${rule.label} found in ${relative}.`);
  }
}

function readVsixEntries(vsixPath) {
  return new Promise((resolve, reject) => {
    yauzl.open(vsixPath, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) return reject(error ?? new Error('Unable to open VSIX.'));
      const entries = [];
      zip.on('error', reject);
      zip.on('end', () => resolve(entries));
      zip.on('entry', (entry) => { entries.push(entry.fileName.replace(/\\/g, '/')); zip.readEntry(); });
      zip.readEntry();
    });
  });
}

async function validatePackage() {
  const vsixPath = path.join(root, `${manifest.name}-${manifest.version}.vsix`);
  assert.ok(fs.existsSync(vsixPath), 'Run npm run package before release-readiness validation.');
  const entries = await readVsixEntries(vsixPath);
  const required = [
    'extension/package.json',
    'extension/readme.md',
    'extension/changelog.md',
    'extension/LICENSE.txt',
    'extension/docs/CONTRIBUTING.md',
    'extension/docs/FINAL_AUDIT.md',
    'extension/docs/V1_CERTIFICATION.md',
    'extension/docs/KNOWN_LIMITATIONS.md',
    'extension/docs/ARCHITECTURE.md',
    'extension/docs/SECURITY.md',
    'extension/docs/RECOVERY.md',
    'extension/docs/RELEASE_CHECKLIST.md',
    'extension/media/jarvis.svg',
    'extension/media/missionTimeline.css',
    'extension/media/missionTimeline.js',
    'extension/out/extension.js',
    'extension/out/services/MissionRecoveryRepository.js',
  ];
  for (const item of required) assert.ok(entries.includes(item), `Required VSIX file missing: ${item}.`);
  const forbidden = entries.filter((entry) =>
    /(?:^|\/)(?:src|tests|scripts|coverage|screenshots|recordings|\.vscode)(?:\/|$)/i.test(entry) ||
    /\.(?:map|ts|log|env|pem|key|p12|pfx|vsix|code-workspace)$/i.test(entry) ||
    /(?:^|\/)\.env(?:\.|$)/i.test(entry)
  );
  assert.deepEqual(forbidden, [], `Forbidden VSIX files: ${forbidden.join(', ')}`);
}

async function main() {
  validateMetadata();
  validateContributions();
  validateDocumentation();
  validateSensitiveContent();
  await validatePackage();
  process.stdout.write('Release-readiness validation passed.\n');
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Release-readiness validation failed.'}\n`);
  process.exitCode = 1;
});
