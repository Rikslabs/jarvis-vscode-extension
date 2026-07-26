import type { PlannedMission } from '../planner/MissionAnalysis';
import { MissionStatus, MissionStepStatus } from '../planner/domain/Mission';
import { MissionStateMachine } from '../planner/domain/MissionStateMachine';
import type { MissionStepResult } from '../execution/domain/MissionStepResult';
import type { MissionExecutionContext } from '../execution/MissionStepExecutor';
import { MissionExecutionEngine } from '../execution/MissionExecutionEngine';
import { MissionReviewService } from '../review/MissionReviewService';
import type { ApprovedMission, MissionReview } from '../review/domain/MissionReview';
import type { MissionTimelineViewModel, MissionTimelineAction } from './mission/MissionTimeline';
import type { MissionTimelineExecutionEvent } from './mission/MissionTimeline';
import type { EngineeringExecutionEventSignal } from '../execution/EngineeringExecutor';
import type { MissionHistoryRecord, MissionHistoryRepository } from '../services/MissionHistoryRepository';
import type { MissionTimelineHost } from './MissionTimelinePublisher';
import type { CodeReviewResult, RepositoryArchitectureGraph, RepositoryImpactAnalysis, RepositoryIntelligenceSnapshot } from '../services/RepositoryIntelligenceService';
import { createMissionWorkspaceModel } from './MissionWorkspace';
import type { MissionWorkspaceAction } from './MissionWorkspace';
import { MISSION_WORKSPACE_DIAGNOSTIC_LIMIT, MISSION_WORKSPACE_STEP_LIMIT } from './MissionWorkspace';
import type { EngineeringMemoryCategory, EngineeringMemoryStore } from '../services/EngineeringMemoryRepository';
import type { RepositorySearchModel, RepositorySearchSources } from '../services/RepositorySearchService';
import type { JarvisSettingsModel } from '../services/JarvisSettingsService';
import {
  MISSION_RECOVERY_ATTEMPT_LIMIT,
  MISSION_RECOVERY_EVENT_LIMIT,
  type MissionRecoveryCheckpoint,
  type MissionRecoveryProjection,
  type MissionRecoveryReadResult,
  type MissionRecoveryStore,
} from '../services/MissionRecoveryRepository';

export interface MissionActionRequest {
  readonly action: Exclude<MissionTimelineAction, 'refresh_repository'>;
  readonly revision: number;
}

export interface MissionExecutionLease {
  readonly context: MissionExecutionContext;
  dispose?(): void;
}

export interface MissionExecutionLeaseFactory {
  create(mission: PlannedMission): MissionExecutionLease;
  canCreate?(mission: PlannedMission): boolean;
}

export type EngineeringMemoryRequest = {
  readonly revision: number;
  readonly repositoryId: string;
  readonly repositoryFingerprint: string;
} & ({ readonly type: 'search'; readonly category?: EngineeringMemoryCategory; readonly keyword: string } |
  { readonly type: 'state'; readonly id: string; readonly state: 'active' | 'archived' } |
  { readonly type: 'save'; readonly category: 'architecture_decision' | 'preference'; readonly summary: string });

export const EXECUTION_EVENT_RETENTION_LIMIT = 100;
const PHASE_ORDER = ['analyzing', 'proposing', 'applying', 'verifying', 'completed'] as const;

export class MissionActionBridge {
  private model: MissionTimelineViewModel = { mission: null, availableActions: [] };
  private approved?: ApprovedMission;
  private publishedRevision = 0;
  private running = false;
  private deferredModel?: MissionTimelineViewModel;
  private readonly persistedMissionIds: Set<string>;
  private rejectedMissionId?: string;
  private historyOpen = false;
  private repositoryId?: string;
  private repositoryFingerprint?: string;
  private focusRequestId = 0;
  private recoveryRead: MissionRecoveryReadResult;
  private workspaceValid = true;
  private activeLease?: MissionExecutionLease;
  private readonly recoveryEnabled: boolean;
  private recoveredExecutionAvailable = true;

  constructor(
    private readonly host: MissionTimelineHost,
    private readonly reviewer: MissionReviewService,
    private readonly engine: MissionExecutionEngine,
    private readonly executionLeases: MissionExecutionLeaseFactory,
    private readonly history: MissionHistoryRepository = EMPTY_HISTORY_REPOSITORY,
    private readonly lifecycle: MissionStateMachine = new MissionStateMachine(),
    private readonly memory: EngineeringMemoryStore = EMPTY_MEMORY_STORE,
    private readonly recovery: MissionRecoveryStore = EMPTY_RECOVERY_STORE
  ) {
    this.persistedMissionIds = new Set(this.history.list().map((record) => record.missionId));
    this.recoveryEnabled = this.recovery !== EMPTY_RECOVERY_STORE;
    this.recoveryRead = this.recovery.read();
    this.model = { ...this.model, recovery: initialRecoveryProjection(this.recoveryRead) };
  }

