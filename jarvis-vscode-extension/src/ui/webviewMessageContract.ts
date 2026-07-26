import type { ChatMessage, StatusState } from '../types';
import type { MissionTimelineViewModel } from './mission/MissionTimeline';
import type { RepositoryArchitectureGraph, RepositoryImpactAnalysis } from '../services/RepositoryIntelligenceService';

export type HostToWebviewMessage =
  | { readonly type: 'clearMessages' }
  | { readonly type: 'updateStatus'; readonly status: StatusState }
  | { readonly type: 'addMessage'; readonly message: ChatMessage }
  | { readonly type: 'streamToken'; readonly token: string }
  | { readonly type: 'streamComplete'; readonly message: ChatMessage }
  | { readonly type: 'streamError'; readonly error: string }
  | { readonly type: 'chatBusy'; readonly error: string }
  | { readonly type: 'composerDraft'; readonly text: string; readonly sourceType?: 'manual' | 'history' | 'memory'; readonly sourceTitle?: string }
  | { readonly type: 'missionTimeline'; readonly revision: number; readonly model: MissionTimelineViewModel };

export type WebviewToHostMessage =
  | { readonly type: 'sendMessage'; readonly text: string }
  | { readonly type: 'composerMessage'; readonly mode: 'send' | 'plan' | 'act'; readonly text: string }
  | { readonly type: 'engineeringMemoryUse'; readonly revision: number; readonly intent: 'use' | 'plan' | 'act'; readonly summary: string }
  | { readonly type: 'historyContinue'; readonly revision: number; readonly title: string; readonly stepSummary: string; readonly diagnostics: readonly string[] }
  | { readonly type: 'newMission' }
  | { readonly type: 'checkHealth' }
  | { readonly type: 'missionTimelineAction'; readonly action: 'approve' | 'reject' | 'start' | 'pause' | 'resume' | 'cancel' | 'retry' | 'open_history' | 'execute_next' | 'refresh_repository'; readonly revision: number }
  | { readonly type: 'codeReviewRequest'; readonly revision: number; readonly selectedFiles: readonly string[] }
  | { readonly type: 'codeReviewExport'; readonly revision: number }
  | { readonly type: 'architectureImpactRequest'; readonly revision: number; readonly nodeId: string }
  | { readonly type: 'engineeringMemorySearch'; readonly revision: number; readonly repositoryId: string; readonly repositoryFingerprint: string; readonly category?: 'architecture_decision' | 'mission_outcome' | 'review_decision' | 'recurring_finding' | 'preference'; readonly keyword: string }
  | { readonly type: 'engineeringMemoryState'; readonly revision: number; readonly repositoryId: string; readonly repositoryFingerprint: string; readonly id: string; readonly state: 'active' | 'archived' }
  | { readonly type: 'engineeringMemorySave'; readonly revision: number; readonly repositoryId: string; readonly repositoryFingerprint: string; readonly category: 'architecture_decision' | 'preference'; readonly summary: string }
  | { readonly type: 'repositorySearch'; readonly revision: number; readonly repositoryId: string; readonly repositoryFingerprint: string; readonly query: string; readonly category?: 'module' | 'file' | 'layer' | 'entry' | 'test' | 'review' | 'memory' | 'history' }
  | { readonly type: 'repositoryNavigate'; readonly revision: number; readonly repositoryId: string; readonly repositoryFingerprint: string; readonly resultId: string };

const STATUS_STATES = new Set(['ready', 'thinking', 'model_unavailable', 'error']);
const MISSION_STATUSES = new Set(['draft', 'planning', 'ready', 'running', 'paused', 'completed', 'failed', 'cancelled']);
const STEP_STATUSES = new Set(['pending', 'active', 'completed', 'failed', 'blocked', 'skipped']);
const RISKS = new Set(['low', 'medium', 'high']);
const COMPLEXITIES = new Set(['low', 'medium', 'high', 'very_high']);
const REVIEW_STATUSES = new Set(['ready', 'approval_required', 'blocked']);
const MISSION_TYPES = new Set(['feature', 'bug_fix', 'refactor', 'performance', 'security', 'documentation', 'testing', 'build', 'configuration', 'research', 'mixed']);
const BLOCKER_CODES = new Set(['MISSION_NOT_EXECUTION_READY', 'MISSING_CONTEXT']);
const WARNING_CODES = new Set(['HIGH_RISK', 'BROAD_REPOSITORY_IMPACT', 'PARTIAL_CONTEXT']);

