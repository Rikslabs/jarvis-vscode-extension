import * as vscode from 'vscode';
import { EngineeringMissionHistoryEntry } from '../types/engineeringAgent';
import { PromptSecurityService } from '../security/PromptSecurityService';
import { createPersistedRecord, readPersistedRecord } from './persistence/PersistedRecord';
import type { PersistedRecord, PersistedRecordSchema } from './persistence/PersistedRecord';

const STORAGE_KEY = 'jarvis.engineeringMissionHistory';
const ENGINEERING_MISSION_HISTORY_SCHEMA = 'jarvis.engineering-mission-history';
const ENGINEERING_MISSION_HISTORY_VERSION = 1;
const DEFAULT_HISTORY_LIMIT = 20;
const FINAL_STATES = new Set([
  'completed',
  'cancelled',
  'verification_failed',
  'error',
]);
const VERIFICATION_RESULTS = new Set([
  'passed',
  'failed',
  'timed_out',
  'skipped',
  'blocked',
  'cancelled',
  'not_run',
]);

export class MissionMemoryService {
  constructor(
    private readonly storage: vscode.Memento,
    private readonly historyLimit = DEFAULT_HISTORY_LIMIT,
    private readonly promptSecurity = new PromptSecurityService(),
    private readonly clock: { now(): number } = { now: () => Date.now() }
  ) {
    if (!Number.isInteger(historyLimit) || historyLimit < 1) {
      throw new Error('Mission history limit must be a positive integer.');
    }
  }

  async add(entry: EngineeringMissionHistoryEntry): Promise<void> {
    const safeEntry = this.sanitizeEntry(entry);
    const previous = this.readStored();
    const history = this.list().filter(
      (item) => item.missionId !== safeEntry.missionId
    );
    history.unshift(safeEntry);
    await this.storage.update(STORAGE_KEY, createPersistedRecord(history.slice(0, this.historyLimit), ENGINEERING_MISSION_HISTORY_PERSISTENCE, this.clock.now(), previous));
  }

  list(): EngineeringMissionHistoryEntry[] {
    return (this.readStored()?.payload ?? [])
      .map((item) => this.sanitizeEntry(item))
      .slice(0, this.historyLimit);
  }

  get(missionId: string): EngineeringMissionHistoryEntry | undefined {
    return this.list().find((entry) => entry.missionId === missionId);
  }

  async clear(): Promise<void> {
    await this.storage.update(STORAGE_KEY, createPersistedRecord([], ENGINEERING_MISSION_HISTORY_PERSISTENCE, this.clock.now(), this.readStored()));
  }

  private readStored(): PersistedRecord<readonly EngineeringMissionHistoryEntry[]> | undefined {
    const stored = this.storage.get<unknown>(STORAGE_KEY, []);
    const normalized = Array.isArray(stored) ? stored.filter(isEngineeringMissionHistoryEntry) : stored;
    return readPersistedRecord(normalized, ENGINEERING_MISSION_HISTORY_PERSISTENCE, this.clock.now());
  }

  private sanitizeEntry(
    entry: EngineeringMissionHistoryEntry
  ): EngineeringMissionHistoryEntry {
    const failureSummary = entry.failureSummary
      ? this.sanitize(entry.failureSummary).slice(0, 500)
      : undefined;
    return {
      missionId: this.sanitize(entry.missionId).slice(0, 100),
      title: this.sanitize(entry.title).slice(0, 120),
      objective: this.sanitize(entry.objective).slice(0, 500),
      finalState: entry.finalState,
      filesChanged: entry.filesChanged
        .slice(0, 10)
        .map((file) => this.sanitize(file).slice(0, 500)),
      verificationResult: entry.verificationResult,
      startedAt: entry.startedAt,
      completedAt: entry.completedAt,
      ...(failureSummary ? { failureSummary } : {}),
    };
  }

  private sanitize(value: string): string {
    return this.promptSecurity.sanitizePersistedSummary(value).value;
  }

}

const ENGINEERING_MISSION_HISTORY_PERSISTENCE: PersistedRecordSchema<readonly EngineeringMissionHistoryEntry[]> = {
  schema: ENGINEERING_MISSION_HISTORY_SCHEMA,
  version: ENGINEERING_MISSION_HISTORY_VERSION,
  isPayload: (value: unknown): value is readonly EngineeringMissionHistoryEntry[] => Array.isArray(value) && value.every(isEngineeringMissionHistoryEntry),
};

function isEngineeringMissionHistoryEntry(value: unknown): value is EngineeringMissionHistoryEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Partial<EngineeringMissionHistoryEntry>;
  return typeof entry.missionId === 'string' && typeof entry.title === 'string' && typeof entry.objective === 'string' &&
    typeof entry.finalState === 'string' && FINAL_STATES.has(entry.finalState) && Array.isArray(entry.filesChanged) && entry.filesChanged.every((file) => typeof file === 'string') &&
    typeof entry.verificationResult === 'string' && VERIFICATION_RESULTS.has(entry.verificationResult) && typeof entry.startedAt === 'string' && typeof entry.completedAt === 'string';
}