  publishAuthoritative(model: MissionTimelineViewModel): void {
    if (this.running) {
      this.deferredModel = model;
      return;
    }
    this.acceptAuthoritative(model);
    this.publish();
  }

  showMissionTimeline(model: MissionTimelineViewModel): number {
    this.publishAuthoritative(model);
    return this.publishedRevision;
  }

  publishRepositoryIntelligence(snapshot: RepositoryIntelligenceSnapshot, architecture?: RepositoryArchitectureGraph): void {
    const changedWorkspace = this.repositoryId !== undefined && this.repositoryId !== snapshot.workspaceId;
    this.repositoryId = snapshot.workspaceId;
    this.repositoryFingerprint = architecture?.snapshotKey;
    this.workspaceValid = true;
    this.model = {
      ...this.model,
      ...(changedWorkspace ? { codeReview: undefined, impactAnalysis: undefined, executionEvents: undefined } : {}),
      repositoryIntelligence: snapshot,
      architecture,
      repositorySearch: undefined,
      engineeringMemory: architecture ? { repositoryId: snapshot.workspaceId, repositoryFingerprint: architecture.snapshotKey, entries: this.memory.list(snapshot.workspaceId) } : undefined,
      recovery: architecture ? recoveryProjection(this.recoveryRead, snapshot.workspaceId, architecture.snapshotKey) : this.model.recovery,
    };
    this.publish();
    if (architecture && this.approved && !this.running) void this.saveRecoveryCheckpoint('ready');
    if (architecture) void this.memory.synchronize(snapshot, architecture).then((entries) => {
      if (this.repositoryId !== snapshot.workspaceId || this.repositoryFingerprint !== architecture.snapshotKey) return;
      this.model = { ...this.model, engineeringMemory: { repositoryId: snapshot.workspaceId, repositoryFingerprint: architecture.snapshotKey, entries } };
      this.publish();
    }).catch(() => undefined);
  }

  publishCodeReview(review: CodeReviewResult | undefined): void {
    this.model = { ...this.model, codeReview: review };
    this.publish();
    if (review && this.repositoryId && this.repositoryFingerprint === review.snapshotKey) {
      const repositoryId = this.repositoryId;
      void Promise.all(review.findings.map((finding) => this.memory.observeFinding(repositoryId, review.snapshotKey, finding))).then(() => {
        if (this.repositoryId !== repositoryId || this.repositoryFingerprint !== review.snapshotKey) return;
        this.model = { ...this.model, engineeringMemory: { repositoryId, repositoryFingerprint: review.snapshotKey, entries: this.memory.list(repositoryId) } };
        this.publish();
      }).catch(() => undefined);
    }
  }

  async handleMemory(request: EngineeringMemoryRequest): Promise<void> {
    if (request.revision !== this.publishedRevision || request.repositoryId !== this.repositoryId || request.repositoryFingerprint !== this.repositoryFingerprint) {
      this.publish();
      return;
    }
    const entries = request.type === 'search'
      ? this.memory.search({ repositoryId: request.repositoryId, category: request.category, keyword: request.keyword, includeArchived: true })
      : request.type === 'state'
        ? await this.memory.setState(request.repositoryId, request.repositoryFingerprint, request.id, request.state)
        : await this.memory.save({ repositoryId: request.repositoryId, repositoryFingerprint: request.repositoryFingerprint, category: request.category, confidence: 'high', evidence: ['Explicit user-authored engineering memory.'], source: 'user_preference', summary: request.summary, why: 'Retained because the user explicitly asked JARVIS to remember this engineering guidance.', stableKey: `user:${request.category}:${request.summary}` });
    this.model = { ...this.model, engineeringMemory: { repositoryId: request.repositoryId, repositoryFingerprint: request.repositoryFingerprint, entries, ...(request.type === 'search' ? { category: request.category, keyword: request.keyword } : {}) } };
    this.publish();
  }

  publishImpactAnalysis(impact: RepositoryImpactAnalysis | undefined): void {
    this.model = { ...this.model, impactAnalysis: impact };
    this.publish();
  }

  getRepositorySearchSources(): RepositorySearchSources | undefined {
    if (!this.model.repositoryIntelligence || !this.model.architecture || this.model.repositoryIntelligence.workspaceId !== this.repositoryId || this.model.architecture.snapshotKey !== this.repositoryFingerprint) return undefined;
    return {
      intelligence: this.model.repositoryIntelligence,
      architecture: this.model.architecture,
      review: this.model.codeReview,
      memories: this.memory.list(this.repositoryId!),
      history: this.history.list(),
    };
  }