export function isWebviewToHostMessage(value: unknown): value is WebviewToHostMessage {
  if (!isRecord(value) || typeof value.type !== 'string') return false;
  if (value.type === 'sendMessage') return hasOnlyKeys(value, ['type', 'text']) && typeof value.text === 'string' && value.text.trim().length > 0 && value.text.length <= 100_000;
  if (value.type === 'composerMessage') return hasOnlyKeys(value, ['type', 'mode', 'text']) && ['send', 'plan', 'act'].includes(String(value.mode)) && typeof value.text === 'string' && value.text.trim().length > 0 && value.text.length <= 100_000;
  if (value.type === 'engineeringMemoryUse') return hasOnlyKeys(value, ['type', 'revision', 'intent', 'summary']) && validRevision(value.revision) && ['use', 'plan', 'act'].includes(String(value.intent)) && typeof value.summary === 'string' && value.summary.trim().length > 0 && value.summary.length <= 500;
  if (value.type === 'historyContinue') return hasOnlyKeys(value, ['type', 'revision', 'title', 'stepSummary', 'diagnostics']) && validRevision(value.revision) && typeof value.title === 'string' && value.title.length > 0 && value.title.length <= 160 && typeof value.stepSummary === 'string' && value.stepSummary.length <= 500 && Array.isArray(value.diagnostics) && value.diagnostics.length <= 20 && value.diagnostics.every((item) => typeof item === 'string' && item.length <= 500);
  if (value.type === 'newMission' || value.type === 'checkHealth') return hasOnlyKeys(value, ['type']);
  if (value.type === 'missionTimelineAction') return hasOnlyKeys(value, ['type', 'action', 'revision']) &&
    ['approve', 'reject', 'start', 'pause', 'resume', 'cancel', 'retry', 'open_history', 'execute_next', 'refresh_repository'].includes(String(value.action)) && Number.isSafeInteger(value.revision) && (value.revision as number) >= 0;
  if (value.type === 'codeReviewRequest') return hasOnlyKeys(value, ['type', 'revision', 'selectedFiles']) && validRevision(value.revision) && Array.isArray(value.selectedFiles) && value.selectedFiles.length <= 40 && value.selectedFiles.every((file) => typeof file === 'string' && file.length > 0 && file.length <= 300 && !/[\r\n]/.test(file));
  if (value.type === 'codeReviewExport') return hasOnlyKeys(value, ['type', 'revision']) && validRevision(value.revision);
  if (value.type === 'architectureImpactRequest') return hasOnlyKeys(value, ['type', 'revision', 'nodeId']) && validRevision(value.revision) && typeof value.nodeId === 'string' && /^[a-f0-9]{16}$/.test(value.nodeId);
  if (value.type === 'engineeringMemorySearch') return hasOnlyKeys(value, ['type', 'revision', 'repositoryId', 'repositoryFingerprint', 'category', 'keyword']) && validRevision(value.revision) && validMemoryRepository(value.repositoryId, value.repositoryFingerprint) &&
    (value.category === undefined || ['architecture_decision', 'mission_outcome', 'review_decision', 'recurring_finding', 'preference'].includes(String(value.category))) && typeof value.keyword === 'string' && value.keyword.length <= 100 && !/[\r\n\t]/.test(value.keyword);
  if (value.type === 'engineeringMemoryState') return hasOnlyKeys(value, ['type', 'revision', 'repositoryId', 'repositoryFingerprint', 'id', 'state']) && validRevision(value.revision) && validMemoryRepository(value.repositoryId, value.repositoryFingerprint) &&
    typeof value.id === 'string' && /^[a-f0-9]{24}$/.test(value.id) && (value.state === 'active' || value.state === 'archived');
  if (value.type === 'engineeringMemorySave') return hasOnlyKeys(value, ['type', 'revision', 'repositoryId', 'repositoryFingerprint', 'category', 'summary']) && validRevision(value.revision) && validMemoryRepository(value.repositoryId, value.repositoryFingerprint) &&
    (value.category === 'architecture_decision' || value.category === 'preference') && typeof value.summary === 'string' && value.summary.trim().length > 0 && value.summary.length <= 500 && !/[\r\n\t]/.test(value.summary);
  if (value.type === 'repositorySearch') return hasOnlyKeys(value, ['type', 'revision', 'repositoryId', 'repositoryFingerprint', 'query', 'category']) && validRevision(value.revision) && validMemoryRepository(value.repositoryId, value.repositoryFingerprint) &&
    typeof value.query === 'string' && value.query.length <= 100 && !/[\r\n\t]/.test(value.query) && (value.category === undefined || ['module', 'file', 'layer', 'entry', 'test', 'review', 'memory', 'history'].includes(String(value.category)));
  if (value.type === 'repositoryNavigate') return hasOnlyKeys(value, ['type', 'revision', 'repositoryId', 'repositoryFingerprint', 'resultId']) && validRevision(value.revision) && validMemoryRepository(value.repositoryId, value.repositoryFingerprint) && typeof value.resultId === 'string' && /^[a-f0-9]{24}$/.test(value.resultId);
  return false;
}

export function isHostToWebviewMessage(value: unknown): value is HostToWebviewMessage {
  if (!isRecord(value) || typeof value.type !== 'string') return false;
  switch (value.type) {
    case 'clearMessages': return hasOnlyKeys(value, ['type']);
    case 'updateStatus': return hasOnlyKeys(value, ['type', 'status']) && typeof value.status === 'string' && STATUS_STATES.has(value.status);
    case 'addMessage': return hasOnlyKeys(value, ['type', 'message']) && isChatMessage(value.message);
    case 'streamToken': return hasOnlyKeys(value, ['type', 'token']) && typeof value.token === 'string';
    case 'streamComplete': return hasOnlyKeys(value, ['type', 'message']) && isChatMessage(value.message);
    case 'streamError':
    case 'chatBusy': return hasOnlyKeys(value, ['type', 'error']) && typeof value.error === 'string';
    case 'composerDraft': return hasOnlyKeys(value, ['type', 'text', 'sourceType', 'sourceTitle']) && typeof value.text === 'string' && value.text.length <= 600 && (value.sourceType === undefined || ['manual', 'history', 'memory'].includes(String(value.sourceType))) && (value.sourceTitle === undefined || (typeof value.sourceTitle === 'string' && value.sourceTitle.length <= 160));
    case 'missionTimeline':
      return hasOnlyKeys(value, ['type', 'revision', 'model']) &&
        Number.isSafeInteger(value.revision) && (value.revision as number) >= 0 && isTimelineModel(value.model);
    default: return false;
  }
}

