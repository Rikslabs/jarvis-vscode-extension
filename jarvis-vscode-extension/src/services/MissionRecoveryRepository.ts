import type * as vscode from 'vscode';
import type { PlannedMission } from '../planner/MissionAnalysis';
import type { MissionReview } from '../review/domain/MissionReview';
import type { MissionStepResult } from '../execution/domain/MissionStepResult';
import type { MissionTimelineExecutionEvent } from '../ui/mission/MissionTimeline';
import { isMission, isReview } from '../ui/webviewMessageContract';
import { createPersistedRecord, readPersistedRecord } from './persistence/PersistedRecord';
import type { PersistedRecord, PersistedRecordSchema } from './persistence/PersistedRecord';

export const MISSION_RECOVERY_SCHEMA = 'jarvis.mission-recovery';
export const MISSION_RECOVERY_VERSION = 1;
export const MISSION_RECOVERY_STORAGE_KEY = 'jarvis.missionRecovery';
export const MISSION_RECOVERY_MAX_BYTES = 64 * 1024;
export const MISSION_RECOVERY_EVENT_LIMIT = 20;
export const MISSION_RECOVERY_RESULT_LIMIT = 100;
export const MISSION_RECOVERY_ATTEMPT_LIMIT = 3;
export const MISSION_RECOVERY_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface MissionRecoveryCheckpoint {
  readonly checkpointId: string;
  readonly missionId: string;
  readonly repositoryId: string;
  readonly repositoryFingerprint: string;
  readonly phase: 'ready' | 'executing';
  readonly savedAt: number;
  readonly recoveryAttempts: number;
  readonly mission: PlannedMission;
  readonly review: MissionReview;
  readonly stepResults: Readonly<Record<string, MissionStepResult>>;
  readonly events: readonly MissionTimelineExecutionEvent[];
}

export type MissionRecoveryReadResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'valid'; readonly checkpoint: MissionRecoveryCheckpoint }
  | { readonly kind: 'invalid'; readonly reason: 'corrupt' | 'expired' | 'oversized' | 'unsupported' | 'unavailable' };

export interface MissionRecoveryProjection {
  readonly modelVersion: 1;
  readonly status: 'healthy' | 'degraded' | 'recoverable' | 'unavailable';
  readonly message: string;
  readonly missionId?: string;
  readonly missionTitle?: string;
  readonly savedAt?: number;
  readonly canConfirm: boolean;
  readonly canAbandon: boolean;
  readonly canClear: boolean;
}

export interface MissionRecoveryStore {
  read(): MissionRecoveryReadResult;
  save(checkpoint: MissionRecoveryCheckpoint): Promise<void>;
  clear(): Promise<void>;
}

export class VsCodeMissionRecoveryRepository implements MissionRecoveryStore {
  private persisted?: PersistedRecord<MissionRecoveryCheckpoint>;
  private readState: MissionRecoveryReadResult['kind'] = 'none';

  constructor(
    private readonly storage: vscode.Memento,
    private readonly clock: { now(): number } = { now: () => Date.now() }
  ) {}

  read(): MissionRecoveryReadResult {
    let raw: unknown;
    try {
      raw = this.storage.get<unknown>(MISSION_RECOVERY_STORAGE_KEY);
    } catch {
      this.readState = 'invalid';
      return { kind: 'invalid', reason: 'unavailable' };
    }
    if (raw === undefined) { this.readState = 'none'; return { kind: 'none' }; }
    if (!withinSize(raw)) { this.readState = 'invalid'; return { kind: 'invalid', reason: 'oversized' }; }
    if (isRecord(raw) && 'schema' in raw &&
      (raw.schema !== MISSION_RECOVERY_SCHEMA || raw.version !== MISSION_RECOVERY_VERSION)) {
      this.readState = 'invalid';
      return { kind: 'invalid', reason: 'unsupported' };
    }
    const record = readPersistedRecord(raw, RECOVERY_PERSISTENCE, this.clock.now());
    if (!record) { this.readState = 'invalid'; return { kind: 'invalid', reason: 'corrupt' }; }
    if (this.clock.now() - record.updatedAt > MISSION_RECOVERY_MAX_AGE_MS) {
      this.readState = 'invalid';
      void this.storage.update(MISSION_RECOVERY_STORAGE_KEY, undefined).then(undefined, () => undefined);
      return { kind: 'invalid', reason: 'expired' };
    }
    this.persisted = record;
    this.readState = 'valid';
    return { kind: 'valid', checkpoint: record.payload };
  }