  publishRepositorySearch(repositorySearch: RepositorySearchModel): void {
    if (repositorySearch.repositoryId !== this.repositoryId || repositorySearch.repositoryFingerprint !== this.repositoryFingerprint) return;
    this.model = { ...this.model, repositorySearch };
    this.publish();
  }

  publishSettings(settings: JarvisSettingsModel): void {
    this.model = { ...this.model, settings };
    this.publish();
  }

  focus(target: 'mission_workspace' | 'repository_search' | 'mission_history' | 'engineering_memory'): void {
    if (target === 'mission_history') this.historyOpen = true;
    this.model = { ...this.model, focusRequest: { target, requestId: ++this.focusRequestId } };
    this.publish();
  }

  workspaceTransition(): void {
    this.workspaceValid = false;
    this.recoveredExecutionAvailable = false;
    this.disposeActiveLease();
    this.approved = undefined;
    this.repositoryId = undefined;
    this.repositoryFingerprint = undefined;
    this.model = {
      ...this.model,
      repositoryIntelligence: undefined,
      architecture: undefined,
      codeReview: undefined,
      impactAnalysis: undefined,
      repositorySearch: undefined,
      engineeringMemory: undefined,
      actionFeedback: { kind: 'blocked', message: 'Workspace changed. Active work was safely detached.' },
      recovery: initialRecoveryProjection(this.recoveryRead),
    };
    this.publish();
  }

  reviewRecovery(): void {
    this.focus('mission_workspace');
  }

  async confirmRecovery(): Promise<boolean> {
    if (this.running || this.recoveryRead.kind !== 'valid' || !this.repositoryId || !this.repositoryFingerprint) return false;
    const checkpoint = this.recoveryRead.checkpoint;
    if (this.approved?.mission.id === checkpoint.missionId) return true;
    if (checkpoint.phase !== 'ready' || checkpoint.repositoryId !== this.repositoryId ||
      checkpoint.repositoryFingerprint !== this.repositoryFingerprint ||
      checkpoint.recoveryAttempts >= MISSION_RECOVERY_ATTEMPT_LIMIT) return false;
    const restored = { ...checkpoint, recoveryAttempts: checkpoint.recoveryAttempts + 1 };
    try {
      await this.recovery.save(restored);
    } catch {
      this.model = { ...this.model, recovery: unavailableRecoveryProjection() };
      this.publish();
      return false;
    }
    this.recoveryRead = { kind: 'valid', checkpoint: restored };
    this.approved = { mission: restored.mission, review: restored.review, explicitlyApproved: true };
    this.recoveredExecutionAvailable = this.executionLeases.canCreate?.(restored.mission) ?? true;
    this.model = {
      ...this.model,
      mission: restored.mission,
      review: restored.review,
      approved: true,
      stepResults: restored.stepResults,
      executionEvents: restored.events,
      availableActions: this.recoveredExecutionAvailable && isPendingCurrentStep(restored.mission) ? ['execute_next'] : [],
      recovery: healthyRecoveryProjection('Recovery confirmed. Execution remains paused until you explicitly start the next step.'),
      actionFeedback: { kind: 'success', message: 'Recoverable mission restored. No execution was started.' },
    };
    this.publish();
    return true;
  }

  async abandonRecovery(): Promise<boolean> {
    if (this.running || this.recoveryRead.kind === 'none') return false;
    try {
      await this.recovery.clear();
    } catch {
      this.model = { ...this.model, recovery: unavailableRecoveryProjection() };
      this.publish();
      return false;
    }
    this.recoveryRead = { kind: 'none' };
    this.model = {
      ...this.model,
      recovery: healthyRecoveryProjection('Interrupted work was abandoned.'),
      actionFeedback: { kind: 'success', message: 'Recovery state abandoned.' },
    };
    this.publish();
    return true;
  }

  async clearInvalidRecovery(): Promise<boolean> {
    if (this.running || this.recoveryRead.kind !== 'invalid') return false;
    return this.abandonRecovery();
  }