export function isFreshTimelineMessage(value: unknown, lastRevision: number): value is Extract<HostToWebviewMessage, { type: 'missionTimeline' }> {
  return isHostToWebviewMessage(value) && value.type === 'missionTimeline' && value.revision > lastRevision;
}

function isChatMessage(value: unknown): value is ChatMessage {
  return isRecord(value) && hasOnlyKeys(value, ['id', 'role', 'content', 'timestamp']) &&
    typeof value.id === 'string' && (value.role === 'user' || value.role === 'assistant') &&
    typeof value.content === 'string' && typeof value.timestamp === 'number' && Number.isFinite(value.timestamp);
}

function isTimelineModel(value: unknown): value is MissionTimelineViewModel {
  if (!isRecord(value) || !hasOnlyKeys(value, ['mission', 'review', 'approved', 'stepResults', 'availableActions', 'actionFeedback', 'executionEvents', 'actionRunning', 'missionHistory', 'repositoryIntelligence', 'codeReview', 'architecture', 'impactAnalysis', 'workspace', 'engineeringMemory', 'repositorySearch', 'settings', 'focusRequest', 'recovery'])) return false;
  if (value.mission !== null && !isMission(value.mission)) return false;
  if ('approved' in value && typeof value.approved !== 'boolean') return false;
  if (value.review !== undefined && !isReview(value.review)) return false;
  if (value.stepResults !== undefined && !isStepResults(value.stepResults)) return false;
  if (value.availableActions !== undefined && (!Array.isArray(value.availableActions) || value.availableActions.length > 10 || !value.availableActions.every((item) => ['approve', 'reject', 'start', 'pause', 'resume', 'cancel', 'retry', 'open_history', 'execute_next', 'refresh_repository'].includes(String(item))))) return false;
  if (value.actionFeedback !== undefined && (!isRecord(value.actionFeedback) || !hasOnlyKeys(value.actionFeedback, ['kind', 'message']) ||
    !['success', 'blocked', 'failure'].includes(String(value.actionFeedback.kind)) || typeof value.actionFeedback.message !== 'string')) return false;
  if (value.actionRunning !== undefined && typeof value.actionRunning !== 'boolean') return false;
  if (value.executionEvents !== undefined && !isExecutionEvents(value.executionEvents)) return false;
  if (value.missionHistory !== undefined && !isMissionHistory(value.missionHistory)) return false;
  if (value.workspace !== undefined && !isMissionWorkspace(value.workspace)) return false;
  if (value.engineeringMemory !== undefined && !isEngineeringMemory(value.engineeringMemory)) return false;
  if (value.repositorySearch !== undefined && (!isRepositorySearch(value.repositorySearch) || !isRepositoryIntelligence(value.repositoryIntelligence) || !isArchitecture(value.architecture) || value.repositorySearch.repositoryId !== (value.repositoryIntelligence as { workspaceId: string }).workspaceId || value.repositorySearch.repositoryFingerprint !== (value.architecture as RepositoryArchitectureGraph).snapshotKey)) return false;
  if (value.settings !== undefined && !isJarvisSettings(value.settings)) return false;
  if (value.focusRequest !== undefined && (!isRecord(value.focusRequest) || !hasOnlyKeys(value.focusRequest, ['target', 'requestId']) || !['mission_workspace', 'repository_search', 'mission_history', 'engineering_memory'].includes(String(value.focusRequest.target)) || !Number.isSafeInteger(value.focusRequest.requestId) || (value.focusRequest.requestId as number) < 1)) return false;
  if (value.recovery !== undefined && !isRecoveryProjection(value.recovery)) return false;
  if (value.repositoryIntelligence !== undefined && !isRepositoryIntelligence(value.repositoryIntelligence)) return false;
  if (value.codeReview !== undefined && !isCodeReview(value.codeReview)) return false;
  if (value.architecture !== undefined && !isArchitecture(value.architecture)) return false;
  if (value.impactAnalysis !== undefined) {
    const impact = value.impactAnalysis;
    if (!isImpactAnalysis(impact) || !isArchitecture(value.architecture)) return false;
    if (!isImpactForArchitecture(impact, value.architecture)) return false;
  }
  return true;
}

function isRecoveryProjection(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyKeys(value, ['modelVersion', 'status', 'message', 'missionId', 'missionTitle', 'savedAt', 'canConfirm', 'canAbandon', 'canClear'])) return false;
  if (value.modelVersion !== 1 || !['healthy', 'degraded', 'recoverable', 'unavailable'].includes(String(value.status)) ||
    typeof value.message !== 'string' || value.message.length === 0 || value.message.length > 500 ||
    typeof value.canConfirm !== 'boolean' || typeof value.canAbandon !== 'boolean' || typeof value.canClear !== 'boolean') return false;
  if (value.missionId !== undefined && (typeof value.missionId !== 'string' || value.missionId.length === 0 || value.missionId.length > 160)) return false;
  if (value.missionTitle !== undefined && (typeof value.missionTitle !== 'string' || value.missionTitle.length > 200)) return false;
  return value.savedAt === undefined || Number.isSafeInteger(value.savedAt) && (value.savedAt as number) >= 0;
}

