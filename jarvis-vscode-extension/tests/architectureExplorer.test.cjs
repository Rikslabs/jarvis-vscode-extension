const assert = require('node:assert/strict');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { ARCHITECTURE_NODE_LIMIT, RepositoryIntelligenceService } = require('../out/services/RepositoryIntelligenceService');
const { ArchitectureExplorer, filterArchitectureNodes } = require('../out/ui/mission/ArchitectureExplorer');
const { RepositoryIntelligenceController } = require('../out/ui/RepositoryIntelligenceController');

function snapshot(overrides = {}) {
  return {
    workspaceId: '0123456789abcdef01234567', state: 'ready', generatedAt: '2026-07-22T00:00:00.000Z',
    languages: ['TypeScript'], frameworks: [], projectLayers: ['frontend', 'detached'],
    confirmedFiles: ['a/index.ts', 'a/b/client.ts', 'b/a/server.ts', 'tests/index.test.ts'],
    likelyModules: ['a', 'b', 'tests'], entryPoints: ['a/index.ts'], tests: ['tests/index.test.ts'],
    contextQuality: 'complete', diagnostics: [], insights: [], ...overrides,
  };
}

function service() {
  return new RepositoryIntelligenceService({ getPlanningContext: async () => ({ sanitized: true }) }, { now: () => 0 });
}

test('derives a deterministic bounded graph solely from one intelligence snapshot', () => {
  const intelligence = service();
  const first = intelligence.architecture(snapshot());
  const second = intelligence.architecture({ ...snapshot(), generatedAt: '2099-01-01T00:00:00.000Z' });
  assert.deepEqual(first, second);
  assert.equal(first.nodes.some((node) => node.kind === 'entry'), true);
  assert.equal(first.nodes.some((node) => node.kind === 'test'), true);
  assert.equal(first.nodes.some((node) => node.kind === 'layer'), true);
  assert.equal(first.nodes.some((node) => node.kind === 'module'), true);
  assert.equal(first.relationships.some((edge) => edge.evidence === 'confirmed'), true);
  assert.equal(first.relationships.some((edge) => edge.evidence === 'inferred' && edge.kind === 'depends_on'), true);
  assert.equal(first.cycles.length, 1);
  assert.equal(first.disconnectedNodeIds.length > 0, true);
});

test('handles empty, partial, disconnected, and oversized repositories safely', () => {
  const intelligence = service();
  assert.equal(intelligence.architecture(snapshot({ confirmedFiles: [], likelyModules: [], projectLayers: [], entryPoints: [], tests: [] })).state, 'empty');
  assert.equal(intelligence.architecture(snapshot({ contextQuality: 'partial' })).state, 'partial');
  const files = Array.from({ length: ARCHITECTURE_NODE_LIMIT + 50 }, (_, index) => `module/file-${index}.ts`);
  const bounded = intelligence.architecture(snapshot({ confirmedFiles: files, likelyModules: ['module'], projectLayers: [], entryPoints: [], tests: [] }));
  assert.equal(bounded.nodes.length, ARCHITECTURE_NODE_LIMIT);
  assert.equal(bounded.truncated, true);
});

test('renders searchable nodes, selection affordances, graph evidence, and summary counts', () => {
  const graph = service().architecture(snapshot());
  const html = renderToStaticMarkup(React.createElement(ArchitectureExplorer, { graph }));
  assert.match(html, /ARCHITECTURE EXPLORER/);
  assert.match(html, /confirmed/);
  assert.match(html, /inferred/);
  assert.match(html, /relationships/);
  assert.deepEqual(filterArchitectureNodes(graph, 'entry').map((node) => node.location), ['a/index.ts']);
});

test('caches architecture by workspace and unchanged snapshot generation', async () => {
  const intelligence = new RepositoryIntelligenceService({ getPlanningContext: async () => ({ sanitized: true, workspaceIdentity: { id: 'same', name: 'same', root: 'C:/same' }, relevantFiles: [{ path: 'src/index.ts', module: 'src' }] }) }, { now: () => 1000 });
  const original = intelligence.architecture.bind(intelligence);
  let calls = 0;
  intelligence.architecture = (value) => { calls++; return original(value); };
  let revision = 0;
  const controller = new RepositoryIntelligenceController({ get currentRevision() { return revision; }, publishRepositoryIntelligence() { revision++; }, publishCodeReview() { revision++; }, publishImpactAnalysis() { revision++; } }, intelligence);
  await controller.refresh();
  await controller.refresh();
  assert.equal(calls, 1);
});
