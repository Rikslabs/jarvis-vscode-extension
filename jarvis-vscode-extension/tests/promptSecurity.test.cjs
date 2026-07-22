const assert = require('node:assert/strict');
const test = require('node:test');
const { PromptSecurityService } = require('../out/security/PromptSecurityService');

const security = new PromptSecurityService();

test('detects sensitive filenames and cloud credential paths without rejecting ordinary source', () => {
  for (const file of [
    '.env', '.env.production', 'server.pem', 'id_rsa', '.ssh/id_ed25519',
    '.aws/credentials', 'config/service-account.json', 'secrets.json', 'client.p12',
  ]) {
    assert.equal(security.isSensitivePath(file), true, file);
  }
  assert.equal(security.isSensitivePath('src/security/PromptSecurityService.ts'), false);
  assert.equal(security.isSensitivePath('src/keyboard.ts'), false);
});

test('omits Docker and common OCI registry credential paths', () => {
  for (const file of [
    '.docker/config.json',
    '/home/user/.docker/config.json',
    '.config/containers/auth.json',
    'containers/auth.json',
    '.containers/auth.json',
    '.dockercfg',
    '.dockerconfigjson',
    'registry-auth.json',
    'registry-credentials.json',
    'oci-auth.json',
    'bin/docker-credential-secretservice',
  ]) {
    assert.equal(security.isSensitivePath(file), true, file);
  }
  assert.equal(security.isSensitivePath('config/application.json'), false);
  assert.equal(security.isSensitivePath('src/docker/client.ts'), false);
});

test('omits Yarn and generic registry credential files while accepting ordinary YAML', () => {
  for (const file of [
    '.yarnrc',
    '.yarnrc.yml',
    '.yarnrc.yaml',
    'registry-auth',
    'registry-auth.yaml',
    'registry-credential',
    'registry-credential.yml',
    'registry-credentials.toml',
  ]) {
    assert.equal(security.isSensitivePath(file), true, file);
  }
  assert.equal(security.isSensitivePath('config/application.yml'), false);
  assert.equal(security.isSensitivePath('docs/registry-architecture.yaml'), false);
});

test('omits Yarn credential files without exposing removed credentials', () => {
  const ident = 'alice@example.com:yarn-password';
  const token = 'yarn-token-secret';
  for (const sourcePath of ['/workspace/.yarnrc', '/workspace/.yarnrc.yml']) {
    const active = security.sanitizeActiveFile({
      filename: sourcePath.split('/').at(-1),
      absolutePath: sourcePath,
      language: 'yaml',
      contents: `npmAuthIdent: "${ident}"\nnpmAuthToken: "${token}"`,
    });
    const selection = security.sanitizeSelectedText(
      { text: `npmAuthToken: "${token}"`, startLine: 1, endLine: 1 },
      sourcePath
    );
    const serialized = JSON.stringify({ active, selection });
    assert.equal(active.value, null);
    assert.equal(selection.value, null);
    assert.doesNotMatch(serialized, new RegExp(`${ident}|${token}`));
  }
});

test('redacts Yarn authentication fields without leaking values through output or warnings', () => {
  const ident = 'alice@example.com:yarn-password';
  const token = 'yarn-token-secret';
  const alwaysAuthValue = 'attached-sensitive-value';
  const result = security.sanitizeText([
    `npmAuthIdent: "${ident}"`,
    `npmAuthToken: ${token}`,
    `npmAlwaysAuth: "${alwaysAuthValue}"`,
    'npmAlwaysAuth: true',
  ].join('\n'));
  const surfaced = JSON.stringify({ output: result.value, warnings: result.warnings, errors: [] });
  assert.doesNotMatch(surfaced, new RegExp(`${ident}|${token}|${alwaysAuthValue}`));
  assert.match(result.value, /npmAlwaysAuth: true/);
  assert.equal(result.redacted, true);
});

test('omits Docker config active files, selections, and search previews without leaking values', () => {
  const auth = 'dXNlcjpwYXNzd29yZA==';
  const identityToken = 'registry-identity-token-value';
  const file = security.sanitizeActiveFile({
    filename: 'config.json',
    absolutePath: '/home/user/.docker/config.json',
    language: 'json',
    contents: JSON.stringify({ auths: { registry: { auth, identitytoken: identityToken } } }),
  });
  const selection = security.sanitizeSelectedText(
    { text: `"auth":"${auth}"`, startLine: 1, endLine: 1 },
    '/home/user/.docker/config.json'
  );
  const search = security.sanitizeSearchResults([{
    filename: 'config.json',
    path: '/home/user/.docker/config.json',
    matchingLine: 1,
    preview: `"identitytoken":"${identityToken}"`,
  }]);
  const serialized = JSON.stringify({ file, selection, search });
  assert.equal(file.value, null);
  assert.equal(selection.value, null);
  assert.deepEqual(search.value, []);
  assert.doesNotMatch(serialized, new RegExp(`${auth}|${identityToken}`));
});