function isImpactAnalysis(value: unknown): value is RepositoryImpactAnalysis {
  if (!isRecord(value) || !hasOnlyKeys(value, ['snapshotKey', 'selectedNodeId', 'impacts', 'affectedModuleIds', 'affectedEntryPointIds', 'affectedTestIds', 'dependencyDepth', 'truncated'])) return false;
  if (typeof value.snapshotKey !== 'string' || !/^[a-f0-9]{24}$/.test(value.snapshotKey) || typeof value.selectedNodeId !== 'string' || !/^[a-f0-9]{16}$/.test(value.selectedNodeId) || !Number.isSafeInteger(value.dependencyDepth) || (value.dependencyDepth as number) < 0 || (value.dependencyDepth as number) > 8 || typeof value.truncated !== 'boolean') return false;
  const affectedLists = ['affectedModuleIds', 'affectedEntryPointIds', 'affectedTestIds'];
  if (!affectedLists.every((key) => Array.isArray(value[key]) && (value[key] as unknown[]).length <= 100 && (value[key] as unknown[]).every((id) => typeof id === 'string' && /^[a-f0-9]{16}$/.test(id)))) return false;
  return Array.isArray(value.impacts) && value.impacts.length <= 100 && value.impacts.every((impact) => isRecord(impact) && hasOnlyKeys(impact, ['nodeId', 'label', 'kind', 'depth', 'confidence', 'evidenceType', 'explanation', 'evidence']) &&
    typeof impact.nodeId === 'string' && /^[a-f0-9]{16}$/.test(impact.nodeId) && typeof impact.label === 'string' && impact.label.length <= 300 && ['module', 'entry', 'test'].includes(String(impact.kind)) && Number.isSafeInteger(impact.depth) && (impact.depth as number) > 0 && (impact.depth as number) <= 8 && ['high', 'medium', 'low'].includes(String(impact.confidence)) && (impact.evidenceType === 'confirmed' || impact.evidenceType === 'inferred') && typeof impact.explanation === 'string' && impact.explanation.length <= 500 && Array.isArray(impact.evidence) && impact.evidence.length <= 9 && impact.evidence.every((evidence) => isRecord(evidence) && hasOnlyKeys(evidence, ['sourceId', 'sourceType', 'evidence', 'explanation']) && typeof evidence.sourceId === 'string' && /^[a-f0-9]{16}$/.test(evidence.sourceId) && (evidence.sourceType === 'relationship' || evidence.sourceType === 'node') && (evidence.evidence === 'confirmed' || evidence.evidence === 'inferred') && typeof evidence.explanation === 'string' && evidence.explanation.length <= 300));
}

function isImpactForArchitecture(impact: RepositoryImpactAnalysis, architecture: RepositoryArchitectureGraph): boolean {
  if (impact.snapshotKey !== architecture.snapshotKey) return false;
  const nodes = new Map(architecture.nodes.map((node) => [node.id, node]));
  const relationships = new Map(architecture.relationships.map((relationship) => [relationship.id, relationship]));
  if (!nodes.has(impact.selectedNodeId)) return false;
  if (!impact.impacts.every((item) => {
    const node = nodes.get(item.nodeId);
    if (!node || node.kind !== item.kind || node.label !== item.label) return false;
    if (item.evidence.filter((evidence) => evidence.sourceType === 'relationship').length !== item.depth) return false;
    if (!item.evidence.every((evidence) => evidence.sourceType === 'node' ? nodes.get(evidence.sourceId)?.confirmed === (evidence.evidence === 'confirmed') : relationships.get(evidence.sourceId)?.evidence === evidence.evidence)) return false;
    const inferred = item.evidence.filter((evidence) => evidence.evidence === 'inferred').length;
    return item.evidenceType === (inferred ? 'inferred' : 'confirmed') && item.confidence === (inferred === 0 ? 'high' : inferred === 1 ? 'medium' : 'low');
  })) return false;
  const expected = (kind: 'module' | 'entry' | 'test'): string[] => impact.impacts.filter((item) => item.kind === kind).map((item) => item.nodeId);
  const maximumDepth = impact.impacts.reduce((maximum, item) => Math.max(maximum, item.depth), 0);
  return impact.dependencyDepth === maximumDepth && sameStrings(impact.affectedModuleIds, expected('module')) && sameStrings(impact.affectedEntryPointIds, expected('entry')) && sameStrings(impact.affectedTestIds, expected('test'));
}

