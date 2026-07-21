import * as vscode from 'vscode';
import { EngineeringMissionHistoryEntry } from '../types/engineeringAgent';

const STORAGE_KEY = 'jarvis.engineeringMissionHistory';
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
  'not_run',
]);

export class MissionMemoryService {
  constructor(
    private readonly storage: vscode.Memento,
    private readonly historyLimit = DEFAULT_HISTORY_LIMIT
  ) {
    if (!Number.isInteger(historyLimit) || historyLimit < 1) {
      throw new Error('Mission history limit must be a positive integer.');
    }
  }

  async add(entry: EngineeringMissionHistoryEntry): Promise<void> {
    const safeEntry = this.sanitizeEntry(entry);
    const history = this.list().filter(
      (item) => item.missionId !== safeEntry.missionId
    );
    history.unshift(safeEntry);
    await this.storage.update(STORAGE_KEY, history.slice(0, this.historyLimit));
  }

  list(): EngineeringMissionHistoryEntry[] {
    const stored = this.storage.get<unknown>(STORAGE_KEY, []);
    if (!Array.isArray(stored)) return [];
    return stored
      .filter((item): item is EngineeringMissionHistoryEntry =>
        this.isHistoryEntry(item)
      )
      .map((item) => this.sanitizeEntry(item))
      .slice(0, this.historyLimit);
  }

  get(missionId: string): EngineeringMissionHistoryEntry | undefined {
    return this.list().find((entry) => entry.missionId === missionId);
  }

  async clear(): Promise<void> {
    await this.storage.update(STORAGE_KEY, []);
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
    return value
      .replace(
        /-----BEGIN [^-]+ PRIVATE KEY-----[\s\S]*?-----END [^-]+ PRIVATE KEY-----/gi,
        '[REDACTED PRIVATE KEY]'
      )
      .replace(
        /((?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[=:]\s*)[^\s,;]+/gi,
        '$1[REDACTED]'
      )
      .replace(/^[A-Z][A-Z0-9_]*\s*=.*$/gm, '[REDACTED ENVIRONMENT VALUE]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]');
  }

  private isHistoryEntry(
    value: unknown
  ): value is EngineeringMissionHistoryEntry {
    if (!value || typeof value !== 'object') return false;
    const entry = value as Partial<EngineeringMissionHistoryEntry>;
    return (
      typeof entry.missionId === 'string' &&
      typeof entry.title === 'string' &&
      typeof entry.objective === 'string' &&
      typeof entry.finalState === 'string' &&
      FINAL_STATES.has(entry.finalState) &&
      Array.isArray(entry.filesChanged) &&
      entry.filesChanged.every((file) => typeof file === 'string') &&
      typeof entry.verificationResult === 'string' &&
      VERIFICATION_RESULTS.has(entry.verificationResult) &&
      typeof entry.startedAt === 'string' &&
      typeof entry.completedAt === 'string'
    );
  }
}
