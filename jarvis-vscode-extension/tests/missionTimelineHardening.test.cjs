const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

const vscode = {
  Uri: {
    joinPath(base, ...parts) { return { path: [base.path ?? 'extension', ...parts].join('/') }; },
  },
};
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { JarvisChatProvider } = require('../out/JarvisChatProvider');
Module._load = originalLoad;

const {
  isFreshTimelineMessage,
  isHostToWebviewMessage,
  isWebviewToHostMessage,
} = require('../out/ui/webviewMessageContract');
const { MissionTimelinePublisher } = require('../out/ui/MissionTimelinePublisher');
const { toMissionTimelineViewModel } = require('../out/ui/EngineeringMissionTimelineAdapter');
const { timelineScrollBehavior } = require('../out/ui/mission/MissionTimeline');

function engineeringMission(state = 'planned') {
  return {
    id: 'mission-1', title: 'Harden timeline', objective: 'Secure the timeline', state,
    startedAt: '2026-07-22T00:00:00.000Z',
    plan: { summary: 'Plan', risk: 'high', files: [{ path: 'src/a.ts', action: 'modify', reason: 'Test' }], steps: ['Edit'], warnings: [] },
    proposals: [], errors: state === 'error' ? ['Planning failed'] : [], warnings: [],
  };
}

test('strict message schemas reject unknown, malformed, and forged messages', () => {
  assert.equal(isWebviewToHostMessage({ type: 'sendMessage', text: 'hello' }), true);
  assert.equal(isWebviewToHostMessage({ type: 'sendMessage', text: 'hello', admin: true }), false);
  assert.equal(isWebviewToHostMessage({ type: 'missionTimeline', model: {} }), false);
  assert.equal(isWebviewToHostMessage({ type: 'missionTimelineAction', action: 'approve', revision: 2 }), true);
  assert.equal(isWebviewToHostMessage({ type: 'missionTimelineAction', action: 'retry', revision: 2 }), true);
  assert.equal(isWebviewToHostMessage({ type: 'missionTimelineAction', action: 'refresh_repository', revision: 2 }), true);
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 2, model: { mission: null, availableActions: ['refresh_repository'] } }), true);
  assert.equal(isWebviewToHostMessage({ type: 'codeReviewRequest', revision: 2, selectedFiles: ['src/a.ts'] }), true);
  assert.equal(isWebviewToHostMessage({ type: 'codeReviewRequest', revision: 2, selectedFiles: ['src/a.ts'], prompt: 'forged' }), false);
  assert.equal(isWebviewToHostMessage({ type: 'codeReviewExport', revision: 2 }), true);
  assert.equal(isWebviewToHostMessage({ type: 'architectureImpactRequest', revision: 2, nodeId: '0123456789abcdef' }), true);
  assert.equal(isWebviewToHostMessage({ type: 'architectureImpactRequest', revision: 2, nodeId: '../forged' }), false);
  assert.equal(isWebviewToHostMessage({ type: 'missionTimelineAction', action: 'approve', revision: 2, mission: {} }), false);
  assert.equal(isWebviewToHostMessage({ type: 'unknown' }), false);
  assert.equal(isHostToWebviewMessage({ type: 'updateStatus', status: 'root' }), false);
});

test('repository intelligence schema rejects malformed, forged, and unsafe snapshots', () => {
  const snapshot = {
    workspaceId: 'workspace', state: 'ready', generatedAt: '2026-07-22T00:00:00.000Z',
    languages: ['TypeScript'], frameworks: [], projectLayers: ['frontend'], confirmedFiles: ['src/index.ts'],
    likelyModules: ['src'], entryPoints: ['src/index.ts'], tests: [], contextQuality: 'complete', diagnostics: [],
    insights: [{ path: 'src/index.ts', kind: 'entry', explanation: 'Repository entry point.' }],
  };
  const message = { type: 'missionTimeline', revision: 8, model: { mission: null, repositoryIntelligence: snapshot } };
  assert.equal(isHostToWebviewMessage(message), true);
  assert.equal(isHostToWebviewMessage({ ...message, model: { ...message.model, repositoryIntelligence: { ...snapshot, state: 'forged' } } }), false);
  assert.equal(isHostToWebviewMessage({ ...message, model: { ...message.model, repositoryIntelligence: { ...snapshot, rawException: 'secret' } } }), false);
});

