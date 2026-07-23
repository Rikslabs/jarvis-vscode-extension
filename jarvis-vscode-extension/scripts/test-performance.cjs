const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const budgets = require('./performance-budgets.cjs');
const { createWebviewView, withActivatedVsix } = require('./vsix-activation-harness.cjs');

function percentile(values, ratio = 0.5) { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))]; }
async function measureAsync(action, iterations = 15) { await action(); const values = []; for (let index = 0; index < iterations; index++) { const started = performance.now(); await action(); values.push(performance.now() - started); } return percentile(values); }
function measureSync(action, iterations = 30) { action(); const values = []; for (let index = 0; index < iterations; index++) { const started = performance.now(); action(); values.push(performance.now() - started); } return percentile(values); }
function fixture(size, kind, workspace = 'performance-workspace') {
  const relevantFiles = Array.from({ length: size }, (_, index) => ({ path: `module-${index % 20}/feature-${index}.ts`, module: `module-${index % 20}`, layer: index % 2 ? 'backend' : 'frontend', language: 'TypeScript', summary: 'Deterministic metadata fixture.' }));
  if (kind === 'cyclic') relevantFiles.splice(0, 2, { path: 'a/b/client.ts', module: 'a' }, { path: 'b/a/server.ts', module: 'b' });
  return { sanitized: true, workspaceIdentity: { id: workspace, name: workspace, root: `C:/${workspace}` }, languages: ['TypeScript'], frameworks: ['React'], architectureHints: ['frontend', 'backend'], relevantFiles, contextTruncated: kind === 'oversized' };
}

