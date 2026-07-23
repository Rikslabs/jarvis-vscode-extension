const assert = require('node:assert/strict');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { RepositoryIntelligenceService } = require('../out/services/RepositoryIntelligenceService');
const { RepositoryIntelligenceController } = require('../out/ui/RepositoryIntelligenceController');
const { SmartCodeReview, filterCodeReview } = require('../out/ui/mission/SmartCodeReview');

function planningContext() {
  const files = Array.from({ length: 10 }, (_, index) => ({ path: `src/feature-${index}/index.ts`, module: 'src', layer: 'backend' }));
  files.push({ path: 'src/legacy/unused.ts', module: 'src' });
  files.push({ path: 'src/auth/security.ts', module: 'src' });
  return { sanitized: true, workspaceIdentity: { id: 'review-workspace', name: 'Review', root: 'C:/review' }, languages: ['TypeScript'], relevantFiles: files };
}

async function setup() {
  let now = 1000;
  const service = new RepositoryIntelligenceService({ getPlanningContext: async () => planningContext() }, { now: () => now++ });
  return { service, snapshot: await service.analyze() };
}

test('reports deterministic grouped metadata findings with complete finding fields', async () => {
  const { service, snapshot } = await setup();
  const first = service.review(snapshot);
  const second = service.review({ ...snapshot, generatedAt: '2099-01-01T00:00:00.000Z' });
  assert.deepEqual(first, second);
  assert.deepEqual(new Set(first.findings.map((finding) => finding.category)), new Set(['duplication', 'large_module', 'dead_code', 'dependency_hotspot', 'security', 'maintainability']));
  for (const finding of first.findings) assert.deepEqual(Object.keys(finding).sort(), ['category', 'explanation', 'id', 'location', 'recommendedAction', 'severity']);
});

test('reviews only authoritative selected files and ignores forged selections', async () => {
  const { service, snapshot } = await setup();
  const review = service.review(snapshot, ['src/auth/security.ts', '../secret.env']);
  assert.equal(review.scope, 'selected_files');
  assert.deepEqual(review.selectedFiles, ['src/auth/security.ts']);
  assert.equal(review.findings.some((finding) => finding.location.includes('secret')), false);
});

test('caches reviews per snapshot, invalidates them, and exports deterministic Markdown', async () => {
  const { service } = await setup();
  let revision = 0;
  const reviews = [];
  const exports = [];
  let calls = 0;
  const originalReview = service.review.bind(service);
  service.review = (...args) => { calls++; return originalReview(...args); };
  const controller = new RepositoryIntelligenceController({
    get currentRevision() { return revision; },
    publishRepositoryIntelligence() { revision++; },
    publishCodeReview(review) { reviews.push(review); revision++; },
    publishImpactAnalysis() { revision++; },
  }, service, { export: async (markdown) => exports.push(markdown) });
  await controller.refresh();
  controller.review(revision, []);
  controller.review(revision, []);
  assert.equal(calls, 1);
  await controller.exportReview(revision);
  assert.match(exports[0], /^# JARVIS Smart Code Review/m);
  assert.doesNotMatch(exports[0], /prompt|stack trace|file contents/i);
  controller.invalidate();
  assert.equal(reviews.at(-1), undefined);
});

test('renders severity/category filtering, grouped findings, selection, and export controls', async () => {
  const { service, snapshot } = await setup();
  const review = service.review(snapshot);
  const html = renderToStaticMarkup(React.createElement(SmartCodeReview, { snapshot, review }));
  assert.match(html, /SMART CODE REVIEW/);
  assert.match(html, /Export Markdown/);
  assert.match(html, /Review selected files/);
  assert.match(html, /duplication/);
  assert.equal(filterCodeReview(review, 'high').every((finding) => finding.severity === 'high'), true);
  assert.equal(filterCodeReview(review, 'security').every((finding) => finding.category === 'security'), true);
});
