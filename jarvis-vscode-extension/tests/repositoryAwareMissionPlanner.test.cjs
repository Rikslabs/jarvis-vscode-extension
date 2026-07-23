const assert = require('node:assert/strict');
const test = require('node:test');
const { MissionPlannerService } = require('../out/planner/MissionPlannerService');
const {
  RepositoryAwareMissionPlanner,
  RepositoryPlanningError,
} = require('../out/planner/repository/RepositoryAwareMissionPlanner');
const {
  RepositoryPlanningContextLimits,
} = require('../out/planner/repository/RepositoryPlanningContext');
const { MissionStatus, MissionStepStatus } = require('../out/planner/domain/Mission');
const { validateMission } = require('../out/planner/domain/MissionValidation');

const PLANNING_TIMESTAMP = '2026-07-22T12:00:00.000Z';
const passThroughBoundary = { authorize: (context) => context };

function planner(boundary = passThroughBoundary) {
  return new RepositoryAwareMissionPlanner(
    new MissionPlannerService(PLANNING_TIMESTAMP),
    boundary
  );
}

function context(overrides = {}) {
  return {
    sanitized: true,
    workspaceIdentity: {
      id: 'workspace/project',
      name: 'project',
      root: 'C:/workspace/project',
    },
    repositoryName: 'project',
    relevantFiles: [
      {
        path: 'src/services/AuthService.ts',
        module: 'authentication',
        layer: 'backend',
        language: 'TypeScript',
        summary: 'Authentication service responsibilities.',
      },
      {
        path: 'tests/AuthService.test.ts',
        module: 'authentication tests',
        layer: 'tests',
        language: 'TypeScript',
        summary: 'Authentication regression tests.',
      },
    ],
    searchResults: [
      {
        path: 'src/services/AuthService.ts',
        symbol: 'AuthService',
        summary: 'Login orchestration entry point.',
      },
    ],
    languages: ['TypeScript'],
    frameworks: ['Express'],
    testFrameworks: ['node:test'],
    buildTools: ['TypeScript'],
    securitySensitiveAreas: ['authentication'],
    ...overrides,
  };
}

function assertValidPlan(planned) {
  assert.equal(planned.status, MissionStatus.Ready);
  assert.ok(planned.steps.every((step) => step.status === MissionStepStatus.Pending));
  assert.deepEqual(validateMission(planned), { valid: true, errors: [] });
}

test('produces a repository-aware feature plan', () => {
  const planned = planner().plan('Add OAuth login', context());
  assert.equal(planned.analysis.repositoryAware, true);
  assert.equal(planned.analysis.executionReady, true);
  assert.deepEqual(planned.analysis.confirmedFiles, [
    'src/services/AuthService.ts',
    'tests/AuthService.test.ts',
  ]);
  assertValidPlan(planned);
});

test('produces a repository-aware bug-fix plan', () => {
  const planned = planner().plan('Fix authentication crash', context());
  assert.equal(planned.analysis.missionType, 'bug_fix');
  assert.equal(planned.analysis.repositoryImpact, 'localized');
  assertValidPlan(planned);
});

test('detects frontend-only repository context', () => {
  const planned = planner().plan('Add login form', context({
    relevantFiles: [{ path: 'src/frontend/LoginForm.tsx', layer: 'frontend' }],
  }));
  assert.deepEqual(planned.analysis.projectLayers, ['frontend']);
});

test('detects backend-only repository context', () => {
  const planned = planner().plan('Add login endpoint', context({
    relevantFiles: [{ path: 'src/backend/routes/login.ts', layer: 'backend' }],
  }));
  assert.deepEqual(planned.analysis.projectLayers, ['backend']);
});

test('detects mixed frontend and backend context', () => {
  const planned = planner().plan('Add login flow', context({
    relevantFiles: [
      { path: 'src/frontend/Login.tsx', layer: 'frontend' },
      { path: 'src/backend/login.ts', layer: 'backend' },
    ],
  }));
  assert.deepEqual(planned.analysis.projectLayers, ['mixed']);
  assert.equal(planned.analysis.repositoryImpact, 'broad');
});

test('retains detected test frameworks and build tools', () => {
  const planned = planner().plan('Add OAuth login', context());
  assert.deepEqual(planned.analysis.testFrameworks, ['node:test']);
  assert.deepEqual(planned.analysis.buildTools, ['TypeScript']);
  assert.match(JSON.stringify(planned.steps), /node:test|TypeScript/);
});

test('uses confirmed files in step descriptions', () => {
  const serialized = JSON.stringify(planner().plan('Add OAuth login', context()).steps);
  assert.match(serialized, /src\/services\/AuthService\.ts/);
});

test('does not invent filenames', () => {
  const planned = planner().plan('Add OAuth login', context({
    relevantFiles: [{ path: 'src/known.ts', module: 'known' }],
    searchResults: [],
  }));
  assert.deepEqual(planned.analysis.confirmedFiles, ['src/known.ts']);
  assert.doesNotMatch(JSON.stringify(planned), /AuthService\.ts|Login\.tsx/);
});

test('marks code-change plans without relevant files as not ready', () => {
  const planned = planner().plan('Add OAuth login', context({ relevantFiles: [] }));
  assert.equal(planned.analysis.executionReady, false);
  assert.equal(planned.analysis.executionReadinessReasonCode, 'NO_RELEVANT_FILES');
});

