const assert = require('node:assert/strict');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { filterMissionHistory, MissionHistory } = require('../out/ui/mission/MissionHistory');
const { MissionTimeline } = require('../out/ui/mission/MissionTimeline');

const records = [
  { missionId: 'done', title: 'Completed mission', outcome: 'completed', startedAt: '2026-07-22T00:00:00.000Z', completedAt: '2026-07-22T00:00:01.000Z', durationMs: 1000, stepSummary: 'Done', diagnostics: ['Passed'] },
  { missionId: 'failed', title: 'Failed mission', outcome: 'failed', startedAt: '2026-07-22T00:00:00.000Z', completedAt: '2026-07-22T00:00:02.000Z', durationMs: 2000, stepSummary: 'Stopped safely', diagnostics: ['Verification failed'] },
];

test('renders chronological read-only history when there is no active mission', () => {
  const html = renderToStaticMarkup(React.createElement(MissionTimeline, { mission: null, missionHistory: records }));
  assert.match(html, /MISSION HISTORY/);
  assert.match(html, /Completed mission/);
  assert.match(html, /Failed mission/);
  assert.doesNotMatch(html, /delete|rerun/i);
});

test('filters history by terminal outcome without mutating records', () => {
  assert.deepEqual(filterMissionHistory(records, 'completed').map((item) => item.missionId), ['done']);
  assert.deepEqual(filterMissionHistory(records, 'failed').map((item) => item.missionId), ['failed']);
  assert.equal(filterMissionHistory(records, 'all'), records);
});

test('renders outcome filters and inspectable history controls', () => {
  const html = renderToStaticMarkup(React.createElement(MissionHistory, { records }));
  assert.match(html, />all<.*>completed<.*>failed</);
  assert.match(html, /aria-pressed="false"/);
});