test('code review schema accepts bounded findings and rejects forged review output', () => {
  const finding = { id: '0123456789abcdef', severity: 'medium', category: 'duplication', location: 'src/a.ts', explanation: 'Possible duplicate responsibility.', recommendedAction: 'Compare the modules.' };
  const review = { snapshotKey: '0123456789abcdef01234567', scope: 'repository', selectedFiles: [], findings: [finding] };
  const message = { type: 'missionTimeline', revision: 9, model: { mission: null, codeReview: review } };
  assert.equal(isHostToWebviewMessage(message), true);
  assert.equal(isHostToWebviewMessage({ ...message, model: { ...message.model, codeReview: { ...review, prompt: 'forged' } } }), false);
  assert.equal(isHostToWebviewMessage({ ...message, model: { ...message.model, codeReview: { ...review, findings: [{ ...finding, severity: 'critical' }] } } }), false);
});

test('architecture schema rejects forged references and oversized graphs', () => {
  const node = { id: '0123456789abcdef', kind: 'module', label: 'src', confirmed: false };
  const graph = { snapshotKey: '0123456789abcdef01234567', state: 'ready', nodes: [node], relationships: [], cycles: [], disconnectedNodeIds: [node.id], truncated: false };
  const message = { type: 'missionTimeline', revision: 10, model: { mission: null, architecture: graph } };
  assert.equal(isHostToWebviewMessage(message), true);
  const forgedEdge = { id: 'fedcba9876543210', source: node.id, target: 'aaaaaaaaaaaaaaaa', kind: 'depends_on', evidence: 'inferred', explanation: 'Forged.' };
  assert.equal(isHostToWebviewMessage({ ...message, model: { ...message.model, architecture: { ...graph, relationships: [forgedEdge] } } }), false);
  assert.equal(isHostToWebviewMessage({ ...message, model: { ...message.model, architecture: { ...graph, nodes: Array.from({ length: 121 }, () => node) } } }), false);
});

test('impact schema accepts graph-owned bounded results and rejects forged evidence', () => {
  const selected = { id: '0123456789abcdef', kind: 'file', label: 'a.ts', location: 'src/a.ts', confirmed: true };
  const impacted = { id: 'fedcba9876543210', kind: 'module', label: 'src', confirmed: false };
  const edge = { id: 'aaaaaaaaaaaaaaaa', source: impacted.id, target: selected.id, kind: 'contains', evidence: 'confirmed', explanation: 'Structural containment.' };
  const architecture = { snapshotKey: '0123456789abcdef01234567', state: 'ready', nodes: [selected, impacted], relationships: [edge], cycles: [], disconnectedNodeIds: [], truncated: false };
  const impact = { snapshotKey: architecture.snapshotKey, selectedNodeId: selected.id, impacts: [{ nodeId: impacted.id, label: 'src', kind: 'module', depth: 1, confidence: 'medium', evidenceType: 'inferred', explanation: 'Included through contains relationship.', evidence: [{ sourceId: edge.id, sourceType: 'relationship', evidence: 'confirmed', explanation: edge.explanation }, { sourceId: impacted.id, sourceType: 'node', evidence: 'inferred', explanation: 'Module inferred.' }] }], affectedModuleIds: [impacted.id], affectedEntryPointIds: [], affectedTestIds: [], dependencyDepth: 1, truncated: false };
  const message = { type: 'missionTimeline', revision: 11, model: { mission: null, architecture, impactAnalysis: impact } };
  assert.equal(isHostToWebviewMessage(message), true);
  assert.equal(isHostToWebviewMessage({ ...message, model: { ...message.model, impactAnalysis: { ...impact, selectedNodeId: 'bbbbbbbbbbbbbbbb' } } }), false);
  assert.equal(isHostToWebviewMessage({ ...message, model: { ...message.model, impactAnalysis: { ...impact, impacts: [{ ...impact.impacts[0], depth: 9 }] } } }), false);
});

test('timeline schema accepts authoritative state and rejects stale revisions', () => {
  const message = { type: 'missionTimeline', revision: 4, model: toMissionTimelineViewModel(engineeringMission()) };
  assert.equal(isHostToWebviewMessage(message), true);
  assert.equal(isFreshTimelineMessage(message, 3), true);
  assert.equal(isFreshTimelineMessage(message, 4), false);
  assert.equal(isFreshTimelineMessage({ ...message, revision: 3 }, 4), false);
});

test('timeline schema accepts bounded history and rejects forged history records', () => {
  const base = { type: 'missionTimeline', revision: 1, model: { mission: null } };
  const record = {
    missionId: 'mission-1', title: 'History', outcome: 'completed',
    startedAt: '2026-07-22T00:00:00.000Z', completedAt: '2026-07-22T00:00:01.000Z',
    durationMs: 1000, stepSummary: 'Completed', diagnostics: ['Passed'],
  };
  assert.equal(isHostToWebviewMessage({ ...base, model: { ...base.model, missionHistory: [record] } }), true);
  assert.equal(isHostToWebviewMessage({ ...base, model: { ...base.model, missionHistory: [{ ...record, prompt: 'forged' }] } }), false);
  assert.equal(isHostToWebviewMessage({ ...base, model: { ...base.model, missionHistory: [{ ...record, diagnostics: ['x'.repeat(501)] }] } }), false);
});

