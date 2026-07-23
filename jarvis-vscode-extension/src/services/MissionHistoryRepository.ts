import type * as vscode from 'vscode';
import { PromptSecurityService } from '../security/PromptSecurityService';
import { createPersistedRecord, readPersistedRecord } from './persistence/PersistedRecord';
import type { PersistedRecord, PersistedRecordSchema } from './persistence/PersistedRecord';

const STORAGE_KEY = 'jarvis.v08MissionHistory';
const MISSION_HISTORY_SCHEMA = 'jarvis.mission-history';
const MISSION_HISTORY_SCHEMA_VERSION = 1;
export const MISSION_HISTORY_LIMIT = 50;

export type MissionHistoryOutcome = 'completed' | 'failed';

export interface MissionHistoryRecord {
  readonly missionId: string;
  readonly title: string;
  readonly outcome: MissionHistoryOutcome;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly durationMs: number;
  readonly stepSummary: string;
  readonly diagnostics: readonly string[];
}

export interface MissionHistoryRepository {
  list(): readonly MissionHistoryRecord[];
  save(record: MissionHistoryRecord): Promise<readonly MissionHistoryRecord[]>;
}

export class VsCodeMissionHistoryRepository implements MissionHistoryRepository {
  private pendingWrite: Promise<void> = Promise.resolve();

  constructor(
    private readonly storage: vscode.Memento,
    private readonly security = new PromptSecurityService(),
    private readonly clock: { now(): number } = { now: () => Date.now() }
  ) {}

  list(): readonly MissionHistoryRecord[] {
    const stored = this.readStored();
    return (stored?.payload ?? []).map((record) => this.sanitize(record)).slice(0, MISSION_HISTORY_LIMIT);
  }

  async save(record: MissionHistoryRecord): Promise<readonly MissionHistoryRecord[]> {
    const sanitized = this.sanitize(record);
    let result: readonly MissionHistoryRecord[] = [];
    const operation = this.pendingWrite.then(async () => {
      const raw = this.storage.get<unknown>(STORAGE_KEY, []);
      const stored = readPersistedRecord(normalizeLegacy(raw), MISSION_HISTORY_PERSISTENCE, this.clock.now());
      const existing = (stored?.payload ?? []).map((item) => this.sanitize(item)).slice(0, MISSION_HISTORY_LIMIT);
      const history = [sanitized, ...existing.filter((item) => item.missionId !== sanitized.missionId)]
        .sort((left, right) => right.completedAt.localeCompare(left.completedAt))
        .slice(0, MISSION_HISTORY_LIMIT);
      if (JSON.stringify(history) !== JSON.stringify(existing) || !isEnvelope(raw, MISSION_HISTORY_SCHEMA, MISSION_HISTORY_SCHEMA_VERSION)) {
        await this.storage.update(STORAGE_KEY, createPersistedRecord(history, MISSION_HISTORY_PERSISTENCE, this.clock.now(), stored));
      }
      result = history;
    });
    this.pendingWrite = operation.catch(() => undefined);
    await operation;
    return result;
  }

  private readStored(): PersistedRecord<readonly MissionHistoryRecord[]> | undefined {
    return readPersistedRecord(normalizeLegacy(this.storage.get<unknown>(STORAGE_KEY, [])), MISSION_HISTORY_PERSISTENCE, this.clock.now());
  }

  private sanitize(record: MissionHistoryRecord): MissionHistoryRecord {
    const sanitize = (value: string, length: number): string =>
      this.security.sanitizePersistedSummary(value).value
        .replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/gi, '[REDACTED PRIVATE KEY]')
        .slice(0, length);
    return Object.freeze({
      missionId: sanitize(record.missionId, 100),
      title: sanitize(record.title, 160),
      outcome: record.outcome,
      startedAt: record.startedAt,
      completedAt: record.completedAt,
      durationMs: Number.isFinite(record.durationMs) ? Math.max(0, Math.floor(record.durationMs)) : 0,
      stepSummary: sanitize(record.stepSummary, 500),
      diagnostics: Object.freeze(record.diagnostics.slice(0, 20).map((item) => sanitize(item, 500))),
    });
  }
}

const MISSION_HISTORY_PERSISTENCE: PersistedRecordSchema<readonly MissionHistoryRecord[]> = {
  schema: MISSION_HISTORY_SCHEMA,
  version: MISSION_HISTORY_SCHEMA_VERSION,
  isPayload: (value: unknown): value is readonly MissionHistoryRecord[] => Array.isArray(value) && value.every(isMissionHistoryRecord),
};

function isMissionHistoryRecord(value: unknown): value is MissionHistoryRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).every((key) => [
    'missionId', 'title', 'outcome', 'startedAt', 'completedAt', 'durationMs', 'stepSummary', 'diagnostics',
  ].includes(key)) && Object.keys(record).length === 8 &&
    typeof record.missionId === 'string' && typeof record.title === 'string' &&
    (record.outcome === 'completed' || record.outcome === 'failed') &&
    typeof record.startedAt === 'string' && !Number.isNaN(Date.parse(record.startedAt)) &&
    typeof record.completedAt === 'string' && !Number.isNaN(Date.parse(record.completedAt)) &&
    typeof record.durationMs === 'number' && Number.isFinite(record.durationMs) && record.durationMs >= 0 &&
    typeof record.stepSummary === 'string' && Array.isArray(record.diagnostics) &&
    record.diagnostics.every((item) => typeof item === 'string');
}

function isEnvelope(value: unknown, schema: string, version: number): boolean {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && (value as Record<string, unknown>).schema === schema && (value as Record<string, unknown>).version === version);
}

function normalizeLegacy(value: unknown): unknown {
  return Array.isArray(value) ? value.filter(isMissionHistoryRecord) : value;
}