  async handle(request: MissionActionRequest): Promise<void> {
    if (this.running) return;
    const action = request.action === 'execute_next' ? 'start' : request.action;
    const workspace = createMissionWorkspaceModel(this.model, this.workspaceOptions());
    const legacyAllowed = (request.action === 'execute_next' || request.action === 'approve') && this.model.availableActions?.includes(request.action);
    if (request.revision !== this.publishedRevision || (!legacyAllowed && !workspace.actions[action as MissionWorkspaceAction]?.enabled)) {
      this.publish();
      return;
    }
    this.running = true;
    if (action === 'start') {
      this.model = { ...this.model, actionRunning: true, availableActions: [] };
      this.publish();
    }
    try {
      if (action === 'approve') await this.approve();
      else if (action === 'reject') await this.reject();
      else if (action === 'start') await this.executeNext();
      else if (action === 'pause') this.transition(MissionStatus.Paused, 'Mission paused.');
      else if (action === 'resume') this.transition(MissionStatus.Running, 'Mission resumed.');
      else if (action === 'cancel') {
        this.transition(MissionStatus.Cancelled, 'Mission cancelled.');
        await this.clearRecoveryAfterExecution();
      }
      else if (action === 'open_history') this.historyOpen = true;
    } catch (cause) {
      const blocked = isBlocked(cause);
      this.model = {
        ...this.model,
        actionFeedback: {
          kind: blocked ? 'blocked' : 'failure',
          message: blocked && cause instanceof Error
            ? sanitizeRecoveryText(cause.message, 300)
            : 'Mission action failed safely. No automatic continuation was attempted.',
        },
      };
    } finally {
      this.running = false;
      this.reconcileDeferred();
      this.model = { ...this.model, actionRunning: false };
      this.publish();
    }
  }

  private async approve(): Promise<void> {
    const mission = this.requireMission();
    const review = this.reviewer.review(mission);
    this.model = { ...this.model, review };
    this.approved = this.reviewer.approve(mission, true);
    this.recoveredExecutionAvailable = true;
    this.rejectedMissionId = undefined;
    this.model = {
      ...this.model,
      review,
      approved: true,
      availableActions: mission.currentStepId ? ['execute_next'] : [],
      actionFeedback: { kind: 'success', message: 'Mission approved.' },
    };
    await this.saveRecoveryCheckpoint('ready');
    await this.rememberReviewDecision(mission.id, 'accepted');
  }

  private async reject(): Promise<void> {
    const mission = this.requireMission();
    this.approved = undefined;
    this.rejectedMissionId = mission.id;
    this.model = { ...this.model, approved: false, availableActions: [], actionFeedback: { kind: 'blocked', message: 'Mission approval rejected.' } };
    await this.rememberReviewDecision(mission.id, 'rejected');
  }

  private transition(status: MissionStatus, message: string): void {
    const mission = this.lifecycle.transitionMission(this.requireMission(), status) as PlannedMission;
    this.model = { ...this.model, mission, availableActions: [], actionFeedback: { kind: 'success', message } };
    if (this.approved) this.approved = { ...this.approved, mission };
  }

  private async executeNext(): Promise<void> {
    const mission = this.requireMission();
    if (!this.approved) throw new Error('Mission is not approved.');
    if (this.recoveryEnabled && (!this.workspaceValid || !this.repositoryId || !this.repositoryFingerprint)) {
      throw new Error('Repository recovery identity is unavailable. Execution did not start.');
    }
    await this.saveRecoveryCheckpoint('executing');
    if (!this.workspaceValid) return;
    const executedStepId = mission.currentStepId!;
    const lease = this.executionLeases.create(mission);
    this.activeLease = lease;
    let result;
    try {
      result = await this.engine.executeOne(this.approved, mission, lease.context);
    } finally {
      if (this.activeLease === lease) this.disposeActiveLease();
    }
    if (!this.workspaceValid) return;
    const stepResults: Readonly<Record<string, MissionStepResult>> = {
      ...(this.model.stepResults ?? {}),
      [executedStepId]: sanitizeStepResult(result.stepResult),
    };
    this.model = {
      ...this.model,
      mission: result.mission,
      stepResults,
      availableActions: result.mission.currentStepId && result.stepResult.status === 'completed' ? ['execute_next'] : [],
      actionFeedback: {
        kind: result.stepResult.status === 'completed' ? 'success' : 'failure',
        message: result.stepResult.error ?? result.stepResult.summary,
      },
    };
    await this.persistTerminalMission(result.mission, sanitizeStepResult(result.stepResult));
    this.approved = { ...this.approved, mission: result.mission };
    if (result.mission.status === MissionStatus.Completed || result.stepResult.status === 'failed') await this.clearRecoveryAfterExecution();
    else await this.saveRecoveryCheckpoint('ready');
  }

  private acceptAuthoritative(model: MissionTimelineViewModel): void {
    if (model.mission?.id !== this.model.mission?.id) {
      this.approved = undefined;
      this.rejectedMissionId = undefined;
      this.recoveredExecutionAvailable = true;
    }
    this.model = {
      ...model,
      stepResults: sanitizeStepResults(model.stepResults),
      repositoryIntelligence: model.repositoryIntelligence ?? this.model.repositoryIntelligence,
      codeReview: model.codeReview ?? this.model.codeReview,
      architecture: model.architecture ?? this.model.architecture,
      impactAnalysis: model.impactAnalysis ?? this.model.impactAnalysis,
      engineeringMemory: model.engineeringMemory ?? this.model.engineeringMemory,
      repositorySearch: model.repositorySearch ?? this.model.repositorySearch,
      settings: model.settings ?? this.model.settings,
      focusRequest: model.focusRequest ?? this.model.focusRequest,
      recovery: this.model.recovery,
      missionHistory: this.history.list(),
      approved: this.approved?.mission.id === model.mission?.id,
      availableActions: model.mission && model.review
        ? this.approved ? (isPendingCurrentStep(model.mission) ? ['execute_next'] : []) : ['approve']
        : [],
    };
  }