test('redacts Docker auth, identity tokens, registry tokens, and credential-helper entries', () => {
  const credentials = {
    auth: 'dXNlcjpwYXNzd29yZA==',
    identitytoken: 'identity-token-secret',
    registryToken: 'registry-token-secret',
    registryCredentials: 'registry-credentials-secret',
    credsStore: 'desktop-secret-helper',
    credHelpers: { 'registry.example.com': 'secretservice' },
    '.dockerconfigjson': 'eyJhdXRocyI6eyJyZWdpc3RyeSI6eyJhdXRoIjoic2VjcmV0In19fQ==',
  };
  const result = security.sanitizeText(JSON.stringify(credentials));
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(
    serialized,
    /dXNlcjpwYXNzd29yZA==|identity-token-secret|registry-token-secret|registry-credentials-secret|desktop-secret-helper|secretservice|eyJhdXRocyI6/
  );
  assert.match(result.value, /REDACTED/);
  assert.equal(result.warnings.some((warning) => /identity-token-secret|registry-token-secret/.test(warning)), false);
});

test('preserves ordinary JSON without registry credential fields', () => {
  const json = JSON.stringify({ name: 'web-service', enabled: true, registry: 'registry.example.com' });
  const result = security.sanitizeText(json);
  assert.equal(result.value, json);
  assert.equal(result.redacted, false);
});

test('omits env active files and selections instead of exposing their contents', () => {
  const file = security.sanitizeActiveFile({
    filename: '.env', absolutePath: '/workspace/.env', language: 'dotenv', contents: 'API_KEY=raw-secret',
  });
  const selection = security.sanitizeSelectedText(
    { text: 'API_KEY=raw-secret', startLine: 1, endLine: 1 },
    '/workspace/.env'
  );
  assert.equal(file.value, null);
  assert.equal(selection.value, null);
  assert.equal(JSON.stringify([file, selection]).includes('raw-secret'), false);
});

test('redacts private keys, API keys, bearer tokens, connection strings, and JWT values', () => {
  const privateData = '-----BEGIN RSA PRIVATE KEY-----\nprivate-material\n-----END RSA PRIVATE KEY-----';
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature1234';
  const input = [
    privateData,
    'API_KEY=supersecret123',
    'Authorization: Bearer abc.def.ghi',
    'DATABASE_URL=postgres://admin:hunter2@localhost/app',
    jwt,
  ].join('\n');
  const result = security.sanitizeText(input);
  assert.doesNotMatch(result.value, /private-material|supersecret123|abc\.def\.ghi|hunter2|signature1234/);
  assert.match(result.value, /REDACTED/);
  assert.equal(JSON.stringify(result.warnings).includes('supersecret123'), false);
});

test('preserves ordinary source code and secret-handling expressions', () => {
  const source = 'const secret = getSecret();\nexport function add(a: number, b: number) { return a + b; }';
  const result = security.sanitizeText(source);
  assert.equal(result.value, source);
  assert.equal(result.redacted, false);
});

test('enforces line and UTF-8 byte limits', () => {
  const lineLimited = security.sanitizeText('one\ntwo\nthree', { maxLines: 2, maxBytes: 100 });
  assert.match(lineLimited.value, /^one\ntwo\n\[TRUNCATED\]$/);
  const byteLimited = security.sanitizeText('😀'.repeat(100), { maxLines: 10, maxBytes: 32 });
  assert.ok(Buffer.byteLength(byteLimited.value, 'utf8') <= 32);
  assert.match(byteLimited.value, /TRUNCATED/);
});

test('sanitizes selected text and search previews and removes sensitive search paths', () => {
  const selected = security.sanitizeSelectedText(
    { text: 'API_KEY="selected-secret"', startLine: 4, endLine: 4 },
    '/workspace/src/config.ts'
  );
  const search = security.sanitizeSearchResults([
    { filename: '.env', path: '/workspace/.env', matchingLine: 1, preview: 'API_KEY=env-secret' },
    { filename: 'config.ts', path: '/workspace/src/config.ts', matchingLine: 2, preview: 'Bearer preview.secret.value' },
  ]);
  const serialized = JSON.stringify({ selected, search });
  assert.doesNotMatch(serialized, /selected-secret|env-secret|preview\.secret\.value/);
  assert.equal(search.value.length, 1);
  assert.equal(search.value[0].filename, 'config.ts');
});