function isArchitecture(value: unknown): value is RepositoryArchitectureGraph {
  if (!isRecord(value) || !hasOnlyKeys(value, ['snapshotKey', 'state', 'nodes', 'relationships', 'cycles', 'disconnectedNodeIds', 'truncated'])) return false;
  if (typeof value.snapshotKey !== 'string' || !/^[a-f0-9]{24}$/.test(value.snapshotKey) || !['ready', 'partial', 'empty'].includes(String(value.state)) || typeof value.truncated !== 'boolean') return false;
  if (!Array.isArray(value.nodes) || value.nodes.length > 120 || !Array.isArray(value.relationships) || value.relationships.length > 200) return false;
  const ids = new Set<string>();
  if (!value.nodes.every((node) => {
    if (!isRecord(node) || !hasOnlyKeys(node, ['id', 'kind', 'label', 'location', 'confirmed']) || typeof node.id !== 'string' || !/^[a-f0-9]{16}$/.test(node.id) || ids.has(node.id)) return false;
    ids.add(node.id);
    return ['module', 'layer', 'entry', 'test', 'file'].includes(String(node.kind)) && typeof node.label === 'string' && node.label.length <= 300 && (node.location === undefined || typeof node.location === 'string' && node.location.length <= 300) && typeof node.confirmed === 'boolean';
  })) return false;
  const relationshipIds = new Set<string>();
  if (!value.relationships.every((edge) => {
    if (!isRecord(edge) || !hasOnlyKeys(edge, ['id', 'source', 'target', 'kind', 'evidence', 'explanation']) || typeof edge.id !== 'string' || !/^[a-f0-9]{16}$/.test(edge.id) || relationshipIds.has(edge.id)) return false;
    relationshipIds.add(edge.id);
    return typeof edge.source === 'string' && ids.has(edge.source) && typeof edge.target === 'string' && ids.has(edge.target) && ['contains', 'tests', 'depends_on', 'organizes'].includes(String(edge.kind)) && (edge.evidence === 'confirmed' || edge.evidence === 'inferred') && typeof edge.explanation === 'string' && edge.explanation.length <= 300;
  })) return false;
  if (!Array.isArray(value.cycles) || value.cycles.length > 20 || !value.cycles.every((cycle) => Array.isArray(cycle) && cycle.length <= 20 && cycle.every((id) => typeof id === 'string' && ids.has(id)))) return false;
  return Array.isArray(value.disconnectedNodeIds) && value.disconnectedNodeIds.length <= 120 && value.disconnectedNodeIds.every((id) => typeof id === 'string' && ids.has(id));
}

function isCodeReview(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyKeys(value, ['snapshotKey', 'scope', 'selectedFiles', 'findings'])) return false;
  if (typeof value.snapshotKey !== 'string' || value.snapshotKey.length !== 24 || !/^[a-f0-9]+$/.test(value.snapshotKey) || (value.scope !== 'repository' && value.scope !== 'selected_files')) return false;
  if (!Array.isArray(value.selectedFiles) || value.selectedFiles.length > 40 || !value.selectedFiles.every((file) => typeof file === 'string' && file.length <= 300)) return false;
  return Array.isArray(value.findings) && value.findings.length <= 100 && value.findings.every((finding) => isRecord(finding) &&
    hasOnlyKeys(finding, ['id', 'severity', 'category', 'location', 'explanation', 'recommendedAction']) && typeof finding.id === 'string' && /^[a-f0-9]{16}$/.test(finding.id) &&
    ['high', 'medium', 'low', 'info'].includes(String(finding.severity)) && ['duplication', 'large_module', 'dead_code', 'dependency_hotspot', 'security', 'maintainability'].includes(String(finding.category)) &&
    typeof finding.location === 'string' && finding.location.length <= 700 && typeof finding.explanation === 'string' && finding.explanation.length <= 500 && typeof finding.recommendedAction === 'string' && finding.recommendedAction.length <= 500);
}

function isRepositoryIntelligence(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyKeys(value, ['workspaceId', 'state', 'generatedAt', 'languages', 'frameworks', 'projectLayers', 'confirmedFiles', 'likelyModules', 'entryPoints', 'tests', 'contextQuality', 'diagnostics', 'insights'])) return false;
  const lists = ['languages', 'frameworks', 'projectLayers', 'confirmedFiles', 'likelyModules', 'entryPoints', 'tests', 'diagnostics'];
  if (typeof value.workspaceId !== 'string' || value.workspaceId.length > 160 || typeof value.generatedAt !== 'string' || Number.isNaN(Date.parse(value.generatedAt))) return false;
  if (!['loading', 'ready', 'partial', 'empty', 'stale', 'failed'].includes(String(value.state)) || !['complete', 'partial', 'empty', 'failed'].includes(String(value.contextQuality))) return false;
  if (!lists.every((key) => Array.isArray(value[key]) && (value[key] as unknown[]).length <= 40 && (value[key] as unknown[]).every((item) => typeof item === 'string' && item.length <= 300))) return false;
  return Array.isArray(value.insights) && value.insights.length <= 80 && value.insights.every((item) =>
    isRecord(item) && hasOnlyKeys(item, ['path', 'kind', 'explanation']) && typeof item.path === 'string' && item.path.length <= 300 &&
    ['file', 'module', 'entry', 'test'].includes(String(item.kind)) && typeof item.explanation === 'string' && item.explanation.length <= 300
  );
}