async function main() {
  const activation = await withActivatedVsix(async ({ activationMs, extensionRoot, metrics, vsixPath }) => {
    const bundlePath = path.join(extensionRoot, 'media', 'missionTimeline.js');
    const bundle = fs.readFileSync(bundlePath, 'utf8');
    const timelineBundleBytes = Buffer.byteLength(bundle);
    const timelineCompileMs = measureSync(() => new vm.Script(bundle), 10);
    const vsixBytes = fs.statSync(vsixPath).size;
    assert.ok(activationMs <= budgets.activationMs, `activation ${activationMs.toFixed(2)}ms exceeds ${budgets.activationMs}ms`);
    assert.ok(timelineBundleBytes <= budgets.timelineBundleBytes, `timeline bundle ${timelineBundleBytes} exceeds ${budgets.timelineBundleBytes}`);
    assert.ok(timelineCompileMs <= budgets.timelineCompileMs, `timeline compile ${timelineCompileMs.toFixed(2)}ms exceeds ${budgets.timelineCompileMs}ms`);
    assert.ok(vsixBytes <= budgets.vsixBytes, `VSIX ${vsixBytes} exceeds ${budgets.vsixBytes}`);

    const { RepositoryIntelligenceService, ARCHITECTURE_NODE_LIMIT, ARCHITECTURE_RELATIONSHIP_LIMIT, IMPACT_NODE_LIMIT, CODE_REVIEW_FINDING_LIMIT } = require(path.join(extensionRoot, 'out', 'services', 'RepositoryIntelligenceService.js'));
    const { RepositoryIntelligenceController, ARCHITECTURE_CACHE_LIMIT, CODE_REVIEW_CACHE_LIMIT, IMPACT_CACHE_LIMIT } = require(path.join(extensionRoot, 'out', 'ui', 'RepositoryIntelligenceController.js'));
    const { MISSION_HISTORY_LIMIT } = require(path.join(extensionRoot, 'out', 'services', 'MissionHistoryRepository.js'));
    const { EXECUTION_EVENT_RETENTION_LIMIT } = require(path.join(extensionRoot, 'out', 'ui', 'MissionActionBridge.js'));
    let activeFixture = fixture(10, 'small');
    let clock = 0;
    const intelligence = new RepositoryIntelligenceService({ getPlanningContext: async () => activeFixture }, { now: () => ++clock });
    const snapshotSmallMs = await measureAsync(() => intelligence.analyze());
    activeFixture = fixture(40, 'medium');
    const snapshotMediumMs = await measureAsync(() => intelligence.analyze());
    activeFixture = fixture(200, 'oversized');
    const snapshotOversizedMs = await measureAsync(() => intelligence.analyze());
    activeFixture = fixture(40, 'cyclic');
    const cyclicSnapshot = await intelligence.analyze();
    const architectureMs = measureSync(() => intelligence.architecture(cyclicSnapshot));
    const graph = intelligence.architecture(cyclicSnapshot);
    const impactMs = measureSync(() => intelligence.impact(graph, graph.nodes[0].id));
    assert.ok(snapshotSmallMs <= budgets.snapshotSmallMs, `small snapshot ${snapshotSmallMs.toFixed(2)}ms exceeds budget`);
    assert.ok(snapshotMediumMs <= budgets.snapshotMediumMs, `medium snapshot ${snapshotMediumMs.toFixed(2)}ms exceeds budget`);
    assert.ok(snapshotOversizedMs <= budgets.snapshotOversizedMs, `oversized snapshot ${snapshotOversizedMs.toFixed(2)}ms exceeds budget`);
    assert.ok(architectureMs <= budgets.architectureMs, `architecture ${architectureMs.toFixed(2)}ms exceeds budget`);
    assert.ok(impactMs <= budgets.impactMs, `impact ${impactMs.toFixed(2)}ms exceeds budget`);
    assert.ok(graph.nodes.length <= ARCHITECTURE_NODE_LIMIT && graph.relationships.length <= ARCHITECTURE_RELATIONSHIP_LIMIT);
    assert.ok((intelligence.impact(graph, graph.nodes[0].id)?.impacts.length ?? 0) < IMPACT_NODE_LIMIT);
    assert.equal(MISSION_HISTORY_LIMIT, 50);
    assert.equal(EXECUTION_EVENT_RETENTION_LIMIT, 100);
    assert.equal(CODE_REVIEW_FINDING_LIMIT, 100);

    if (global.gc) global.gc();
    const heapBefore = process.memoryUsage().heapUsed;
    let revision = 0;
    let latestGraph;
    const controller = new RepositoryIntelligenceController({ get currentRevision() { return revision; }, publishRepositoryIntelligence(_snapshot, architecture) { latestGraph = architecture; revision++; }, publishCodeReview() { revision++; }, publishImpactAnalysis() { revision++; } }, intelligence);
    for (let index = 0; index < budgets.repeatedRefreshes; index++) {
      activeFixture = fixture(40, index % 4 === 0 ? 'cyclic' : 'medium', 'refresh-workspace');
      await controller.refresh();
      controller.review(revision, [`module-${index % 20}/feature-${index % 40}.ts`]);
      if (latestGraph?.nodes.length) controller.analyzeImpact(revision, latestGraph.nodes[index % latestGraph.nodes.length].id);
    }
    assert.deepEqual([controller.architectures.size, controller.reviews.size, controller.impacts.size], [ARCHITECTURE_CACHE_LIMIT, CODE_REVIEW_CACHE_LIMIT, IMPACT_CACHE_LIMIT]);
    for (let index = 0; index < 20; index++) {
      activeFixture = fixture(40, 'medium', `workspace-${index % 3}`);
      await controller.workspaceChanged();
      assert.deepEqual([controller.architectures.size, controller.reviews.size, controller.impacts.size], [1, 0, 0]);
    }

    const listenerBaseline = metrics.activeListeners;
    for (let index = 0; index < budgets.webviewRecreations; index++) {
      const webview = createWebviewView(extensionRoot, metrics);
      metrics.webviewProvider.resolveWebviewView(webview.view, {}, {});
      webview.dispose();
    }
    assert.equal(metrics.activeListeners, listenerBaseline, 'webview recreation leaked message listeners');

    const { EngineeringExecutionLeaseFactory } = require(path.join(extensionRoot, 'out', 'ui', 'EngineeringExecutionLeaseFactory.js'));
    let activeLeases = 0;
    const engineeringMission = { id: 'lease', objective: 'Measure leases', state: 'planned', startedAt: '2026-01-01T00:00:00.000Z', context: { workspace: { root: 'C:/workspace', name: 'workspace', gitRoot: null, topLevelFolders: [], packageManager: 'npm', frameworks: [] }, activeFile: null }, plan: { summary: 'Plan', risk: 'low', files: [], steps: [], warnings: [] }, proposals: [], errors: [], warnings: [] };
    const leaseFactory = new EngineeringExecutionLeaseFactory({ missionSource: { getCurrentMission: () => engineeringMission }, repositoryContext: { getModelContext: async () => ({}) }, client: {}, verification: { verify: async () => ({}) }, clock: { now: () => 0 }, createSafeEdit: () => { activeLeases++; let active = true; return { generateProposals: async () => [], apply: async () => ({ applied: [], skipped: [] }), dispose() { if (active) { active = false; activeLeases--; } } }; } });
    const planned = { id: 'lease' };
    for (let index = 0; index < 200; index++) leaseFactory.create(planned).dispose();
    assert.equal(activeLeases, 0, 'execution leases were not disposed');
    if (global.gc) global.gc();
    const retainedHeapBytes = Math.max(0, process.memoryUsage().heapUsed - heapBefore);
    assert.ok(retainedHeapBytes <= budgets.retainedHeapBytes, `retained heap ${retainedHeapBytes} exceeds ${budgets.retainedHeapBytes}`);
    return { activationMs, timelineBundleBytes, timelineCompileMs, vsixBytes, snapshotSmallMs, snapshotMediumMs, snapshotOversizedMs, architectureMs, impactMs, retainedHeapBytes, cacheBounds: { architecture: ARCHITECTURE_CACHE_LIMIT, review: CODE_REVIEW_CACHE_LIMIT, impact: IMPACT_CACHE_LIMIT }, listeners: listenerBaseline, activeLeases };
  });
  assert.deepEqual(activation.afterDispose, { activeDisposables: 0, activeListeners: 0 });
  process.stdout.write(`${JSON.stringify({ ...activation.result, disposed: activation.afterDispose }, null, 2)}\n`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