  private publish(): void {
    this.model = { ...this.model, workspace: createMissionWorkspaceModel(this.model, this.workspaceOptions()) };
    try {
      this.publishedRevision = this.host.showMissionTimeline(toPublishedModel(this.model));
    } catch {
      // Publication failure is isolated; the host-owned model and revision remain authoritative.
    }
  }

  private workspaceOptions(): { readonly rejected: boolean; readonly deferred: boolean; readonly historyOpen: boolean; readonly executionAvailable: boolean } {
    return {
      rejected: this.rejectedMissionId === this.model.mission?.id,
      deferred: Boolean(this.deferredModel),
      historyOpen: this.historyOpen,
      executionAvailable: this.recoveredExecutionAvailable,
    };
  }

  publishExecutionEvent(value: unknown): boolean {
    if (!this.running || !isExecutionSignal(value)) return false;
    const mission = this.model.mission;
    if (!mission || value.stepId !== mission.currentStepId) return false;
    const events = this.model.executionEvents ?? [];
    if (!isNextEvent(events.at(-1), value)) return false;
    const sequence = (events.at(-1)?.sequence ?? 0) + 1;
    const event: MissionTimelineExecutionEvent = {
      ...value,
      sequence,
      id: `${mission.id}:${value.stepId}:${sequence}`,
    };
    this.model = {
      ...this.model,
      executionEvents: retainExecutionEvents(events, event),
    };
    this.publish();
    return true;
  }

  private reconcileDeferred(): void {
    const deferred = this.deferredModel;
    if (!deferred) return;
    this.deferredModel = undefined;
    const actionModel = this.model;
    this.acceptAuthoritative(deferred);
    this.model = {
      ...this.model,
      stepResults: { ...(this.model.stepResults ?? {}), ...(actionModel.stepResults ?? {}) },
      actionFeedback: actionModel.actionFeedback,
      executionEvents: actionModel.executionEvents,
      actionRunning: actionModel.actionRunning,
      missionHistory: actionModel.missionHistory,
      engineeringMemory: actionModel.engineeringMemory,
      repositorySearch: actionModel.repositorySearch,
      settings: actionModel.settings,
      focusRequest: actionModel.focusRequest,
      recovery: actionModel.recovery,
    };
  }

  private requireMission(): PlannedMission {
    if (!this.model.mission) throw new Error('No authoritative mission is available.');
    return this.model.mission;
  }

  get currentRevision(): number { return this.publishedRevision; }

  /** Republish the current cached model to the host. Used when the webview is recreated or becomes visible. */
  republish(): void {
    this.publish();
  }

  dispose(): void {
    this.workspaceValid = false;
    this.approved = undefined;
    this.deferredModel = undefined;
    this.disposeActiveLease();
  }

  private async saveRecoveryCheckpoint(phase: 'ready' | 'executing'): Promise<void> {
    if (!this.recoveryEnabled) return;
    if (!this.approved || !this.repositoryId || !this.repositoryFingerprint) {
      if (phase === 'executing') throw new Error('A validated recovery checkpoint cannot be created. Execution did not start.');
      return;
    }
    const previousAttempts = this.recoveryRead.kind === 'valid' &&
      this.recoveryRead.checkpoint.missionId === this.approved.mission.id
      ? this.recoveryRead.checkpoint.recoveryAttempts : 0;
    const checkpoint: MissionRecoveryCheckpoint = {
      checkpointId: `${this.approved.mission.id}:${this.approved.mission.updatedAt}`,
      missionId: this.approved.mission.id,
      repositoryId: this.repositoryId,
      repositoryFingerprint: this.repositoryFingerprint,
      phase,
      savedAt: Math.max(0, Date.parse(this.approved.mission.updatedAt)),
      recoveryAttempts: previousAttempts,
      mission: toRecoveryMission(this.approved.mission),
      review: toRecoveryReview(this.approved.review),
      stepResults: toRecoveryStepResults(this.model.stepResults),
      events: (this.model.executionEvents ?? []).slice(-MISSION_RECOVERY_EVENT_LIMIT).map((event) => ({
        ...event,
        details: sanitizeRecoveryText(event.details, 200),
      })),
    };
    try {
      await this.recovery.save(checkpoint);
      this.recoveryRead = { kind: 'valid', checkpoint };
      this.model = { ...this.model, recovery: healthyRecoveryProjection('Recovery checkpoint is current.') };
    } catch {
      this.model = { ...this.model, recovery: unavailableRecoveryProjection() };
      if (phase === 'executing') throw new Error('Recovery checkpoint could not be persisted. Execution did not start.');
    }
  }