  async save(checkpoint: MissionRecoveryCheckpoint): Promise<void> {
    if (this.readState === 'invalid') throw new Error('Invalid recovery data must be cleared before saving.');
    if (!isRecoveryCheckpoint(checkpoint) || !withinSize(checkpoint)) throw new Error('Recovery checkpoint validation failed.');
    const record = createPersistedRecord(checkpoint, RECOVERY_PERSISTENCE, this.clock.now(), this.persisted);
    await this.storage.update(MISSION_RECOVERY_STORAGE_KEY, record);
    this.persisted = record;
    this.readState = 'valid';
  }

  async clear(): Promise<void> {
    await this.storage.update(MISSION_RECOVERY_STORAGE_KEY, undefined);
    this.persisted = undefined;
    this.readState = 'none';
  }
}

const RECOVERY_PERSISTENCE: PersistedRecordSchema<MissionRecoveryCheckpoint> = {
  schema: MISSION_RECOVERY_SCHEMA,
  version: MISSION_RECOVERY_VERSION,
  isPayload: isRecoveryCheckpoint,
};

function isRecoveryCheckpoint(value: unknown): value is MissionRecoveryCheckpoint {
  if (!isRecord(value) || !hasOnlyKeys(value, [
    'checkpointId', 'missionId', 'repositoryId', 'repositoryFingerprint', 'phase',
    'savedAt', 'recoveryAttempts', 'mission', 'review', 'stepResults', 'events',
  ])) return false;
  if (!validId(value.checkpointId, 160) || !validId(value.missionId, 160) ||
    !validId(value.repositoryId, 160) || !/^[a-f0-9]{24}$/.test(String(value.repositoryFingerprint))) return false;
  if ((value.phase !== 'ready' && value.phase !== 'executing') ||
    !Number.isSafeInteger(value.savedAt) || (value.savedAt as number) < 0 ||
    !Number.isSafeInteger(value.recoveryAttempts) || (value.recoveryAttempts as number) < 0 ||
    (value.recoveryAttempts as number) > MISSION_RECOVERY_ATTEMPT_LIMIT) return false;
  if (!isMission(value.mission) || value.mission.id !== value.missionId ||
    !isReview(value.review) || value.review.missionId !== value.missionId) return false;
  if (!isRecord(value.stepResults) || Object.keys(value.stepResults).length > MISSION_RECOVERY_RESULT_LIMIT ||
    !Object.values(value.stepResults).every(isStepResult)) return false;
  return Array.isArray(value.events) && value.events.length <= MISSION_RECOVERY_EVENT_LIMIT && value.events.every(isRecoveryEvent);
}

function isStepResult(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyKeys(value, ['status', 'startedAt', 'completedAt', 'durationMs', 'summary', 'diagnostics', 'outputs', 'error'])) return false;
  return ['completed', 'failed'].includes(String(value.status)) && validDate(value.startedAt) && validDate(value.completedAt) &&
    Number.isSafeInteger(value.durationMs) && (value.durationMs as number) >= 0 && validText(value.summary, 500) &&
    Array.isArray(value.diagnostics) && value.diagnostics.length <= 20 && value.diagnostics.every((item) => validText(item, 500)) &&
    isRecord(value.outputs) && Object.keys(value.outputs).length === 0 && (value.error === null || validText(value.error, 500));
}

function isRecoveryEvent(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyKeys(value, ['id', 'sequence', 'stepId', 'timestamp', 'phase', 'status', 'details'])) return false;
  return validId(value.id, 300) && Number.isSafeInteger(value.sequence) && (value.sequence as number) > 0 &&
    validId(value.stepId, 160) && validDate(value.timestamp) &&
    ['analyzing', 'proposing', 'applying', 'verifying', 'completed', 'failed'].includes(String(value.phase)) &&
    ['active', 'completed', 'failed'].includes(String(value.status)) && validText(value.details, 200);
}

function withinSize(value: unknown): boolean {
  try { return Buffer.byteLength(JSON.stringify(value), 'utf8') <= MISSION_RECOVERY_MAX_BYTES; } catch { return false; }
}

function validDate(value: unknown): boolean {
  return typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
}

function validId(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= limit && !/[\r\n\t]/.test(value);
}

function validText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && !/[\r\n\t]/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).length === allowed.length && Object.keys(value).every((key) => allowed.includes(key));
}
