const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const budgets = require('../scripts/performance-budgets.cjs');
const { ARCHITECTURE_NODE_LIMIT, ARCHITECTURE_RELATIONSHIP_LIMIT, CODE_REVIEW_FINDING_LIMIT, IMPACT_NODE_LIMIT } = require('../out/services/RepositoryIntelligenceService');
const { ARCHITECTURE_CACHE_LIMIT, CODE_REVIEW_CACHE_LIMIT, IMPACT_CACHE_LIMIT } = require('../out/ui/RepositoryIntelligenceController');
const { MISSION_HISTORY_LIMIT } = require('../out/services/MissionHistoryRepository');
const { EXECUTION_EVENT_RETENTION_LIMIT } = require('../out/ui/MissionActionBridge');
const { ENGINEERING_MEMORY_REPOSITORY_LIMIT, ENGINEERING_MEMORY_TOTAL_LIMIT } = require('../out/services/EngineeringMemoryRepository');
const { REPOSITORY_SEARCH_RESULT_LIMIT } = require('../out/services/RepositorySearchService');
const { MISSION_RECOVERY_MAX_BYTES, MISSION_RECOVERY_EVENT_LIMIT, MISSION_RECOVERY_RESULT_LIMIT, MISSION_RECOVERY_ATTEMPT_LIMIT } = require('../out/services/MissionRecoveryRepository');

test('performance budgets and all retained-data bounds remain explicit', () => {
  assert.equal(Object.isFrozen(budgets), true);
  assert.deepEqual({ ARCHITECTURE_NODE_LIMIT, ARCHITECTURE_RELATIONSHIP_LIMIT, CODE_REVIEW_FINDING_LIMIT, IMPACT_NODE_LIMIT, ARCHITECTURE_CACHE_LIMIT, CODE_REVIEW_CACHE_LIMIT, IMPACT_CACHE_LIMIT, MISSION_HISTORY_LIMIT, EXECUTION_EVENT_RETENTION_LIMIT, ENGINEERING_MEMORY_REPOSITORY_LIMIT, ENGINEERING_MEMORY_TOTAL_LIMIT, REPOSITORY_SEARCH_RESULT_LIMIT }, {
    ARCHITECTURE_NODE_LIMIT: 120, ARCHITECTURE_RELATIONSHIP_LIMIT: 200, CODE_REVIEW_FINDING_LIMIT: 100, IMPACT_NODE_LIMIT: 100,
    ARCHITECTURE_CACHE_LIMIT: 10, CODE_REVIEW_CACHE_LIMIT: 20, IMPACT_CACHE_LIMIT: 50, MISSION_HISTORY_LIMIT: 50, EXECUTION_EVENT_RETENTION_LIMIT: 100, ENGINEERING_MEMORY_REPOSITORY_LIMIT: 100, ENGINEERING_MEMORY_TOTAL_LIMIT: 500, REPOSITORY_SEARCH_RESULT_LIMIT: 50,
  });
  const bundleBytes = fs.statSync(path.resolve(__dirname, '..', 'media', 'missionTimeline.js')).size;
  assert.ok(bundleBytes <= budgets.timelineBundleBytes);
  assert.deepEqual({ MISSION_RECOVERY_MAX_BYTES, MISSION_RECOVERY_EVENT_LIMIT, MISSION_RECOVERY_RESULT_LIMIT, MISSION_RECOVERY_ATTEMPT_LIMIT }, {
    MISSION_RECOVERY_MAX_BYTES: 64 * 1024,
    MISSION_RECOVERY_EVENT_LIMIT: 20,
    MISSION_RECOVERY_RESULT_LIMIT: 100,
    MISSION_RECOVERY_ATTEMPT_LIMIT: 3,
  });
});

test('performance command and measured baseline documentation remain available', () => {
  const manifest = require('../package.json');
  assert.equal(manifest.scripts['test:performance'], 'node --expose-gc scripts/test-performance.cjs');
  const documentation = fs.readFileSync(path.resolve(__dirname, '..', 'docs', 'PERFORMANCE.md'), 'utf8');
  assert.match(documentation, /Packaged activation/);
  assert.match(documentation, /Retained heap/);
});