function isMissionHistory(value: unknown): boolean {
  return Array.isArray(value) && value.length <= 50 && value.every((item) =>
    isRecord(item) && hasOnlyKeys(item, ['missionId', 'title', 'outcome', 'startedAt', 'completedAt', 'durationMs', 'stepSummary', 'diagnostics']) &&
    typeof item.missionId === 'string' && item.missionId.length <= 100 &&
    typeof item.title === 'string' && item.title.length <= 160 &&
    (item.outcome === 'completed' || item.outcome === 'failed') &&
    typeof item.startedAt === 'string' && !Number.isNaN(Date.parse(item.startedAt)) &&
    typeof item.completedAt === 'string' && !Number.isNaN(Date.parse(item.completedAt)) &&
    typeof item.durationMs === 'number' && Number.isFinite(item.durationMs) && item.durationMs >= 0 &&
    typeof item.stepSummary === 'string' && item.stepSummary.length <= 500 && Array.isArray(item.diagnostics) &&
    item.diagnostics.length <= 20 && item.diagnostics.every((diagnostic) => typeof diagnostic === 'string' && diagnostic.length <= 500)
  );
}

function isExecutionEvents(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > 100) return false;
  const phases = ['analyzing', 'proposing', 'applying', 'verifying', 'completed'];
  let previousTime = -Infinity;
  let previousPhase: number | undefined;
  let previousSequence: number | undefined;
  let previousStepId: string | undefined;
  let terminal = false;
  return value.every((item, index) => {
    if (!isRecord(item) || !hasOnlyKeys(item, ['id', 'sequence', 'stepId', 'timestamp', 'phase', 'status', 'details'])) return false;
    if (typeof item.id !== 'string' || !Number.isSafeInteger(item.sequence) || (previousSequence !== undefined && item.sequence !== previousSequence + 1) || typeof item.stepId !== 'string' || typeof item.timestamp !== 'string') return false;
    previousSequence = item.sequence as number;
    const time = Date.parse(item.timestamp);
    if (Number.isNaN(time) || time < previousTime || typeof item.details !== 'string' || item.details.length === 0 || item.details.length > 200 || /[\r\n]/.test(item.details)) return false;
    previousTime = time;
    if (previousStepId !== undefined && item.stepId !== previousStepId) {
      if (!terminal || item.phase !== 'analyzing') return false;
      previousPhase = undefined;
      terminal = false;
    } else if (terminal) return false;
    if (item.phase === 'failed') {
      terminal = item.status === 'failed';
      previousStepId = item.stepId;
      return terminal;
    }
    const phase = phases.indexOf(String(item.phase));
    if ((previousPhase !== undefined && phase !== previousPhase + 1) || item.status !== (item.phase === 'completed' ? 'completed' : 'active')) return false;
    previousPhase = phase;
    previousStepId = item.stepId;
    terminal = item.phase === 'completed';
    return true;
  });
}

export function isMission(value: unknown): value is import('../planner/MissionAnalysis').PlannedMission {
  if (!isRecord(value) || !hasOnlyKeys(value, ['id', 'title', 'objective', 'missionType', 'findings', 'createdAt', 'updatedAt', 'status', 'steps', 'currentStepId', 'metadata', 'analysis'])) return false;
  if (value.missionType !== undefined && !['analysis', 'execution'].includes(String(value.missionType))) return false;
  if (value.findings !== undefined && (!isRecord(value.findings) || typeof value.findings.summary !== 'string' || value.findings.summary.length > 500 || !Array.isArray(value.findings.findings) || value.findings.findings.length > 50)) return false;
  if (![value.id, value.title, value.objective, value.createdAt, value.updatedAt].every((item) => typeof item === 'string')) return false;
  if (typeof value.status !== 'string' || !MISSION_STATUSES.has(value.status) || !Array.isArray(value.steps) || value.steps.length > 100 || !value.steps.every(isStep)) return false;
  if (value.currentStepId !== null && typeof value.currentStepId !== 'string') return false;
  if (!isRecord(value.metadata) || !isRecord(value.analysis)) return false;
  const analysis = value.analysis;
  return hasOnlyKeys(analysis, ['missionType', 'complexity', 'risk', 'estimatedStepCount', 'planningConfidence', 'executionReady', 'notReadyReason', 'repositoryAware', 'workspaceIdentity', 'projectLayers', 'languages', 'frameworks', 'buildTools', 'testFrameworks', 'confirmedFiles', 'likelyModules', 'inferredAreas', 'repositoryImpact', 'contextQuality', 'contextTruncated', 'executionReadinessReasonCode']) &&
    typeof analysis.missionType === 'string' && MISSION_TYPES.has(analysis.missionType) && typeof analysis.complexity === 'string' && COMPLEXITIES.has(analysis.complexity) &&
    typeof analysis.risk === 'string' && RISKS.has(analysis.risk) && Number.isSafeInteger(analysis.estimatedStepCount) &&
    typeof analysis.planningConfidence === 'number' && typeof analysis.executionReady === 'boolean' &&
    (analysis.notReadyReason === null || typeof analysis.notReadyReason === 'string') &&
    optionalBoolean(analysis.repositoryAware) && optionalString(analysis.workspaceIdentity) &&
    ['projectLayers', 'languages', 'frameworks', 'buildTools', 'testFrameworks', 'confirmedFiles', 'likelyModules', 'inferredAreas'].every((key) => optionalStringArray(analysis[key])) &&
    optionalString(analysis.repositoryImpact) && optionalString(analysis.contextQuality) && optionalBoolean(analysis.contextTruncated) && optionalString(analysis.executionReadinessReasonCode);
}