  private async clearRecoveryAfterExecution(): Promise<void> {
    try {
      await this.recovery.clear();
      this.recoveryRead = { kind: 'none' };
      this.model = { ...this.model, recovery: healthyRecoveryProjection('No interrupted work requires recovery.') };
    } catch {
      this.model = { ...this.model, recovery: unavailableRecoveryProjection() };
    }
  }

  private disposeActiveLease(): void {
    const lease = this.activeLease;
    this.activeLease = undefined;
    try { lease?.dispose?.(); } catch { /* Lease cleanup is best-effort and must not corrupt mission state. */ }
  }

  private async persistTerminalMission(mission: PlannedMission, result: MissionStepResult): Promise<void> {
    const outcome = mission.status === 'completed' ? 'completed'
      : result.status === 'failed' ? 'failed' : undefined;
    if (!outcome || this.persistedMissionIds.has(mission.id)) return;
    const record: MissionHistoryRecord = {
      missionId: mission.id,
      title: mission.title,
      outcome,
      startedAt: mission.createdAt,
      completedAt: result.completedAt,
      durationMs: Math.max(0, Date.parse(result.completedAt) - Date.parse(mission.createdAt)),
      stepSummary: result.summary,
      diagnostics: result.diagnostics,
    };
    try {
      const missionHistory = await this.history.save(record);
      this.persistedMissionIds.add(mission.id);
      this.model = { ...this.model, missionHistory };
      await this.remember({ category: 'mission_outcome', confidence: 'high', evidence: [`Mission ID: ${mission.id}`, `Outcome: ${outcome}`], source: 'mission_history', summary: `${mission.title}: ${result.summary}`, why: 'Retained from the canonical completed mission history.', stableKey: `mission:${mission.id}` });
    } catch {
      // Persistence failure must not change the completed execution result.
    }
  }

  private async rememberReviewDecision(missionId: string, decision: 'accepted' | 'rejected'): Promise<void> {
    await this.remember({ category: 'review_decision', confidence: 'high', evidence: [`Mission ID: ${missionId}`, `Decision: ${decision}`], source: 'mission_review', summary: `Mission review was ${decision}.`, why: 'Retained from an explicit host-validated approval decision.', stableKey: `review:${missionId}` });
  }

  private async remember(input: Omit<Parameters<EngineeringMemoryStore['save']>[0], 'repositoryId' | 'repositoryFingerprint'>): Promise<void> {
    if (!this.repositoryId || !this.repositoryFingerprint) return;
    try {
      const entries = await this.memory.save({ ...input, repositoryId: this.repositoryId, repositoryFingerprint: this.repositoryFingerprint });
      this.model = { ...this.model, engineeringMemory: { repositoryId: this.repositoryId, repositoryFingerprint: this.repositoryFingerprint, entries } };
    } catch {
      // Memory persistence must never alter mission review or execution behavior.
    }
  }
}

const EMPTY_HISTORY_REPOSITORY: MissionHistoryRepository = {
  list: () => [],
  save: async () => [],
};

const EMPTY_MEMORY_STORE: EngineeringMemoryStore = {
  list: () => [], search: () => [], save: async () => [], synchronize: async () => [], observeFinding: async () => undefined, setState: async () => [],
};

const EMPTY_RECOVERY_STORE: MissionRecoveryStore = {
  read: () => ({ kind: 'none' }),
  save: async () => undefined,
  clear: async () => undefined,
};

function initialRecoveryProjection(read: MissionRecoveryReadResult): MissionRecoveryProjection {
  if (read.kind === 'none') return healthyRecoveryProjection('No interrupted work requires recovery.');
  if (read.kind === 'valid') {
    return {
      modelVersion: 1,
      status: 'degraded',
      message: 'Stored recovery data is waiting for repository validation.',
      canConfirm: false,
      canAbandon: true,
      canClear: false,
    };
  }
  return read.reason === 'unavailable' ? unavailableRecoveryProjection() : {
    modelVersion: 1,
    status: 'degraded',
    message: 'Invalid recovery data was isolated. Other stored JARVIS data remains available.',
    canConfirm: false,
    canAbandon: false,
    canClear: true,
  };
}

