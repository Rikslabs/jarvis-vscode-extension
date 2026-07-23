const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { JarvisSettingsService, JARVIS_SETTINGS_DEFAULTS } = require('../out/services/JarvisSettingsService');
const { MissionTimeline } = require('../out/ui/mission/MissionTimeline');
const { RepositoryIntelligence } = require('../out/ui/mission/RepositoryIntelligence');
const { MissionActionBridge } = require('../out/ui/MissionActionBridge');
const { MissionReviewService } = require('../out/review/MissionReviewService');
const { MissionExecutionEngine } = require('../out/execution/MissionExecutionEngine');
const { isHostToWebviewMessage, isWebviewToHostMessage } = require('../out/ui/webviewMessageContract');

const projectRoot = path.resolve(__dirname, '..');
const configuration = (values) => ({ get(key, fallback) { return key in values ? values[key] : fallback; } });

test('typed settings use versioned defaults and reject invalid or limit-expanding values', () => {
  const service = new JarvisSettingsService();
  assert.deepEqual(service.read(configuration({})), JARVIS_SETTINGS_DEFAULTS);
  assert.deepEqual(service.read(configuration({
    reducedMotion: 'yes', compactInterface: 1, defaultRepositorySearchCategory: 'secrets', automaticRepositoryRefresh: null,
    maximumVisibleActivityEntries: 101, maximumVisibleSearchResults: 51,
  })), JARVIS_SETTINGS_DEFAULTS);
  assert.deepEqual(service.read(configuration({
    reducedMotion: true, compactInterface: true, defaultRepositorySearchCategory: 'memory', automaticRepositoryRefresh: true,
    maximumVisibleActivityEntries: 25, maximumVisibleSearchResults: 10,
  })), {
    modelVersion: 1, reducedMotion: true, compactInterface: true, defaultRepositorySearchCategory: 'memory', automaticRepositoryRefresh: true,
    maximumVisibleActivityEntries: 25, maximumVisibleSearchResults: 10,
  });
});

test('host settings projection bounds visible activity and search without weakening runtime retention', () => {
  const published = [];
  const bridge = new MissionActionBridge(
    { showMissionTimeline(model) { published.push(model); return published.length; } },
    new MissionReviewService(), new MissionExecutionEngine(), { create() { throw new Error('not used'); } }
  );
  const intelligence = { workspaceId: '111111111111111111111111', state: 'ready', generatedAt: '2026-01-01T00:00:00.000Z', languages: [], frameworks: [], projectLayers: [], confirmedFiles: [], likelyModules: [], entryPoints: [], tests: [], contextQuality: 'complete', diagnostics: [], insights: [] };
  const architecture = { snapshotKey: 'aaaaaaaaaaaaaaaaaaaaaaaa', state: 'empty', nodes: [], relationships: [], cycles: [], disconnectedNodeIds: [], truncated: false };
  const results = Array.from({ length: 50 }, (_, index) => ({ id: index.toString(16).padStart(24, '0'), category: 'module', title: `Module ${index}`, context: 'Context', source: 'architecture', evidence: 'inferred', navigation: 'select_architecture' }));
  const events = Array.from({ length: 100 }, (_, index) => ({ id: `event-${index}`, sequence: index + 1, stepId: 'step', timestamp: new Date(index * 1000).toISOString(), phase: 'analyzing', status: 'active', details: 'Activity.' }));
  bridge.publishAuthoritative({ mission: null, repositoryIntelligence: intelligence, architecture, repositorySearch: { modelVersion: 1, repositoryId: intelligence.workspaceId, repositoryFingerprint: architecture.snapshotKey, query: '', results }, executionEvents: events });
  bridge.publishSettings({ ...JARVIS_SETTINGS_DEFAULTS, maximumVisibleActivityEntries: 5, maximumVisibleSearchResults: 5 });
  assert.equal(published.at(-1).executionEvents.length, 5);
  assert.equal(published.at(-1).repositorySearch.results.length, 5);
  bridge.focus('repository_search');
  assert.deepEqual(published.at(-1).focusRequest, { target: 'repository_search', requestId: 1 });
});

test('settings and focus message schemas reject malformed, forged, unknown, and oversized projections', () => {
  const valid = { mission: null, settings: JARVIS_SETTINGS_DEFAULTS, focusRequest: { target: 'mission_workspace', requestId: 1 } };
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model: valid }), true);
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model: { ...valid, settings: { ...JARVIS_SETTINGS_DEFAULTS, modelVersion: 2 } } }), false);
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model: { ...valid, settings: { ...JARVIS_SETTINGS_DEFAULTS, maximumVisibleSearchResults: 500 } } }), false);
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model: { ...valid, focusRequest: { target: 'terminal', requestId: 1 } } }), false);
  assert.equal(isWebviewToHostMessage({ type: 'settingsUpdate', reducedMotion: false }), false);
  assert.equal(isWebviewToHostMessage({ type: 'runCommand', command: 'workbench.action.terminal.new' }), false);
});

test('workspace renders keyboard tabs, semantic states, live regions, and disabled controls', () => {
  const html = renderToStaticMarkup(React.createElement(MissionTimeline, { mission: null, settings: JARVIS_SETTINGS_DEFAULTS }));
  assert.match(html, /role="tablist"/);
  assert.match(html, /role="tab"/);
  assert.match(html, /aria-controls="missionWorkspace"/);
  assert.match(html, /disabled=""[^>]*>Search/);
  assert.match(html, /tabindex="-1"[^>]*aria-label="Mission workspace"/);
  const partial = renderToStaticMarkup(React.createElement(RepositoryIntelligence, { snapshot: { workspaceId: 'workspace', state: 'partial', generatedAt: '2026-01-01T00:00:00.000Z', languages: [], frameworks: [], projectLayers: [], confirmedFiles: [], likelyModules: [], entryPoints: [], tests: [], contextQuality: 'partial', diagnostics: [], insights: [] } }));
  assert.match(partial, /role="status">Repository intelligence is available with partial context/);
});

test('manifest and production composition register fixed commands, bounded configuration, and one disposable live listener', () => {
  const manifest = require('../package.json');
  const commandIds = new Set(manifest.contributes.commands.map((item) => item.command));
  for (const id of ['jarvis.open', 'jarvis.focusMissionWorkspace', 'jarvis.focusRepositorySearch', 'jarvis.refreshRepositoryIntelligence', 'jarvis.openMissionHistory', 'jarvis.openEngineeringMemory']) assert.equal(commandIds.has(id), true);
  const properties = manifest.contributes.configuration.properties;
  assert.equal(properties['jarvis.maximumVisibleActivityEntries'].maximum, 100);
  assert.equal(properties['jarvis.maximumVisibleSearchResults'].maximum, 50);
  assert.equal(manifest.version, '0.6.0');
  const extension = fs.readFileSync(path.join(projectRoot, 'src', 'extension.ts'), 'utf8');
  assert.match(extension, /onDidChangeConfiguration/);
  assert.match(extension, /context\.subscriptions\.push\(vscode\.workspace\.onDidChangeConfiguration/);
  assert.doesNotMatch(extension, /settingsUpdate|runCommand/);
  const styles = fs.readFileSync(path.join(projectRoot, 'src', 'ui', 'mission', 'MissionTimeline.css'), 'utf8');
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /prefers-reduced-motion:reduce/);
  assert.match(styles, /jarvis-compact/);
});