function isStep(value: unknown): boolean {
  return isRecord(value) && hasOnlyKeys(value, ['id', 'title', 'description', 'status', 'order', 'dependsOn', 'startedAt', 'completedAt', 'failureReason', 'metadata']) &&
    typeof value.id === 'string' && typeof value.title === 'string' && typeof value.description === 'string' &&
    typeof value.status === 'string' && STEP_STATUSES.has(value.status) && Number.isSafeInteger(value.order) &&
    Array.isArray(value.dependsOn) && value.dependsOn.every((item) => typeof item === 'string') &&
    (value.startedAt === null || typeof value.startedAt === 'string') && (value.completedAt === null || typeof value.completedAt === 'string') &&
    (value.failureReason === null || typeof value.failureReason === 'string') && isRecord(value.metadata);
}

export function isReview(value: unknown): value is import('../review/domain/MissionReview').MissionReview {
  return isRecord(value) && hasOnlyKeys(value, ['missionId', 'blockers', 'warnings', 'missingContext', 'estimatedAffectedFileCount', 'executionReady', 'approvalRequired', 'status']) &&
    typeof value.missionId === 'string' && Array.isArray(value.blockers) && value.blockers.every((item) => isReviewItem(item, BLOCKER_CODES)) &&
    Array.isArray(value.warnings) && value.warnings.every((item) => isReviewItem(item, WARNING_CODES)) && Array.isArray(value.missingContext) &&
    value.missingContext.every((item) => typeof item === 'string') && Number.isSafeInteger(value.estimatedAffectedFileCount) &&
    typeof value.executionReady === 'boolean' && typeof value.approvalRequired === 'boolean' &&
    typeof value.status === 'string' && REVIEW_STATUSES.has(value.status);
}

function isReviewItem(value: unknown, codes: ReadonlySet<string>): boolean {
  return isRecord(value) && hasOnlyKeys(value, ['code', 'message']) && typeof value.code === 'string' && codes.has(value.code) && typeof value.message === 'string';
}

function isStepResults(value: unknown): boolean {
  if (!isRecord(value) || Object.keys(value).length > 100) return false;
  return Object.values(value).every((result) => isRecord(result) &&
    hasOnlyKeys(result, ['status', 'startedAt', 'completedAt', 'durationMs', 'summary', 'diagnostics', 'outputs', 'error']) &&
    (result.status === 'completed' || result.status === 'failed') && typeof result.startedAt === 'string' &&
    typeof result.completedAt === 'string' && typeof result.durationMs === 'number' && result.durationMs >= 0 &&
    typeof result.summary === 'string' && result.summary.length <= 500 && Array.isArray(result.diagnostics) && result.diagnostics.length <= 20 && result.diagnostics.every((item) => typeof item === 'string' && item.length <= 500) &&
    isRecord(result.outputs) && Object.keys(result.outputs).length <= 20 && (result.error === null || typeof result.error === 'string' && result.error.length <= 500));
}

function isMissionWorkspace(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyKeys(value, ['modelVersion', 'approvalState', 'executionState', 'actions', 'historyOpen', 'deferred', 'finalResult'])) return false;
  if (value.modelVersion !== 1 || !['not_reviewed', 'awaiting_approval', 'approved', 'rejected', 'blocked'].includes(String(value.approvalState)) ||
    !['idle', 'ready', 'running', 'paused', 'completed', 'failed', 'cancelled', 'deferred'].includes(String(value.executionState)) || typeof value.historyOpen !== 'boolean' || typeof value.deferred !== 'boolean') return false;
  const actionNames = ['approve', 'reject', 'start', 'pause', 'resume', 'cancel', 'retry', 'open_history'];
  const actions = value.actions;
  if (!isRecord(actions) || !hasOnlyKeys(actions, actionNames) || !actionNames.every((name) => {
    const state = actions[name];
    return isRecord(state) && hasOnlyKeys(state, ['enabled', 'reason']) && typeof state.enabled === 'boolean' && typeof state.reason === 'string' && state.reason.length <= 200;
  })) return false;
  if (value.finalResult === undefined) return true;
  const result = value.finalResult;
  return isRecord(result) && hasOnlyKeys(result, ['status', 'summary', 'durationMs', 'diagnostics', 'details']) &&
    (result.status === 'completed' || result.status === 'failed') && typeof result.summary === 'string' && result.summary.length <= 500 &&
    typeof result.durationMs === 'number' && Number.isFinite(result.durationMs) && result.durationMs >= 0 &&
    Array.isArray(result.diagnostics) && result.diagnostics.length <= 20 && result.diagnostics.every((item) => typeof item === 'string' && item.length <= 500) &&
    Array.isArray(result.details) && result.details.length <= 20 && result.details.every((item) => typeof item === 'string' && item.length <= 100);
}

