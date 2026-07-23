const assert = require('node:assert/strict');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const {
  ActivityConsole,
  activityScrollBehavior,
  isActivityConsoleAtBottom,
} = require('../out/ui/mission/ActivityConsole');
const {
  EXECUTION_EVENT_RETENTION_LIMIT,
  retainExecutionEvents,
} = require('../out/ui/MissionActionBridge');

function entry(sequence, phase, status = 'active') {
  return {
    id: `mission:step:${sequence}`,
    sequence,
    stepId: 'step',
    timestamp: `2026-01-01T00:00:0${sequence - 1}.000Z`,
    phase,
    status,
    details: `${phase} safely.`,
  };
}

test('renders chronological activity with timestamp, icon, phase, status, and message', () => {
  const entries = [
    entry(1, 'analyzing'),
    entry(2, 'proposing'),
    entry(3, 'completed', 'completed'),
  ];
  const html = renderToStaticMarkup(React.createElement(ActivityConsole, { entries }));
  assert.ok(html.indexOf('analyzing safely.') < html.indexOf('proposing safely.'));
  assert.ok(html.indexOf('proposing safely.') < html.indexOf('completed safely.'));
  assert.match(html, /00:00:00/);
  assert.match(html, /◎/);
  assert.match(html, /◇/);
  assert.match(html, /✓/);
  assert.match(html, /active/);
  assert.match(html, /completed/);

  const failed = renderToStaticMarkup(React.createElement(ActivityConsole, {
    entries: [entry(1, 'analyzing'), entry(2, 'failed', 'failed')],
  }));
  assert.match(failed, /activity-entry--failed/);
  assert.match(failed, />!<\/span>/);
  assert.match(failed, /failed safely\./);
});

test('retains only the latest 100 activity entries as a rolling window', () => {
  let retained = [];
  for (let sequence = 1; sequence <= 125; sequence++) {
    retained = retainExecutionEvents(retained, {
      ...entry(sequence, 'analyzing'),
      timestamp: new Date(sequence * 1_000).toISOString(),
    });
  }
  assert.equal(EXECUTION_EVENT_RETENTION_LIMIT, 100);
  assert.equal(retained.length, 100);
  assert.equal(retained[0].sequence, 26);
  assert.equal(retained.at(-1).sequence, 125);
});

test('auto-scroll follows only at the bottom and uses reduced-motion behavior', () => {
  assert.equal(isActivityConsoleAtBottom(500, 300, 200), true);
  assert.equal(isActivityConsoleAtBottom(500, 292, 200), true);
  assert.equal(isActivityConsoleAtBottom(500, 250, 200), false);
  assert.equal(activityScrollBehavior(false), 'smooth');
  assert.equal(activityScrollBehavior(true), 'auto');
});
