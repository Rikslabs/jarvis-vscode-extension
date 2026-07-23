const assert = require('node:assert/strict');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { RepositoryIntelligenceService, IMPACT_DEPTH_LIMIT, IMPACT_NODE_LIMIT } = require('../out/services/RepositoryIntelligenceService');
const { RepositoryIntelligenceController } = require('../out/ui/RepositoryIntelligenceController');
const { ImpactAnalysis } = require('../out/ui/mission/ImpactAnalysis');

const id = (character) => character.repeat(16);
function graph(overrides = {}) {
  const nodes = [
    { id: id('a'), kind: 'module', label: 'core', confirmed: false },
    { id: id('b'), kind: 'module', label: 'consumer', confirmed: false },
    { id: id('c'), kind: 'file', label: 'core.ts', location: 'core/core.ts', confirmed: true },
    { id: id('d'), kind: 'entry', label: 'index.ts', location: 'core/index.ts', confirmed: true },
    { id: id('e'), kind: 'test', label: 'core.test.ts', location: 'tests/core.test.ts', confirmed: true },
  ];
  const relationship = (edgeId, source, target, kind, evidence) => ({ id: id(edgeId), source, target, kind, evidence, explanation: `${kind} ${evidence} evidence.` });
  const relationships = [
    relationship('1', id('a'), id('c'), 'contains', 'confirmed'),
    relationship('2', id('a'), id('d'), 'contains', 'confirmed'),
    relationship('3', id('b'), id('a'), 'depends_on', 'inferred'),
    relationship('4', id('e'), id('c'), 'tests', 'inferred'),
  ];
  return { snapshotKey: '0123456789abcdef01234567', state: 'ready', nodes, relationships, cycles: [], disconnectedNodeIds: [], truncated: false, ...overrides };
}

function service() { return new RepositoryIntelligenceService({ getPlanningContext: async () => ({ sanitized: true }) }, { now: () => 0 }); }

test('calculates deterministic confirmed and inferred downstream impacts with evidence', () => {
  const intelligence = service();
  const first = intelligence.impact(graph(), id('c'));
  const second = intelligence.impact(graph(), id('c'));
  assert.deepEqual(first, second);
  assert.deepEqual(first.affectedModuleIds, [id('a'), id('b')]);
  assert.deepEqual(first.affectedEntryPointIds, [id('d')]);
  assert.deepEqual(first.affectedTestIds, [id('e')]);
  assert.equal(first.impacts.find((impact) => impact.nodeId === id('a')).confidence, 'medium');
  assert.equal(first.impacts.find((impact) => impact.nodeId === id('b')).evidenceType, 'inferred');
  assert.equal(first.impacts.every((impact) => impact.evidence.length >= impact.depth), true);
});

test('is cycle-safe, rejects unknown nodes, and degrades at traversal bounds', () => {
  const intelligence = service();
  const cyclic = graph({ relationships: [...graph().relationships, { id: id('5'), source: id('a'), target: id('b'), kind: 'depends_on', evidence: 'inferred', explanation: 'Cycle.' }] });
  assert.equal(intelligence.impact(cyclic, id('c')).impacts.length, 4);
  assert.equal(intelligence.impact(cyclic, id('f')), undefined);
  const nodes = Array.from({ length: IMPACT_DEPTH_LIMIT + 3 }, (_, index) => ({ id: index.toString(16).padStart(16, '0'), kind: 'module', label: `m${index}`, confirmed: false }));
  const relationships = nodes.slice(1).map((node, index) => ({ id: (index + 100).toString(16).padStart(16, '0'), source: node.id, target: nodes[index].id, kind: 'depends_on', evidence: 'confirmed', explanation: 'Chain.' }));
  const bounded = intelligence.impact(graph({ nodes, relationships }), nodes[0].id);
  assert.equal(bounded.dependencyDepth, IMPACT_DEPTH_LIMIT);
  assert.equal(bounded.truncated, true);
  assert.equal(bounded.impacts.length < IMPACT_NODE_LIMIT, true);
});

test('controller caches impacts per snapshot and clears them on invalidation', async () => {
  const intelligence = service();
  intelligence.analyze = async () => ({ workspaceId: 'workspace', state: 'ready', generatedAt: '1970-01-01T00:00:00.000Z', languages: [], frameworks: [], projectLayers: [], confirmedFiles: [], likelyModules: [], entryPoints: [], tests: [], contextQuality: 'complete', diagnostics: [], insights: [] });
  intelligence.architecture = () => graph();
  const originalImpact = intelligence.impact.bind(intelligence);
  let calls = 0;
  intelligence.impact = (...args) => { calls++; return originalImpact(...args); };
  let revision = 0;
  const published = [];
  const controller = new RepositoryIntelligenceController({ get currentRevision() { return revision; }, publishRepositoryIntelligence() { revision++; }, publishCodeReview() { revision++; }, publishImpactAnalysis(value) { published.push(value); revision++; } }, intelligence);
  await controller.refresh();
  controller.analyzeImpact(revision, id('c'));
  controller.analyzeImpact(revision, id('c'));
  assert.equal(calls, 1);
  controller.invalidate();
  assert.equal(published.at(-1), undefined);
});

test('renders impact counts, confidence, depth, rationale, and evidence', () => {
  const analysis = service().impact(graph(), id('c'));
  const html = renderToStaticMarkup(React.createElement(ImpactAnalysis, { analysis }));
  assert.match(html, /IMPACT ANALYSIS/);
  assert.match(html, /2 modules/);
  assert.match(html, /high confidence/);
  assert.match(html, /inferred/);
  assert.match(html, /Evidence/);
});