function recoveryProjection(read: MissionRecoveryReadResult, repositoryId: string, repositoryFingerprint: string): MissionRecoveryProjection {
  if (read.kind !== 'valid') return initialRecoveryProjection(read);
  const checkpoint = read.checkpoint;
  if (checkpoint.repositoryId !== repositoryId || checkpoint.repositoryFingerprint !== repositoryFingerprint) {
    return {
      modelVersion: 1,
      status: 'degraded',
      message: 'Stored recovery data belongs to another repository and will not be restored.',
      canConfirm: false,
      canAbandon: true,
      canClear: false,
    };
  }
  const unsafe = checkpoint.phase === 'executing';
  return {
    modelVersion: 1,
    status: unsafe ? 'degraded' : 'recoverable',
    message: unsafe
      ? 'Execution was interrupted at an ambiguous point. It cannot be resumed and must be abandoned.'
      : 'Validated interrupted work is available for explicit recovery.',
    missionId: checkpoint.missionId,
    missionTitle: sanitizeText(checkpoint.mission.title, 200),
    savedAt: checkpoint.savedAt,
    canConfirm: !unsafe && checkpoint.recoveryAttempts < MISSION_RECOVERY_ATTEMPT_LIMIT,
    canAbandon: true,
    canClear: false,
  };
}

function healthyRecoveryProjection(message: string): MissionRecoveryProjection {
  return { modelVersion: 1, status: 'healthy', message, canConfirm: false, canAbandon: false, canClear: false };
}

function unavailableRecoveryProjection(): MissionRecoveryProjection {
  return {
    modelVersion: 1,
    status: 'unavailable',
    message: 'Recovery storage is unavailable. Execution remains disabled until recovery storage is available.',
    canConfirm: false,
    canAbandon: false,
    canClear: false,
  };
}

export function retainExecutionEvents(
  events: readonly MissionTimelineExecutionEvent[],
  event: MissionTimelineExecutionEvent
): readonly MissionTimelineExecutionEvent[] {
  return [...events, event].slice(-EXECUTION_EVENT_RETENTION_LIMIT);
}

function isExecutionSignal(value: unknown): value is EngineeringExecutionEventSignal {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const signal = value as Record<string, unknown>;
  if (!Object.keys(signal).every((key) => ['stepId', 'timestamp', 'phase', 'status', 'details'].includes(key)) || Object.keys(signal).length !== 5) return false;
  if (typeof signal.stepId !== 'string' || typeof signal.timestamp !== 'string' || Number.isNaN(Date.parse(signal.timestamp))) return false;
  if (typeof signal.phase !== 'string' || ![...PHASE_ORDER, 'failed'].includes(signal.phase as never)) return false;
  if (typeof signal.details !== 'string' || signal.details.length === 0 || signal.details.length > 200 || /[\r\n]/.test(signal.details)) return false;
  return signal.status === (signal.phase === 'completed' ? 'completed' : signal.phase === 'failed' ? 'failed' : 'active');
}

function isNextEvent(previous: MissionTimelineExecutionEvent | undefined, next: EngineeringExecutionEventSignal): boolean {
  if (!previous) return next.phase === 'analyzing';
  if (Date.parse(next.timestamp) < Date.parse(previous.timestamp)) return false;
  if (previous.status !== 'active') {
    return next.phase === 'analyzing' && next.stepId !== previous.stepId;
  }
  if (next.stepId !== previous.stepId) return false;
  if (next.phase === 'failed') return true;
  const previousIndex = PHASE_ORDER.indexOf(previous.phase as typeof PHASE_ORDER[number]);
  const nextIndex = PHASE_ORDER.indexOf(next.phase as typeof PHASE_ORDER[number]);
  return nextIndex === previousIndex + 1;
}

function isBlocked(cause: unknown): boolean {
  return cause instanceof Error && 'code' in cause &&
    ['MISSION_BLOCKED', 'DEPENDENCY_INCOMPLETE', 'CURRENT_STEP_MISSING'].includes(String((cause as { code: unknown }).code));
}

function isPendingCurrentStep(mission: PlannedMission): boolean {
  return mission.currentStepId !== null && mission.steps.some((step) =>
    step.id === mission.currentStepId && step.status === MissionStepStatus.Pending
  );
}

function toPublishedModel(model: MissionTimelineViewModel): MissionTimelineViewModel {
  const mission = model.mission;
  const steps = mission?.steps.slice(0, MISSION_WORKSPACE_STEP_LIMIT);
  const visibleIds = new Set(steps?.map((step) => step.id));
  const maximumActivity = model.settings?.maximumVisibleActivityEntries ?? EXECUTION_EVENT_RETENTION_LIMIT;
  const maximumSearch = model.settings?.maximumVisibleSearchResults ?? 50;
  const repositorySearch = model.repositorySearch && {
    ...model.repositorySearch,
    results: model.repositorySearch.results.slice(0, maximumSearch),
    selectedResultId: model.repositorySearch.results.slice(0, maximumSearch).some((item) => item.id === model.repositorySearch?.selectedResultId) ? model.repositorySearch.selectedResultId : undefined,
  };
  return {
    ...model,
    mission: mission ? { ...mission, steps: steps!, currentStepId: mission.currentStepId && visibleIds.has(mission.currentStepId) ? mission.currentStepId : null } : null,
    stepResults: sanitizeStepResults(model.stepResults),
    actionFeedback: model.actionFeedback && { ...model.actionFeedback, message: sanitizeText(model.actionFeedback.message, 500) },
    executionEvents: model.executionEvents?.slice(-maximumActivity),
    repositorySearch,
  };
}