function isEngineeringMemory(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyKeys(value, ['repositoryId', 'repositoryFingerprint', 'entries', 'category', 'keyword']) || !validMemoryRepository(value.repositoryId, value.repositoryFingerprint)) return false;
  if (value.category !== undefined && !['architecture_decision', 'mission_outcome', 'review_decision', 'recurring_finding', 'preference'].includes(String(value.category))) return false;
  if (value.keyword !== undefined && (typeof value.keyword !== 'string' || value.keyword.length > 100 || /[\r\n\t]/.test(value.keyword))) return false;
  return Array.isArray(value.entries) && value.entries.length <= 100 && value.entries.every((entry) => isRecord(entry) &&
    hasOnlyKeys(entry, ['id', 'version', 'timestamp', 'repositoryId', 'repositoryFingerprint', 'category', 'confidence', 'evidence', 'source', 'summary', 'why', 'state']) &&
    typeof entry.id === 'string' && /^[a-f0-9]{24}$/.test(entry.id) && entry.version === 1 && typeof entry.timestamp === 'string' && !Number.isNaN(Date.parse(entry.timestamp)) &&
    entry.repositoryId === value.repositoryId && entry.repositoryFingerprint && typeof entry.repositoryFingerprint === 'string' && /^[a-f0-9]{24}$/.test(entry.repositoryFingerprint) &&
    ['architecture_decision', 'mission_outcome', 'review_decision', 'recurring_finding', 'preference'].includes(String(entry.category)) && ['high', 'medium', 'low'].includes(String(entry.confidence)) &&
    Array.isArray(entry.evidence) && entry.evidence.length <= 8 && entry.evidence.every((item) => typeof item === 'string' && item.length <= 300) &&
    ['repository_intelligence', 'mission_history', 'mission_review', 'code_review', 'user_preference'].includes(String(entry.source)) && typeof entry.summary === 'string' && entry.summary.length <= 500 &&
    typeof entry.why === 'string' && entry.why.length <= 500 && ['active', 'stale', 'archived'].includes(String(entry.state)));
}

function isRepositorySearch(value: unknown): value is { repositoryId: string; repositoryFingerprint: string } {
  if (!isRecord(value) || !hasOnlyKeys(value, ['modelVersion', 'repositoryId', 'repositoryFingerprint', 'query', 'category', 'results', 'selectedResultId']) || value.modelVersion !== 1 || !validMemoryRepository(value.repositoryId, value.repositoryFingerprint)) return false;
  const categories = ['module', 'file', 'layer', 'entry', 'test', 'review', 'memory', 'history'];
  if (typeof value.query !== 'string' || value.query.length > 100 || /[\r\n\t]/.test(value.query) || value.category !== undefined && !categories.includes(String(value.category)) || value.selectedResultId !== undefined && (typeof value.selectedResultId !== 'string' || !/^[a-f0-9]{24}$/.test(value.selectedResultId))) return false;
  const ids = new Set<string>();
  if (!Array.isArray(value.results) || value.results.length > 50 || !value.results.every((result) => {
    if (!isRecord(result) || !hasOnlyKeys(result, ['id', 'category', 'title', 'context', 'source', 'evidence', 'navigation']) || typeof result.id !== 'string' || !/^[a-f0-9]{24}$/.test(result.id) || ids.has(result.id)) return false;
    ids.add(result.id);
    return categories.includes(String(result.category)) && typeof result.title === 'string' && result.title.length <= 160 && typeof result.context === 'string' && result.context.length <= 300 &&
      ['repository_intelligence', 'architecture', 'code_review', 'engineering_memory', 'mission_history'].includes(String(result.source)) && ['confirmed', 'inferred', 'high', 'medium', 'low'].includes(String(result.evidence)) &&
      ['open_file', 'select_architecture', 'select_review', 'select_memory', 'select_history'].includes(String(result.navigation));
  })) return false;
  return value.selectedResultId === undefined || ids.has(value.selectedResultId as string);
}

function isJarvisSettings(value: unknown): boolean {
  return isRecord(value) && hasOnlyKeys(value, ['modelVersion', 'reducedMotion', 'compactInterface', 'defaultRepositorySearchCategory', 'automaticRepositoryRefresh', 'maximumVisibleActivityEntries', 'maximumVisibleSearchResults']) && value.modelVersion === 1 &&
    typeof value.reducedMotion === 'boolean' && typeof value.compactInterface === 'boolean' && typeof value.automaticRepositoryRefresh === 'boolean' &&
    ['all', 'module', 'file', 'layer', 'entry', 'test', 'review', 'memory', 'history'].includes(String(value.defaultRepositorySearchCategory)) &&
    Number.isSafeInteger(value.maximumVisibleActivityEntries) && (value.maximumVisibleActivityEntries as number) >= 5 && (value.maximumVisibleActivityEntries as number) <= 100 &&
    Number.isSafeInteger(value.maximumVisibleSearchResults) && (value.maximumVisibleSearchResults as number) >= 5 && (value.maximumVisibleSearchResults as number) <= 50;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): boolean { return value === undefined || typeof value === 'string'; }
function optionalBoolean(value: unknown): boolean { return value === undefined || typeof value === 'boolean'; }
function optionalStringArray(value: unknown): boolean { return value === undefined || (Array.isArray(value) && value.every((item) => typeof item === 'string')); }
function validRevision(value: unknown): boolean { return Number.isSafeInteger(value) && (value as number) >= 0; }
function validMemoryRepository(repositoryId: unknown, fingerprint: unknown): boolean { return typeof repositoryId === 'string' && /^[a-f0-9]{24}$/.test(repositoryId) && typeof fingerprint === 'string' && /^[a-f0-9]{24}$/.test(fingerprint); }
function sameStrings(left: readonly string[], right: readonly string[]): boolean { return left.length === right.length && left.every((value, index) => value === right[index]); }

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}
