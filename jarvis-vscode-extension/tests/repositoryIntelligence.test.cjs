const assert = require('node:assert/strict');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { RepositoryIntelligenceService } = require('../out/services/RepositoryIntelligenceService');
const { RepositoryIntelligenceController } = require('../out/ui/RepositoryIntelligenceController');
const { RepositoryIntelligence, filterRepositoryInsights } = require('../out/ui/mission/RepositoryIntelligence');

let now = Date.parse('2026-07-22T10:00:00.000Z');
function context(overrides = {}) {
  return {
    sanitized: true,
    workspaceIdentity: { id: 'workspace-a', name: 'Workspace A', root: 'C:/repo' },
    languages: ['TypeScript'], frameworks: ['React'], architectureHints: ['frontend'],
    relevantFiles: [
      { path: 'src/index.ts', module: 'src', layer: 'frontend', summary: 'Application entry point.' },
      { path: 'tests/app.test.ts', module: 'tests', layer: 'testing' },
      { path: '../secret.env', summary: 'must not render' },
    ], testFrameworks: ['node:test'], buildTools: ['TypeScript'], ...overrides,
  };
}

function service(value = context()) {
  return new RepositoryIntelligenceService({ getPlanningContext: async () => value }, { now: () => now++ });
}

test('builds a bounded sanitized snapshot from repository planning context', async () => {
  const snapshot = await service().analyze();
  assert.equal(snapshot.state, 'ready');
  assert.deepEqual(snapshot.languages, ['TypeScript']);
  assert.deepEqual(snapshot.frameworks, ['React']);
  assert.deepEqual(snapshot.entryPoints, ['src/index.ts']);
  assert.deepEqual(snapshot.tests, ['tests/app.test.ts']);
  assert.equal(snapshot.confirmedFiles.includes('../secret.env'), false);
  assert.doesNotMatch(snapshot.workspaceId, /workspace|repo|[\\/]/i);
  assert.deepEqual(snapshot.likelyModules, ['src', 'tests']);
  assert.equal(snapshot.insights.some((item) => item.explanation.includes('must not render')), false);
});

test('supports partial, empty, loading, stale, and failed snapshots without raw errors', async () => {
  assert.equal((await service(context({ contextTruncated: true })).analyze()).state, 'partial');
  assert.equal((await service(context({ relevantFiles: [] })).analyze()).state, 'empty');
  const intelligence = service();
  const loading = intelligence.loading('workspace-a');
  assert.equal(loading.state, 'loading');
  assert.equal(intelligence.stale(await intelligence.analyze()).state, 'stale');
  const failed = await new RepositoryIntelligenceService({ getPlanningContext: async () => { throw new Error('secret stack'); } }, { now: () => now++ }).analyze();
  assert.equal(failed.state, 'failed');
  assert.doesNotMatch(JSON.stringify(failed), /secret stack/);
});

test('omits security-sensitive paths through the existing context security boundary', async () => {
  const unsafe = context({ relevantFiles: [...context().relevantFiles, { path: '.env', summary: 'sensitive configuration' }] });
  const snapshot = await service(unsafe).analyze();
  assert.equal(snapshot.confirmedFiles.includes('.env'), false);
  assert.equal(snapshot.state, 'partial');
});

test('controller caches one host-owned snapshot, rejects stale refreshes, and invalidates safely', async () => {
  const published = [];
  let revision = 4;
  let calls = 0;
  const host = { get currentRevision() { return revision; }, publishRepositoryIntelligence(snapshot) { published.push(snapshot); revision++; }, publishCodeReview() { revision++; }, publishImpactAnalysis() { revision++; } };
  const intelligence = service();
  const original = intelligence.analyze.bind(intelligence);
  intelligence.analyze = async () => { calls++; return original(); };
  const controller = new RepositoryIntelligenceController(host, intelligence);
  await controller.refresh(3);
  assert.equal(calls, 0);
  await controller.refresh(4);
  assert.equal(calls, 1);
  assert.deepEqual(published.map((item) => item.state), ['loading', 'ready']);
  controller.invalidate();
  assert.equal(published.at(-1).state, 'stale');
});

test('workspace invalidation discards an in-flight snapshot before publishing the new workspace', async () => {
  let release;
  let call = 0;
  const first = new Promise((resolve) => { release = resolve; });
  const intelligence = new RepositoryIntelligenceService({
    getPlanningContext: async () => ++call === 1 ? first : context({ workspaceIdentity: { id: 'workspace-b', name: 'B', root: 'C:/b' } }),
  }, { now: () => now++ });
  let revision = 0;
  const published = [];
  const controller = new RepositoryIntelligenceController({
    get currentRevision() { return revision; },
    publishRepositoryIntelligence(snapshot) { published.push(snapshot); revision++; },
    publishCodeReview() { revision++; },
    publishImpactAnalysis() { revision++; },
  }, intelligence);
  const initial = controller.refresh();
  await Promise.resolve();
  const changed = controller.workspaceChanged();
  release(context());
  await Promise.all([initial, changed]);
  assert.equal(published.filter((snapshot) => snapshot.state === 'ready').length, 1);
  assert.equal(published.at(-1).state, 'ready');
});

test('renders repository states and searchable concise insights read-only', () => {
  return service().analyze().then((snapshot) => {
    const html = renderToStaticMarkup(React.createElement(RepositoryIntelligence, { snapshot }));
    assert.match(html, /REPOSITORY INTELLIGENCE/);
    assert.match(html, /Languages/);
    assert.match(html, /src\/index.ts/);
    assert.deepEqual(filterRepositoryInsights(snapshot, 'entry').map((item) => item.path), ['src/index.ts']);
    assert.doesNotMatch(html, /execute|modify|delete/i);
  });
});