function sanitizeStepResults(results: Readonly<Record<string, MissionStepResult>> | undefined): Readonly<Record<string, MissionStepResult>> | undefined {
  if (!results) return undefined;
  return Object.fromEntries(Object.entries(results).slice(0, MISSION_WORKSPACE_STEP_LIMIT).map(([stepId, result]) => [stepId, sanitizeStepResult(result)]));
}

function sanitizeStepResult(result: MissionStepResult): MissionStepResult {
  return {
    ...result,
    summary: sanitizeText(result.summary, 500),
    diagnostics: result.diagnostics.slice(0, MISSION_WORKSPACE_DIAGNOSTIC_LIMIT).map((item) => sanitizeText(item, 500)),
    outputs: {},
    error: result.error === null ? null : sanitizeText(result.error, 500),
  };
}

function sanitizeText(value: string, limit: number): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, limit);
}

function sanitizeRecoveryText(value: string, limit: number): string {
  return sanitizeText(value, limit)
    .replace(/[A-Za-z]:[\\/][^\s]+/g, '[workspace item]')
    .replace(/(?:^|\s)\/(?:[^\s/]+\/)+[^\s]+/g, ' [workspace item]')
    .slice(0, limit);
}

function toRecoveryMission(mission: PlannedMission): PlannedMission {
  const analysis = mission.analysis;
  return {
    ...mission,
    missionType: mission.missionType ?? 'execution',
    title: sanitizeRecoveryText(mission.title, 200),
    objective: '',
    metadata: {},
    steps: mission.steps.slice(0, MISSION_WORKSPACE_STEP_LIMIT).map((step) => ({
      ...step,
      title: sanitizeRecoveryText(step.title, 200),
      description: '',
      failureReason: step.failureReason ? sanitizeRecoveryText(step.failureReason, 300) : null,
      metadata: typeof step.metadata.capability === 'string'
        ? { capability: sanitizeRecoveryText(step.metadata.capability, 50) }
        : {},
    })),
    analysis: {
      missionType: analysis.missionType,
      complexity: analysis.complexity,
      risk: analysis.risk,
      estimatedStepCount: analysis.estimatedStepCount,
      planningConfidence: analysis.planningConfidence,
      executionReady: analysis.executionReady,
      notReadyReason: analysis.notReadyReason ? sanitizeRecoveryText(analysis.notReadyReason, 300) : null,
      repositoryAware: analysis.repositoryAware,
      projectLayers: analysis.projectLayers?.slice(0, 10),
      languages: analysis.languages?.slice(0, 20),
      frameworks: analysis.frameworks?.slice(0, 20),
      buildTools: analysis.buildTools?.slice(0, 20),
      testFrameworks: analysis.testFrameworks?.slice(0, 20),
      repositoryImpact: analysis.repositoryImpact,
      contextQuality: analysis.contextQuality,
      contextTruncated: analysis.contextTruncated,
      executionReadinessReasonCode: analysis.executionReadinessReasonCode,
    },
  };
}

function toRecoveryReview(review: MissionReview): MissionReview {
  return {
    ...review,
    blockers: review.blockers.slice(0, 20).map((item) => ({ ...item, message: sanitizeRecoveryText(item.message, 300) })),
    warnings: review.warnings.slice(0, 20).map((item) => ({ ...item, message: sanitizeRecoveryText(item.message, 300) })),
    missingContext: review.missingContext.slice(0, 20).map((item) => sanitizeRecoveryText(item, 300)),
  };
}

function toRecoveryStepResults(results: Readonly<Record<string, MissionStepResult>> | undefined): Readonly<Record<string, MissionStepResult>> {
  const sanitized = sanitizeStepResults(results) ?? {};
  return Object.fromEntries(Object.entries(sanitized).map(([stepId, result]) => [stepId, {
    ...result,
    summary: sanitizeRecoveryText(result.summary, 500),
    diagnostics: result.diagnostics.map((item) => sanitizeRecoveryText(item, 500)),
    error: result.error === null ? null : sanitizeRecoveryText(result.error, 500),
    outputs: {},
  }]));
}
