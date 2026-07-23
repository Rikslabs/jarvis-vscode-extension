const assert = require('node:assert/strict');
const test = require('node:test');
const { MissionPlannerService } = require('../out/planner/MissionPlannerService');
const {
  MissionApprovalError,
  MissionReviewService,
} = require('../out/review/MissionReviewService');
const { MissionReviewStatus } = require('../out/review/domain/MissionReview');

const planner = new MissionPlannerService('2026-07-22T12:00:00.000Z');
const reviewer = new MissionReviewService();

test('low-risk complete mission is ready and can be explicitly approved', () => {
  const mission = planner.plan('Update documentation');
  const review = reviewer.review(mission);

  assert.equal(review.status, MissionReviewStatus.Ready);
  assert.equal(review.approvalRequired, false);
  assert.equal(review.executionReady, true);
  assert.equal(review.estimatedAffectedFileCount, 1);
  assert.deepEqual(reviewer.approve(mission, true), {
    mission,
    review,
    explicitlyApproved: true,
  });
  assert.throws(
    () => reviewer.approve(mission, false),
    (error) => error instanceof MissionApprovalError &&
      error.code === 'EXPLICIT_APPROVAL_REQUIRED'
  );
});

test('high-risk complete mission requires approval and exposes a warning', () => {
  const mission = planner.plan('Improve system performance');
  const review = reviewer.review(mission);

  assert.equal(review.status, MissionReviewStatus.ApprovalRequired);
  assert.equal(review.approvalRequired, true);
  assert.equal(review.executionReady, true);
  assert.deepEqual(review.warnings.map((warning) => warning.code), ['HIGH_RISK']);
  assert.equal(reviewer.approve(mission, true).explicitlyApproved, true);
});

test('blocked mission cannot be approved', () => {
  const mission = planner.plan('Investigate database options');
  const review = reviewer.review(mission);

  assert.equal(review.status, MissionReviewStatus.Blocked);
  assert.equal(review.executionReady, false);
  assert.equal(review.blockers[0].code, 'MISSION_NOT_EXECUTION_READY');
  assert.throws(
    () => reviewer.approve(mission, true),
    (error) => error instanceof MissionApprovalError && error.code === 'MISSION_BLOCKED'
  );
});

test('missing context is reported as a blocker', () => {
  const planned = planner.plan('Add OAuth login');
  const mission = {
    ...planned,
    analysis: {
      ...planned.analysis,
      executionReady: false,
      notReadyReason: 'No relevant files were confirmed.',
      executionReadinessReasonCode: 'NO_RELEVANT_FILES',
    },
  };
  const review = reviewer.review(mission);

  assert.deepEqual(review.missingContext, ['Relevant files']);
  assert.equal(review.blockers[0].code, 'MISSING_CONTEXT');
  assert.equal(review.approvalRequired, true);
});

test('review output is deterministic', () => {
  const mission = planner.plan('Improve system performance');
  assert.deepEqual(reviewer.review(mission), reviewer.review(mission));
});