test('marks critically truncated context as not ready', () => {
  const planned = planner().plan('Add OAuth login', context({
    contextTruncated: true,
    criticallyTruncated: true,
  }));
  assert.equal(planned.analysis.executionReadinessReasonCode, 'CONTEXT_TRUNCATED');
  assert.equal(planned.analysis.contextQuality, 'partial');
});

test('marks conflicting repository signals as not ready', () => {
  const planned = planner().plan('Add OAuth login', context({
    conflictingSignals: ['Framework signals disagree.'],
  }));
  assert.equal(
    planned.analysis.executionReadinessReasonCode,
    'CONFLICTING_REPOSITORY_SIGNALS'
  );
  assert.equal(planned.analysis.contextQuality, 'conflicting');
});

test('requires sufficient context for high-risk security work', () => {
  const planned = planner().plan('Harden credential security', context({
    securitySensitiveAreas: [],
  }));
  assert.equal(
    planned.analysis.executionReadinessReasonCode,
    'SECURITY_CONTEXT_INSUFFICIENT'
  );
});

test('rejects sibling workspace paths', () => {
  assert.throws(
    () => planner().plan('Add OAuth login', context({
      relevantFiles: [{ path: 'C:/workspace/sibling/secret.ts' }],
    })),
    (error) => error instanceof RepositoryPlanningError &&
      error.code === 'SIBLING_WORKSPACE_PATH'
  );
  assert.throws(
    () => planner().plan('Add OAuth login', context({
      relevantFiles: [{ path: 'src/../../sibling/secret.ts' }],
    })),
    (error) => error instanceof RepositoryPlanningError &&
      error.code === 'SIBLING_WORKSPACE_PATH'
  );
});

test('does not expose removed sensitive values in plans, metadata, warnings, or errors', () => {
  const secret = 'credential-value-should-never-appear';
  const sanitizingBoundary = {
    authorize(input) {
      return {
        ...input,
        relevantFiles: input.relevantFiles
          .filter((file) => file.path !== '.env')
          .map((file) => ({ ...file, summary: file.summary?.replaceAll(secret, '[REDACTED]') })),
        sanitizationWarnings: ['Sensitive repository context was removed.'],
      };
    },
  };
  const planned = planner(sanitizingBoundary).plan('Add OAuth login', context({
    relevantFiles: [
      { path: '.env', summary: secret },
      { path: 'src/auth.ts', summary: `Token ${secret}` },
    ],
  }));
  assert.doesNotMatch(JSON.stringify(planned), new RegExp(secret));

  const rejectingBoundary = { authorize() { throw new Error(secret); } };
  assert.throws(
    () => planner(rejectingBoundary).plan('Add OAuth login', context()),
    (error) => error.code === 'SECURITY_BOUNDARY_REJECTED' &&
      !JSON.stringify(error).includes(secret) && !error.message.includes(secret)
  );
});

test('applies deterministic context bounds and truncation', () => {
  const relevantFiles = Array.from({ length: 45 }, (_, index) => ({
    path: `src/file-${String(index).padStart(2, '0')}.ts`,
    summary: 'x'.repeat(700),
  })).reverse();
  const planned = planner().plan('Add bounded feature', context({ relevantFiles }));
  assert.equal(
    planned.analysis.confirmedFiles.length,
    RepositoryPlanningContextLimits.maxFiles
  );
  assert.equal(planned.analysis.contextTruncated, true);
  assert.deepEqual(
    planned.analysis.confirmedFiles,
    [...planned.analysis.confirmedFiles].sort()
  );

  const listBounded = planner().plan('Add bounded feature', context({
    frameworks: Array.from({ length: 25 }, (_, index) => `framework-${index}`),
  }));
  assert.equal(listBounded.analysis.frameworks.length, 20);
  assert.equal(listBounded.analysis.contextTruncated, true);
});

test('normalizes equivalent path ordering to identical output', () => {
  const files = [
    { path: 'src/z.ts', module: 'z' },
    { path: 'src/a.ts', module: 'a' },
  ];
  const first = planner().plan('Add ordered feature', context({ relevantFiles: files }));
  const second = planner().plan('Add ordered feature', context({
    relevantFiles: [...files].reverse().map((file) => ({
      ...file,
      path: file.path.replaceAll('/', '\\'),
    })),
  }));
  assert.deepEqual(first, second);
});

test('leaves pure Stage 2 planning output unchanged', () => {
  const pure = new MissionPlannerService(PLANNING_TIMESTAMP);
  const before = pure.plan('Add OAuth login');
  planner().plan('Add OAuth login', context());
  assert.deepEqual(pure.plan('Add OAuth login'), before);
  assert.equal(before.analysis.repositoryAware, undefined);
});

test('repository-aware output continues to pass Stage 1 validation', () => {
  const planned = planner().plan('Refactor authentication', context());
  assert.deepEqual(validateMission(planned), { valid: true, errors: [] });
});

test('never activates a mission or step', () => {
  const planned = planner().plan('Add OAuth login', context());
  assert.equal(planned.status, MissionStatus.Ready);
  assert.notEqual(planned.status, MissionStatus.Running);
  assert.ok(planned.steps.every((step) => step.status === MissionStepStatus.Pending));
});

test('returns structured planner errors without rejected context values', () => {
  const secretPath = `src/${'s'.repeat(400)}.ts`;
  assert.throws(
    () => planner().plan('Add OAuth login', context({
      relevantFiles: [{ path: secretPath }],
    })),
    (error) => error instanceof RepositoryPlanningError &&
      error.code === 'CONTEXT_PATH_TOO_LONG' &&
      !error.message.includes(secretPath)
  );
});
