const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const Module = require('node:module');

class EventEmitter {
  constructor() { this.listeners = new Set(); this.event = (listener) => { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; }; }
  fire(value) { for (const listener of this.listeners) listener(value); }
  dispose() { this.listeners.clear(); }
}

let approval = 'Apply Changes';
const vscode = {
  EventEmitter,
  Uri: { file: (fsPath) => ({ scheme: 'file', fsPath: path.resolve(fsPath) }) },
  window: { showWarningMessage: async () => approval },
  workspace: {
    openTextDocument: async (uri) => ({ uri, isDirty: false, save: async () => true }),
  },
};
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  return originalLoad.call(this, request, parent, isMain);
};

const {
  EngineeringAgent,
  EngineeringMissionStateMachine,
} = require('../out/agents/EngineeringAgent');

const plan = {
  summary: 'Update feature',
  risk: 'low',
  files: [{ path: 'src/example.ts', action: 'modify', reason: 'Requested change' }],
  steps: ['Update the file'],
  warnings: [],
};
const proposal = {
  path: 'src/example.ts',
  action: 'modify',
  originalContent: 'old',
  proposedContent: 'new',
};
const passedVerification = {
  status: 'passed',
  duration: 0.2,
  checks: [{ name: 'TypeScript', status: 'passed', command: 'npx tsc --noEmit', duration: 0.2, exitCode: 0 }],
  warnings: [],
  errors: [],
  logs: [],
};

function createHarness(options = {}) {
  const calls = { generated: 0, previewed: 0, applied: 0, verified: 0, history: [] };
  const safeEdit = {
    validateRelativePath: () => vscode.Uri.file('src/example.ts'),
    generateProposals: async () => { calls.generated++; return [proposal]; },
    preview: async () => { calls.previewed++; },
    apply: async () => {
      calls.applied++;
      if (options.applyError) throw new Error(options.applyError);
    },
    dispose() {},
  };
  const verificationReport = options.verificationReport ?? passedVerification;
  const dependencies = {
    reasoner: {
      analyze: () => ({
        intent: { taskType: 'feature', primaryGoal: 'Update feature', keywords: [], constraints: [], confidence: 1 },
        filesAnalyzed: [],
        dependencies: { dependencies: [], internalCount: 0, externalCount: 0, likelyAffectedModules: [] },
        complexity: { level: 'low', score: 15, factors: [] },
        risk: { level: 'low', score: 10, explanation: 'Low risk.', factors: [], confidence: 0.8 },
        architecture: { style: 'library', technologies: ['TypeScript'], evidence: [], confidence: 0.7 },
        impact: { level: 'localized', estimatedFiles: 1, affectedModules: [], explanation: 'Localized.' },
        recommendation: { strategy: 'Make a focused change.', steps: ['Plan'], validationFocus: ['TypeScript'] },
      }),
    },
    repositoryContext: {
      getActiveFile: () => null,
      getSelectedCode: () => null,
      getWorkspaceInfo: async () => ({ root: process.cwd(), name: 'test', gitRoot: process.cwd(), topLevelFolders: ['src'], packageManager: 'npm', frameworks: ['TypeScript'] }),
      getRelevantSearchResults: async () => [],
      buildRepositoryContext: async () => 'Repository Context',
      getModelContext: async () => ({ repositoryContext: 'Repository Context', activeFile: null, selectedText: null, relevantSearchResults: [], warnings: [] }),
    },
    client: {},
    verification: {
      verify: async () => { calls.verified++; return verificationReport; },
      cancel() {},
      formatReport: (report) => `Verification ${report.status}`,
      showReport() {},
      dispose() {},
    },
    memory: {
      add: async (entry) => {
        const index = calls.history.findIndex((item) => item.missionId === entry.missionId);
        if (index >= 0) calls.history.splice(index, 1);
        calls.history.unshift(entry);
      },
      list: () => [...calls.history],
      get: (id) => calls.history.find((item) => item.missionId === id),
      clear: async () => { calls.history.length = 0; },
    },
    createSafeEdit: () => safeEdit,
    createPlanner: () => ({
      plan: async () => {
        if (options.planningError) throw new Error(options.planningError);
        return plan;
      },
    }),
  };
  return { agent: new EngineeringAgent(dependencies), calls };
}

test('state machine accepts valid transitions', () => {
  const machine = new EngineeringMissionStateMachine();
  for (const state of ['collecting_context', 'planning', 'planned', 'generating_changes', 'preview_ready', 'awaiting_approval', 'applying', 'verifying', 'verified', 'completed']) {
    machine.transition(state);
  }
  assert.equal(machine.state, 'completed');
});

test('state machine rejects invalid transitions', () => {
  const machine = new EngineeringMissionStateMachine();
  assert.throws(() => machine.transition('applying'), /Invalid mission state transition/);
  assert.equal(machine.state, 'idle');
});

test('successful mission orchestrates preview, apply, verification, and history', async () => {
  approval = 'Apply Changes';
  const { agent, calls } = createHarness();
  await agent.runMission('Update the example feature');
  assert.equal(agent.getState(), 'awaiting_approval');
  const result = await agent.applyChanges();
  assert.match(result, /Mission Complete/);
  assert.equal(agent.getState(), 'completed');
  assert.deepEqual({ generated: calls.generated, previewed: calls.previewed, applied: calls.applied, verified: calls.verified }, { generated: 1, previewed: 1, applied: 1, verified: 1 });
  assert.equal(calls.history.length, 1);
  assert.equal(calls.history[0].finalState, 'completed');
  agent.dispose();
});

test('mission cancellation before apply stores a cancelled summary', async () => {
  const { agent, calls } = createHarness();
  await agent.planMission('Plan a cancellable change');
  const result = await agent.cancelMission();
  assert.match(result, /No pending changes were applied/);
  assert.equal(agent.getState(), 'cancelled');
  assert.equal(calls.applied, 0);
  assert.equal(calls.history[0].finalState, 'cancelled');
  agent.dispose();
});

test('failed planning transitions to error and records failure', async () => {
  const { agent, calls } = createHarness({ planningError: 'Planner unavailable' });
  await assert.rejects(() => agent.planMission('Plan a failing mission'), /Planner unavailable/);
  assert.equal(agent.getState(), 'error');
  assert.match(calls.history[0].failureSummary, /Planner unavailable/);
  agent.dispose();
});

test('failed edit application transitions to error without verification', async () => {
  approval = 'Apply Changes';
  const { agent, calls } = createHarness({ applyError: 'WorkspaceEdit rejected' });
  await agent.runMission('Apply a failing edit');
  await assert.rejects(() => agent.applyChanges(), /WorkspaceEdit rejected/);
  assert.equal(agent.getState(), 'error');
  assert.equal(calls.verified, 0);
  assert.equal(calls.history[0].filesChanged.length, 0);
  agent.dispose();
});

test('verification failure preserves applied changes and final failure state', async () => {
  approval = 'Apply Changes';
  const failed = {
    ...passedVerification,
    status: 'failed',
    checks: [{ ...passedVerification.checks[0], status: 'failed', exitCode: 1 }],
    errors: ['TypeScript failed.'],
  };
  const { agent, calls } = createHarness({ verificationReport: failed });
  await agent.runMission('Create a verification failure');
  const result = await agent.applyChanges();
  assert.match(result, /Mission Failed Verification/);
  assert.equal(agent.getState(), 'verification_failed');
  assert.deepEqual(calls.history[0].filesChanged, ['src/example.ts']);
  assert.equal(calls.history[0].verificationResult, 'failed');
  agent.dispose();
});
