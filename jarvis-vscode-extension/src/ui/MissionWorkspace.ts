import type { MissionStepResult } from '../execution/domain/MissionStepResult';
import { MissionStatus, MissionStepStatus } from '../planner/domain/Mission';
import type { MissionTimelineViewModel } from './mission/MissionTimeline';

export const MISSION_WORKSPACE_MODEL_VERSION = 1;
export const MISSION_WORKSPACE_STEP_LIMIT = 100;
export const MISSION_WORKSPACE_DIAGNOSTIC_LIMIT = 20;
export const MISSION_WORKSPACE_RESULT_DETAIL_LIMIT = 20;

export type MissionWorkspaceAction =
  | 'approve' | 'reject' | 'start' | 'pause' | 'resume' | 'cancel' | 'retry' | 'open_history';

export interface MissionWorkspaceActionState {
  readonly enabled: boolean;
  readonly reason: string;
}

export interface MissionWorkspaceModel {
  readonly modelVersion: typeof MISSION_WORKSPACE_MODEL_VERSION;
  readonly approvalState: 'not_reviewed' | 'awaiting_approval' | 'approved' | 'rejected' | 'blocked';
  readonly executionState: 'idle' | 'ready' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'deferred';
  readonly actions: Readonly<Record<MissionWorkspaceAction, MissionWorkspaceActionState>>;
  readonly historyOpen: boolean;
  readonly deferred: boolean;
  readonly finalResult?: MissionWorkspaceResult;
}

export interface MissionWorkspaceResult {
  readonly status: MissionStepResult['status'];
  readonly summary: string;
  readonly durationMs: number;
  readonly diagnostics: readonly string[];
  readonly details: readonly string[];
}

export function createMissionWorkspaceModel(
  model: MissionTimelineViewModel,
  options: { readonly rejected?: boolean; readonly deferred?: boolean; readonly historyOpen?: boolean; readonly executionAvailable?: boolean } = {}
): MissionWorkspaceModel {
  const mission = model.mission;
  const blocked = Boolean(model.review?.blockers.length);
  const approved = Boolean(model.approved);
  const rejected = Boolean(options.rejected);
  const running = Boolean(model.actionRunning);
  const pending = mission?.currentStepId !== null && mission?.steps.some((step) =>
    step.id === mission.currentStepId && step.status === MissionStepStatus.Pending
  );
  const status = mission?.status;
  const failed = status === MissionStatus.Failed || Boolean(mission?.steps.some((step) => step.status === MissionStepStatus.Failed));
  const canDecide = Boolean(mission && model.review && status === MissionStatus.Ready && !approved && !rejected && !blocked);
  const executionAvailable = options.executionAvailable !== false;
  const canStart = Boolean(approved && pending && executionAvailable && (status === MissionStatus.Ready || status === MissionStatus.Running) && !running);
  const action = (enabled: boolean, reason: string): MissionWorkspaceActionState => ({ enabled, reason: enabled ? '' : reason });

  return {
    modelVersion: MISSION_WORKSPACE_MODEL_VERSION,
    approvalState: blocked ? 'blocked' : rejected ? 'rejected' : approved ? 'approved' : model.review ? 'awaiting_approval' : 'not_reviewed',
    executionState: options.deferred ? 'deferred' : running ? 'running' : failed ? 'failed'
      : status === MissionStatus.Completed ? 'completed' : status === MissionStatus.Cancelled ? 'cancelled'
        : status === MissionStatus.Paused ? 'paused' : status === MissionStatus.Running ? 'running'
          : mission ? 'ready' : 'idle',
    actions: {
      approve: action(canDecide, unavailableDecisionReason(model, blocked, approved, rejected)),
      reject: action(canDecide, unavailableDecisionReason(model, blocked, approved, rejected)),
      start: action(canStart, running ? 'A mission action is already running.' : !approved ? 'Approve the mission before execution.' : !executionAvailable ? 'The original execution authority is unavailable; inspect or abandon this recovery.' : !pending ? 'No executable pending step is available.' : status === MissionStatus.Paused ? 'Resume the paused mission first.' : 'The mission lifecycle does not permit execution.'),
      pause: action(Boolean(status === MissionStatus.Running && !running && pending), running ? 'The active step must finish before pausing.' : 'Only a running mission between steps can be paused.'),
      resume: action(Boolean(status === MissionStatus.Paused && !running), running ? 'A mission action is already running.' : 'Only a paused mission can be resumed.'),
      cancel: action(Boolean((status === MissionStatus.Running || status === MissionStatus.Paused) && !running), running ? 'The active step must finish before cancellation.' : 'Only a running or paused mission can be cancelled.'),
      retry: action(false, failed ? 'Failed steps are immutable; retry recovery is not implemented.' : 'Retry is available only after a recoverable failure.'),
      open_history: action(Boolean(model.missionHistory?.length), 'No completed or failed mission history is available.'),
    },
    historyOpen: Boolean(options.historyOpen),
    deferred: Boolean(options.deferred),
    finalResult: terminalResult(model),
  };
}

function unavailableDecisionReason(model: MissionTimelineViewModel, blocked: boolean, approved: boolean, rejected: boolean): string {
  if (!model.mission) return 'No active mission is available.';
  if (!model.review) return 'Mission review is not available.';
  if (blocked) return 'Resolve review blockers before approval.';
  if (approved) return 'Mission is already approved.';
  if (rejected) return 'Mission approval was rejected.';
  return 'Approval decisions are available only while the mission is ready.';
}

function terminalResult(model: MissionTimelineViewModel): MissionWorkspaceResult | undefined {
  const mission = model.mission;
  if (!mission || (mission.status !== MissionStatus.Completed && !mission.steps.some((step) => step.status === MissionStepStatus.Failed))) return undefined;
  const results = Object.values(model.stepResults ?? {});
  const result = results.at(-1);
  if (!result) return undefined;
  return {
    status: result.status,
    summary: sanitize(result.summary, 500),
    durationMs: result.durationMs,
    diagnostics: result.diagnostics.slice(0, MISSION_WORKSPACE_DIAGNOSTIC_LIMIT).map((item) => sanitize(item, 500)),
    details: Object.keys(result.outputs).slice(0, MISSION_WORKSPACE_RESULT_DETAIL_LIMIT).map((key) => sanitize(key, 100)),
  };
}

function sanitize(value: string, limit: number): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, limit);
}
