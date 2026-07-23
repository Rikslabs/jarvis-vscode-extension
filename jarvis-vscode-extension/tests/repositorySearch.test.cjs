const assert = require('node:assert/strict');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { createHash } = require('node:crypto');
const Module = require('node:module');
const { RepositorySearchService, REPOSITORY_SEARCH_RESULT_LIMIT } = require('../out/services/RepositorySearchService');
const { RepositorySearchController } = require('../out/ui/RepositorySearchController');
const { RepositorySearch } = require('../out/ui/mission/RepositorySearch');
const { isHostToWebviewMessage, isWebviewToHostMessage } = require('../out/ui/webviewMessageContract');

const repositoryId = '111111111111111111111111';
const fingerprint = 'aaaaaaaaaaaaaaaaaaaaaaaa';

function sources() {
  const intelligence = {
    workspaceId: repositoryId, state: 'ready', generatedAt: '2026-01-01T00:00:00.000Z', languages: ['TypeScript'], frameworks: ['React'], projectLayers: ['application'],
    confirmedFiles: ['src/index.ts', 'src/service.ts', 'tests/service.test.ts'], likelyModules: ['core'], entryPoints: ['src/index.ts'], tests: ['tests/service.test.ts'], contextQuality: 'complete', diagnostics: [], insights: [],
  };
  const architecture = {
    snapshotKey: fingerprint, state: 'ready', truncated: false, cycles: [], disconnectedNodeIds: [],
    nodes: [
      { id: '1111111111111111', kind: 'file', label: 'service', location: 'src/service.ts', confirmed: true },
      { id: '2222222222222222', kind: 'module', label: 'service', confirmed: false },
      { id: '3333333333333333', kind: 'module', label: 'core', confirmed: false },
    ], relationships: [],
  };
  return {
    intelligence, architecture,
    review: { snapshotKey: fingerprint, scope: 'repository', selectedFiles: [], findings: [{ id: '4444444444444444', severity: 'medium', category: 'maintainability', location: 'src/service.ts', explanation: 'Service needs clearer ownership.', recommendedAction: 'Document the boundary.' }] },
    memories: [{ id: '555555555555555555555555', version: 1, timestamp: '2026-01-01T00:00:00.000Z', repositoryId, repositoryFingerprint: fingerprint, category: 'preference', confidence: 'high', evidence: ['Explicit preference'], source: 'user_preference', summary: 'Prefer deterministic tests.', why: 'User preference.', state: 'active' }],
    history: [{ missionId: 'mission-1', title: 'Service migration', outcome: 'completed', startedAt: '2026-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:01:00.000Z', durationMs: 60000, stepSummary: 'Migrated service.', diagnostics: ['Passed.'] }],
  };
}

test('search derives every category solely from existing projections with stable bounded results', () => {
  const service = new RepositorySearchService();
  const first = service.search(sources(), '');
  const second = service.search(sources(), '');
  assert.deepEqual(first, second);
  assert.equal(first.modelVersion, 1);
  assert.ok(first.results.length <= REPOSITORY_SEARCH_RESULT_LIMIT);
  assert.deepEqual(new Set(first.results.map((item) => item.category)), new Set(['module', 'file', 'layer', 'entry', 'test', 'review', 'memory', 'history']));
  assert.equal(first.results.every((item) => /^[a-f0-9]{24}$/.test(item.id) && item.context.length <= 300), true);
});

test('ranking applies exact, prefix, structural/context, evidence, and stable tie rules', () => {
  const service = new RepositorySearchService();
  const core = service.search(sources(), 'core').results;
  assert.equal(core[0].title, 'core');
  const serviceResults = service.search(sources(), 'service').results;
  assert.equal(serviceResults[0].title, 'service');
  assert.equal(serviceResults[0].evidence, 'confirmed');
  assert.equal(serviceResults[1].title, 'service');
  assert.equal(serviceResults[1].evidence, 'inferred');
  assert.deepEqual(service.search(sources(), 'deterministic', 'memory').results.map((item) => item.category), ['memory']);
  assert.deepEqual(service.search(sources(), 'clearer ownership').results.map((item) => item.category), ['review']);
});

