const assert = require('node:assert/strict');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { MissionTimeline } = require('../out/ui/mission/MissionTimeline');
const { MissionStatus, MissionStepStatus, createMissionStep } = require(
  '../out/planner/domain/Mission'
);

function mission(status = MissionStatus.Ready, stepStatuses = [
  MissionStepStatus.Completed,
  MissionStepStatus.Pending,
  MissionStepStatus.Pending,
]) {
  const steps = stepStatuses.map((stepStatus, index) => ({
    ...createMissionStep({
      id: `step-${index + 1}`,
      title: `Mission step ${index + 1}`,
      description: `Description ${index + 1}`,
      order: index + 1,
      dependsOn: index ? [`step-${index}`] : [],
    }),
    status: stepStatus,
    startedAt: stepStatus === MissionStepStatus.Pending ? null : '2026-07-22T00:00:00.000Z',
    completedAt: stepStatus === MissionStepStatus.Completed ? '2026-07-22T00:00:00.250Z' : null,
    failureReason: stepStatus === MissionStepStatus.Failed ? 'Compilation failed.' : null,
  }));
  return {
    id: 'mission-ui',
    title: 'Build mission timeline',
    objective: 'Display mission progress',
    createdAt: '2026-07-22T00:00:00.000Z',
    updatedAt: '2026-07-22T00:00:00.250Z',
    status,
    steps,
    currentStepId: status === MissionStatus.Completed ? null : 'step-2',
    metadata: {},
    analysis: {
      missionType: 'feature',
      complexity: 'medium',
      risk: 'high',
      estimatedStepCount: steps.length,
      planningConfidence: 90,
      executionReady: true,
      notReadyReason: null,
    },
  };
}

const review = {
  missionId: 'mission-ui',
  blockers: [],
  warnings: [],
  missingContext: [],
  estimatedAffectedFileCount: 2,
  executionReady: true,
  approvalRequired: false,
  status: 'ready',
};

function render(props) {
  return renderToStaticMarkup(React.createElement(MissionTimeline, props));
}

test('renders planning, review, approved, executing, and completed states', () => {
  const states = [
    [{ mission: mission(MissionStatus.Planning) }, 'Planning'],
    [{ mission: mission(), review }, 'Review'],
    [{ mission: mission(), review, approved: true }, 'Approved'],
    [{ mission: mission(MissionStatus.Running), review, approved: true }, 'Executing'],
    [{ mission: mission(MissionStatus.Completed), review, approved: true }, 'Completed'],
  ];
  states.forEach(([props, label]) => {
    const html = render(props);
    assert.match(html, new RegExp(`mission-state[^>]*>${label}<`));
    assert.match(html, /Build mission timeline/);
    assert.match(html, /high/);
    assert.match(html, /medium/);
  });
});

test('updates progress and renders completed-step diagnostics and duration', () => {
  const html = render({
    mission: mission(MissionStatus.Running),
    review,
    approved: true,
    stepResults: {
      'step-1': {
        status: MissionStepStatus.Completed,
        startedAt: '2026-07-22T00:00:00.000Z',
        completedAt: '2026-07-22T00:00:00.250Z',
        durationMs: 250,
        summary: 'Analysis completed.',
        diagnostics: ['No blockers found.'],
        outputs: {},
        error: null,
      },
    },
  });
  assert.match(html, /Step 2 \/ 3/);
  assert.match(html, /Analysis completed\./);
  assert.match(html, /No blockers found\./);
  assert.match(html, /250 ms/);
  assert.match(html, /aria-current="step"/);
});

test('renders a failed mission step and retry placeholder', () => {
  const failedMission = mission(MissionStatus.Running, [
    MissionStepStatus.Completed,
    MissionStepStatus.Failed,
    MissionStepStatus.Pending,
  ]);
  const html = render({ mission: failedMission, review, approved: true });
  assert.match(html, /mission-state--failed[^>]*>Failed</);
  assert.match(html, /Compilation failed\./);
  assert.match(html, />Retry</);
  assert.match(html, /Retry will be available in a later stage/);
  assert.match(html, /lifecycle-node is-reached is-current[^>]*>[\s\S]*?<small>Failed<\/small>/);
});

test('uses the failed or first incomplete step when currentStepId is null', () => {
  const failedMission = mission(MissionStatus.Running, [
    MissionStepStatus.Failed,
    MissionStepStatus.Pending,
  ]);
  failedMission.currentStepId = null;
  const html = render({ mission: failedMission, review, approved: true });
  assert.match(html, /Step 1 \/ 2/);
  assert.doesNotMatch(html, /Step 0 \/ 2/);
});

test('enables only host-authorized actions and keeps cancel and retry disabled', () => {
  const html = render({ mission: mission(), review, approved: true, availableActions: ['execute_next'] });
  assert.match(html, /<button disabled=""[^>]*>Approve Mission<\/button>/);
  assert.match(html, /<button>Execute Next Step<\/button>/);
  assert.match(html, /<button class="button-secondary" disabled="">Cancel Mission<\/button>/);
  assert.match(html, /<button class="button-secondary" disabled=""[^>]*>Retry<\/button>/);
});

test('renders the empty mission state', () => {
  const html = render({ mission: null });
  assert.match(html, /No active mission/);
  assert.match(html, /Plan a mission to see its review/);
});

test('renders the persistent approval footer only while awaiting approval', () => {
  const workspace = {
    modelVersion: 1, approvalState: 'awaiting_approval', executionState: 'ready', historyOpen: false, deferred: false,
    actions: { approve: { enabled: true, reason: '' }, reject: { enabled: true, reason: '' }, start: { enabled: false, reason: 'Approve first.' } },
  };
  const awaiting = render({ mission: mission(), review, workspace, availableActions: ['approve'], onAction: () => {} });
  assert.match(awaiting, /mission-controls--approval/);
  assert.match(awaiting, />Cancel</);
  assert.match(awaiting, /Approve &amp; Execute/);
  const running = render({ mission: mission(MissionStatus.Running), review, approved: true, workspace: { ...workspace, approvalState: 'approved', executionState: 'running' } });
  assert.doesNotMatch(running, /mission-controls--approval/);
});