test('production publisher reads the host mission and calls showMissionTimeline', () => {
  const mission = engineeringMission('verifying');
  const published = [];
  const publisher = new MissionTimelinePublisher(
    { showMissionTimeline: (model) => published.push(model) },
    { getCurrentMission: () => mission }
  );
  publisher.publish();
  assert.equal(published.length, 1);
  assert.equal(published[0].mission.id, mission.id);
  assert.equal(published[0].mission.status, 'running');
  assert.equal(published[0].approved, true);
});

test('provider retains pre-resolution timeline state and narrows CSP and resources', async () => {
  const client = { checkHealth: async () => true };
  const provider = new JarvisChatProvider({ path: 'extension' }, client, {}, {});
  const refreshRevisions = [];
  const reviewRequests = [];
  const reviewExports = [];
  const impactRequests = [];
  provider.setRepositoryRefreshHandler((revision) => refreshRevisions.push(revision));
  provider.setCodeReviewHandlers((revision, files) => reviewRequests.push([revision, files]), (revision) => reviewExports.push(revision));
  provider.setImpactAnalysisHandler((revision, nodeId) => impactRequests.push([revision, nodeId]));
  provider.showMissionTimeline({ mission: null, executionEvents: [{
    id: 'mission:step:1', sequence: 1, stepId: 'step',
    timestamp: '2026-01-01T00:00:00.000Z', phase: 'analyzing', status: 'active',
    details: 'Analyzing repository context.',
  }] });
  const posted = [];
  let receive;
  let disposeView;
  const webview = {
    options: undefined,
    cspSource: 'vscode-webview://test',
    asWebviewUri: (uri) => `webview:${uri.path}`,
    postMessage: (message) => { posted.push(message); return Promise.resolve(true); },
    onDidReceiveMessage: (callback) => { receive = callback; return { dispose() {} }; },
  };
  provider.resolveWebviewView({ webview, onDidDispose: (callback) => { disposeView = callback; return { dispose() {} }; } }, {}, {});
  assert.equal(posted.filter((message) => message.type === 'missionTimeline').length, 1);
  assert.equal(posted.find((message) => message.type === 'missionTimeline').model.executionEvents.length, 1);
  assert.deepEqual(webview.options.localResourceRoots, [{ path: 'extension/media' }]);
  assert.doesNotMatch(webview.html, /unsafe-inline/);
  assert.match(webview.html, /style-src vscode-webview:\/\/test 'nonce-/);
  assert.match(webview.html, /<style nonce=/);

  await Promise.resolve();
  await Promise.resolve();
  const callsBefore = posted.length;
  await receive({ type: 'missionTimeline', model: {} });
  await receive({ type: 'checkHealth', forged: true });
  assert.equal(posted.length, callsBefore);
  await receive({ type: 'missionTimelineAction', action: 'refresh_repository', revision: 0 });
  await receive({ type: 'missionTimelineAction', action: 'refresh_repository', revision: 1, forged: true });
  await receive({ type: 'missionTimelineAction', action: 'refresh_repository', revision: 1 });
  assert.deepEqual(refreshRevisions, [1]);
  await receive({ type: 'codeReviewRequest', revision: 0, selectedFiles: [] });
  await receive({ type: 'codeReviewRequest', revision: 1, selectedFiles: ['src/a.ts'] });
  await receive({ type: 'codeReviewExport', revision: 1 });
  assert.deepEqual(reviewRequests, [[1, ['src/a.ts']]]);
  assert.deepEqual(reviewExports, [1]);
  await receive({ type: 'architectureImpactRequest', revision: 0, nodeId: '0123456789abcdef' });
  await receive({ type: 'architectureImpactRequest', revision: 1, nodeId: '0123456789abcdef' });
  assert.deepEqual(impactRequests, [[1, '0123456789abcdef']]);
  const beforeDispose = posted.length;
  disposeView();
  await receive({ type: 'checkHealth' });
  assert.equal(posted.length, beforeDispose);
});

test('reduced-motion selection disables smooth scrolling deterministically', () => {
  assert.equal(timelineScrollBehavior(true), 'auto');
  assert.equal(timelineScrollBehavior(false), 'smooth');
});