test('controller validates revision, repository, fingerprint, result ID, and confirmed file membership', async () => {
  let revision = 1;
  const published = [];
  const opened = [];
  const currentSources = sources();
  const host = { get currentRevision() { return revision; }, getRepositorySearchSources: () => currentSources, publishRepositorySearch(model) { published.push(model); revision++; } };
  const controller = new RepositorySearchController(host, new RepositorySearchService(), { async openConfirmedFile(id, file) { opened.push([id, file]); return true; } });
  await controller.handle({ type: 'search', revision: 1, repositoryId, repositoryFingerprint: fingerprint, query: 'src/index.ts', category: 'entry' });
  const result = published[0].results[0];
  await controller.handle({ type: 'navigate', revision: 2, repositoryId, repositoryFingerprint: fingerprint, resultId: result.id });
  assert.deepEqual(opened, [[repositoryId, 'src/index.ts']]);
  assert.equal(published.at(-1).selectedResultId, result.id);
  await controller.handle({ type: 'navigate', revision: 1, repositoryId, repositoryFingerprint: fingerprint, resultId: result.id });
  await controller.handle({ type: 'navigate', revision, repositoryId: '999999999999999999999999', repositoryFingerprint: fingerprint, resultId: result.id });
  await controller.handle({ type: 'navigate', revision, repositoryId, repositoryFingerprint: fingerprint, resultId: '999999999999999999999999' });
  assert.equal(opened.length, 1);
});

test('production navigator rejects traversal, absolute paths, and mismatched workspaces before opening', async () => {
  const folder = { uri: { fsPath: 'C:\\workspace', path: 'C:/workspace', toString: () => 'workspace-uri' } };
  const opened = [];
  const vscode = {
    Uri: { joinPath: (base, ...parts) => ({ fsPath: `${base.fsPath}\\${parts.join('\\')}` }) },
    workspace: { workspaceFolders: [folder], getWorkspaceFolder: () => folder, openTextDocument: async (uri) => { opened.push(uri); return { uri }; } },
    window: { activeTextEditor: undefined, showTextDocument: async () => undefined },
  };
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) { return request === 'vscode' ? vscode : originalLoad.call(this, request, parent, isMain); };
  delete require.cache[require.resolve('../out/ui/VsCodeRepositoryNavigator')];
  const { VsCodeRepositoryNavigator } = require('../out/ui/VsCodeRepositoryNavigator');
  Module._load = originalLoad;
  const navigator = new VsCodeRepositoryNavigator(async (value) => value);
  const id = createHash('sha256').update('workspace-uri').digest('hex').slice(0, 24);
  assert.equal(await navigator.openConfirmedFile(id, '../secret.txt'), false);
  assert.equal(await navigator.openConfirmedFile(id, 'C:/secret.txt'), false);
  assert.equal(await navigator.openConfirmedFile('999999999999999999999999', 'src/index.ts'), false);
  assert.equal(await navigator.openConfirmedFile(id, 'src/index.ts'), true);
  assert.equal(opened.length, 1);
  const escaping = new VsCodeRepositoryNavigator(async (value) => value.endsWith('index.ts') ? 'C:\\outside\\index.ts' : value);
  assert.equal(await escaping.openConfirmedFile(id, 'src/index.ts'), false);
  assert.equal(opened.length, 1);
});

test('strict contracts reject stale-shaped, forged, malformed, cross-shaped, and oversized search messages', () => {
  const service = new RepositorySearchService();
  const search = service.search(sources(), 'service');
  const model = { mission: null, repositoryIntelligence: sources().intelligence, architecture: sources().architecture, repositorySearch: search };
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model }), true);
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model: { ...model, repositorySearch: { ...search, results: Array(51).fill(search.results[0]) } } }), false);
  assert.equal(isWebviewToHostMessage({ type: 'repositorySearch', revision: 1, repositoryId, repositoryFingerprint: fingerprint, query: 'service' }), true);
  assert.equal(isWebviewToHostMessage({ type: 'repositorySearch', revision: 1, repositoryId, repositoryFingerprint: fingerprint, query: 'x'.repeat(101) }), false);
  assert.equal(isWebviewToHostMessage({ type: 'repositoryNavigate', revision: 1, repositoryId, repositoryFingerprint: fingerprint, resultId: search.results[0].id, path: '../secret' }), false);
  assert.equal(isWebviewToHostMessage({ type: 'repositoryNavigate', revision: 1, repositoryId, repositoryFingerprint: fingerprint, resultId: 'bad' }), false);
});

test('search UI restores query, results, selection, and navigation actions from the host model', () => {
  const model = new RepositorySearchService().search(sources(), 'service');
  const selected = { ...model, selectedResultId: model.results[0].id };
  const html = renderToStaticMarkup(React.createElement(RepositorySearch, { model: selected, repositoryId, repositoryFingerprint: fingerprint }));
  assert.match(html, /REPOSITORY SEARCH/);
  assert.match(html, /value="service"/);
  assert.match(html, /Inspect Architecture|Open File/);
  assert.match(html, /is-selected/);
});
