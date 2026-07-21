const assert = require('node:assert/strict');
const test = require('node:test');
const { EngineeringReasoner } = require('../out/reasoning/EngineeringReasoner');

function context() {
  return {
    repositoryContext: 'Workspace: JARVIS',
    activeFile: {
      filename: 'EngineeringAgent.ts',
      absolutePath: 'C:/workspace/src/agents/EngineeringAgent.ts',
      language: 'typescript',
      contents: "import * as vscode from 'vscode';\nimport { MissionPlanner } from '../services/MissionPlanner';\n",
    },
    selectedText: null,
    relevantSearchResults: [{
      filename: 'MissionPlanner.ts',
      path: 'C:/workspace/src/services/MissionPlanner.ts',
      matchingLine: 10,
      preview: 'export class MissionPlanner',
    }],
    workspace: {
      root: 'C:/workspace',
      name: 'JARVIS',
      gitRoot: 'C:/workspace',
      topLevelFolders: ['src'],
      packageManager: 'npm',
      frameworks: ['Node', 'TypeScript'],
    },
  };
}

test('reasoning is deterministic and structured', () => {
  const reasoner = new EngineeringReasoner();
  const input = { objective: 'Add a secure deterministic reasoning layer', context: context() };
  const first = reasoner.analyze(input);
  const second = reasoner.analyze(input);

  assert.deepEqual(first, second);
  assert.equal(first.intent.taskType, 'security');
  assert.equal(first.architecture.style, 'vscode_extension');
  assert.deepEqual(first.filesAnalyzed, [
    'src/agents/EngineeringAgent.ts',
    'src/services/MissionPlanner.ts',
  ]);
  assert.equal(first.dependencies.internalCount, 1);
  assert.equal(first.dependencies.externalCount, 1);
  assert.ok(['low', 'medium', 'high'].includes(first.complexity.level));
  assert.ok(first.risk.explanation.length > 0);
  assert.ok(first.recommendation.steps.length > 0);
});

test('reasoning remains useful without an active file', () => {
  const missionContext = context();
  missionContext.activeFile = null;
  missionContext.relevantSearchResults = [];
  const report = new EngineeringReasoner().analyze({
    objective: 'Update documentation',
    context: missionContext,
  });

  assert.equal(report.intent.taskType, 'documentation');
  assert.deepEqual(report.filesAnalyzed, []);
  assert.equal(report.dependencies.dependencies.length, 0);
  assert.equal(report.impact.level, 'localized');
});

test('reasoning excludes context paths outside the workspace', () => {
  const missionContext = context();
  missionContext.relevantSearchResults.push({
    filename: 'secret.ts',
    path: 'C:/outside/secret.ts',
    matchingLine: 1,
    preview: 'outside',
  });
  const report = new EngineeringReasoner().analyze({
    objective: 'Review architecture',
    context: missionContext,
  });

  assert.equal(report.filesAnalyzed.includes('../outside/secret.ts'), false);
  assert.equal(report.dependencies.likelyAffectedModules.includes('..'), false);
});

test('intent signals do not match inside unrelated words', () => {
  const report = new EngineeringReasoner().analyze({
    objective: 'Update to the latest release',
    context: context(),
  });
  assert.equal(report.intent.taskType, 'maintenance');
});
