import { createHash } from 'node:crypto';
import type * as vscode from 'vscode';
import { PromptSecurityService } from '../security/PromptSecurityService';
import type { CodeReviewFinding, RepositoryArchitectureGraph, RepositoryIntelligenceSnapshot } from './RepositoryIntelligenceService';
import { createPersistedRecord, readPersistedRecord } from './persistence/PersistedRecord';
import type { PersistedRecord, PersistedRecordSchema } from './persistence/PersistedRecord';

const STORAGE_KEY = 'jarvis.v09EngineeringMemory';
const ENGINEERING_MEMORY_SCHEMA = 'jarvis.engineering-memory';
const ENGINEERING_MEMORY_SCHEMA_VERSION = 1;
export const ENGINEERING_MEMORY_VERSION = 1;
export const ENGINEERING_MEMORY_REPOSITORY_LIMIT = 100;
export const ENGINEERING_MEMORY_TOTAL_LIMIT = 500;
export const ENGINEERING_MEMORY_EVIDENCE_LIMIT = 8;
export const ENGINEERING_MEMORY_SEARCH_LIMIT = 50;
const OBSOLETE_AGE_MS = 180 * 24 * 60 * 60 * 1_000;

export type EngineeringMemoryCategory = 'architecture_decision' | 'mission_outcome' | 'review_decision' | 'recurring_finding' | 'preference';
export type EngineeringMemoryConfidence = 'high' | 'medium' | 'low';
export type EngineeringMemoryState = 'active' | 'stale' | 'archived';
export type EngineeringMemorySource = 'repository_intelligence' | 'mission_history' | 'mission_review' | 'code_review' | 'user_preference';

export interface EngineeringMemoryEntry {
  readonly id: string;
  readonly version: typeof ENGINEERING_MEMORY_VERSION;
  readonly timestamp: string;
  readonly repositoryId: string;
  readonly repositoryFingerprint: string;
  readonly category: EngineeringMemoryCategory;
  readonly confidence: EngineeringMemoryConfidence;
  readonly evidence: readonly string[];
  readonly source: EngineeringMemorySource;
  readonly summary: string;
  readonly why: string;
  readonly state: EngineeringMemoryState;
}

export interface EngineeringMemoryInput {
  readonly repositoryId: string;
  readonly repositoryFingerprint: string;
  readonly category: EngineeringMemoryCategory;
  readonly confidence: EngineeringMemoryConfidence;
  readonly evidence: readonly string[];
  readonly source: EngineeringMemorySource;
  readonly summary: string;
  readonly why: string;
  readonly stableKey: string;
}

export interface EngineeringMemorySearch {
  readonly repositoryId: string;
  readonly category?: EngineeringMemoryCategory;
  readonly keyword?: string;
  readonly includeArchived?: boolean;
}

export interface EngineeringMemoryStore {
  list(repositoryId: string): readonly EngineeringMemoryEntry[];
  search(query: EngineeringMemorySearch): readonly EngineeringMemoryEntry[];
  save(input: EngineeringMemoryInput): Promise<readonly EngineeringMemoryEntry[]>;
  synchronize(snapshot: RepositoryIntelligenceSnapshot, architecture?: RepositoryArchitectureGraph): Promise<readonly EngineeringMemoryEntry[]>;
  observeFinding(repositoryId: string, repositoryFingerprint: string, finding: CodeReviewFinding): Promise<void>;
  setState(repositoryId: string, repositoryFingerprint: string, id: string, state: 'active' | 'archived'): Promise<readonly EngineeringMemoryEntry[]>;
}

export class VsCodeEngineeringMemoryRepository implements EngineeringMemoryStore {
  private entries: EngineeringMemoryEntry[];
  private pendingWrite: Promise<void> = Promise.resolve();
  private persisted?: PersistedRecord<readonly EngineeringMemoryEntry[]>;

  constructor(
    private readonly storage: vscode.Memento,
    private readonly clock: { now(): number } = { now: () => Date.now() },
    private readonly security = new PromptSecurityService()
  ) {
    this.persisted = this.read();
    this.entries = this.cleanup(this.persisted?.payload ?? []);
  }

  list(repositoryId: string): readonly EngineeringMemoryEntry[] {
    return this.entries.filter((entry) => entry.repositoryId === repositoryId).slice(0, ENGINEERING_MEMORY_REPOSITORY_LIMIT);
  }

  search(query: EngineeringMemorySearch): readonly EngineeringMemoryEntry[] {
    const keyword = cleanSearch(query.keyword);
    return this.list(query.repositoryId).filter((entry) =>
      (!query.category || entry.category === query.category) &&
      (query.includeArchived || entry.state !== 'archived') &&
      (!keyword || `${entry.summary} ${entry.why} ${entry.evidence.join(' ')}`.toLocaleLowerCase().includes(keyword))
    ).slice(0, ENGINEERING_MEMORY_SEARCH_LIMIT);
  }

  async save(input: EngineeringMemoryInput): Promise<readonly EngineeringMemoryEntry[]> {
    const entry = this.create(input);
    this.entries = this.cleanup([entry, ...this.entries.filter((item) => item.id !== entry.id)]);
    await this.persist();
    return this.list(input.repositoryId);
  }

  async synchronize(snapshot: RepositoryIntelligenceSnapshot, architecture?: RepositoryArchitectureGraph): Promise<readonly EngineeringMemoryEntry[]> {
    const fingerprint = architecture?.snapshotKey;
    if (!fingerprint || !validRepositoryId(snapshot.workspaceId)) return [];
    this.entries = this.cleanup(this.entries.map((entry) => entry.repositoryId === snapshot.workspaceId && entry.repositoryFingerprint !== fingerprint && entry.state === 'active'
      ? { ...entry, state: 'stale' as const } : entry));
    const decisions = [
      ...snapshot.frameworks.map((framework) => ({ key: `framework:${framework}`, summary: `Repository uses ${framework}.`, evidence: [`Framework confirmed by repository intelligence: ${framework}.`] })),
      ...snapshot.projectLayers.map((layer) => ({ key: `layer:${layer}`, summary: `Repository includes the ${layer} architectural layer.`, evidence: [`Layer inferred from repository structure: ${layer}.`] })),
    ].slice(0, 20);
    for (const decision of decisions) {
      const entry = this.create({ repositoryId: snapshot.workspaceId, repositoryFingerprint: fingerprint, category: 'architecture_decision', confidence: 'medium', evidence: decision.evidence, source: 'repository_intelligence', summary: decision.summary, why: 'Retained from the authoritative repository intelligence snapshot.', stableKey: decision.key });
      const existing = this.entries.find((item) => item.id === entry.id && item.repositoryFingerprint === fingerprint && item.state === 'active');
      this.entries = [existing ?? entry, ...this.entries.filter((item) => item.id !== entry.id)];
    }
    this.entries = this.cleanup(this.entries);
    await this.persist();
    return this.list(snapshot.workspaceId);
  }

  async observeFinding(repositoryId: string, repositoryFingerprint: string, finding: CodeReviewFinding): Promise<void> {
    if (!validRepositoryId(repositoryId) || !validFingerprint(repositoryFingerprint)) return;
    const previous = this.entries.find((entry) => entry.repositoryId === repositoryId && entry.category === 'recurring_finding' && entry.evidence.includes(`Finding ID: ${finding.id}`));
    if (previous?.repositoryFingerprint === repositoryFingerprint) return;
    const occurrences = previous ? Math.min(99, Number(previous.evidence.find((item) => item.startsWith('Occurrences: '))?.slice(13)) || 1) + 1 : 1;
    await this.save({ repositoryId, repositoryFingerprint, category: 'recurring_finding', confidence: occurrences >= 3 ? 'high' : occurrences === 2 ? 'medium' : 'low', evidence: [`Finding ID: ${finding.id}`, `Occurrences: ${occurrences}`, `Category: ${finding.category}`], source: 'code_review', summary: finding.explanation, why: occurrences > 1 ? 'The same deterministic code-review finding appeared in multiple repository snapshots.' : 'Retained to detect whether this deterministic finding recurs.', stableKey: `finding:${finding.id}` });
  }

  async setState(repositoryId: string, repositoryFingerprint: string, id: string, state: 'active' | 'archived'): Promise<readonly EngineeringMemoryEntry[]> {
    if (!validRepositoryId(repositoryId) || !validFingerprint(repositoryFingerprint) || !/^[a-f0-9]{24}$/.test(id)) return this.list(repositoryId);
    this.entries = this.entries.map((entry) => entry.id === id && entry.repositoryId === repositoryId
      ? { ...entry, state: state === 'archived' ? 'archived' as const : entry.repositoryFingerprint === repositoryFingerprint ? 'active' as const : 'stale' as const } : entry);
    this.entries = this.cleanup(this.entries);
    await this.persist();
    return this.list(repositoryId);
  }

  private create(input: EngineeringMemoryInput): EngineeringMemoryEntry {
    const repositoryId = validRepositoryId(input.repositoryId) ? input.repositoryId : 'workspace-unavailable';
    const repositoryFingerprint = validFingerprint(input.repositoryFingerprint) ? input.repositoryFingerprint : '000000000000000000000000';
    const summary = this.clean(input.summary, 500);
    const evidence = input.evidence.slice(0, ENGINEERING_MEMORY_EVIDENCE_LIMIT).map((item) => this.clean(item, 300)).filter(Boolean);
    return Object.freeze({
      id: createHash('sha256').update(`${repositoryId}\0${input.category}\0${this.clean(input.stableKey, 300)}`).digest('hex').slice(0, 24),
      version: ENGINEERING_MEMORY_VERSION,
      timestamp: new Date(this.clock.now()).toISOString(), repositoryId, repositoryFingerprint,
      category: input.category, confidence: input.confidence, evidence: Object.freeze(evidence), source: input.source,
      summary, why: this.clean(input.why, 500), state: 'active',
    });
  }

  private read(): PersistedRecord<readonly EngineeringMemoryEntry[]> | undefined {
    const stored = this.storage.get<unknown>(STORAGE_KEY, []);
    const normalized = Array.isArray(stored) ? stored.filter(isMemoryEntry) : stored;
    const record = readPersistedRecord(normalized, ENGINEERING_MEMORY_PERSISTENCE, this.clock.now());
    if (!record) return undefined;
    return { ...record, payload: record.payload.map((entry) => this.sanitize(entry)) };
  }

  private sanitize(entry: EngineeringMemoryEntry): EngineeringMemoryEntry {
    return Object.freeze({ ...entry, summary: this.clean(entry.summary, 500), why: this.clean(entry.why, 500), evidence: Object.freeze(entry.evidence.slice(0, ENGINEERING_MEMORY_EVIDENCE_LIMIT).map((item) => this.clean(item, 300))) });
  }

  private cleanup(entries: readonly EngineeringMemoryEntry[]): EngineeringMemoryEntry[] {
    const cutoff = this.clock.now() - OBSOLETE_AGE_MS;
    const counts = new Map<string, number>();
    return [...entries].filter((entry) => entry.state === 'active' || Date.parse(entry.timestamp) >= cutoff).sort((a, b) => b.timestamp.localeCompare(a.timestamp)).filter((entry) => {
      const count = counts.get(entry.repositoryId) ?? 0;
      if (count >= ENGINEERING_MEMORY_REPOSITORY_LIMIT) return false;
      counts.set(entry.repositoryId, count + 1);
      return true;
    }).slice(0, ENGINEERING_MEMORY_TOTAL_LIMIT);
  }

  private async persist(): Promise<void> {
    const snapshot = this.entries;
    const operation = this.pendingWrite.then(async () => {
      const envelope = createPersistedRecord(snapshot, ENGINEERING_MEMORY_PERSISTENCE, this.clock.now(), this.persisted);
      await this.storage.update(STORAGE_KEY, envelope);
      this.persisted = envelope;
    });
    this.pendingWrite = operation.catch(() => undefined);
    await operation;
  }

  private clean(value: string, limit: number): string {
    return this.security.sanitizePersistedSummary(value).value.replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/gi, '[REDACTED]').replace(/[\r\n\t]+/g, ' ').trim().slice(0, limit);
  }
}

const ENGINEERING_MEMORY_PERSISTENCE: PersistedRecordSchema<readonly EngineeringMemoryEntry[]> = {
  schema: ENGINEERING_MEMORY_SCHEMA,
  version: ENGINEERING_MEMORY_SCHEMA_VERSION,
  isPayload: (value: unknown): value is readonly EngineeringMemoryEntry[] => Array.isArray(value) && value.every(isMemoryEntry),
};

function isMemoryEntry(value: unknown): value is EngineeringMemoryEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return Object.keys(entry).length === 12 && Object.keys(entry).every((key) => ['id', 'version', 'timestamp', 'repositoryId', 'repositoryFingerprint', 'category', 'confidence', 'evidence', 'source', 'summary', 'why', 'state'].includes(key)) &&
    typeof entry.id === 'string' && /^[a-f0-9]{24}$/.test(entry.id) && entry.version === ENGINEERING_MEMORY_VERSION && typeof entry.timestamp === 'string' && !Number.isNaN(Date.parse(entry.timestamp)) &&
    typeof entry.repositoryId === 'string' && validRepositoryId(entry.repositoryId) && typeof entry.repositoryFingerprint === 'string' && validFingerprint(entry.repositoryFingerprint) &&
    ['architecture_decision', 'mission_outcome', 'review_decision', 'recurring_finding', 'preference'].includes(String(entry.category)) && ['high', 'medium', 'low'].includes(String(entry.confidence)) &&
    Array.isArray(entry.evidence) && entry.evidence.length <= ENGINEERING_MEMORY_EVIDENCE_LIMIT && entry.evidence.every((item) => typeof item === 'string') &&
    ['repository_intelligence', 'mission_history', 'mission_review', 'code_review', 'user_preference'].includes(String(entry.source)) && typeof entry.summary === 'string' && typeof entry.why === 'string' && ['active', 'stale', 'archived'].includes(String(entry.state));
}

function validRepositoryId(value: string): boolean { return /^[a-f0-9]{24}$/.test(value) || value === 'workspace-unavailable'; }
function validFingerprint(value: string): boolean { return /^[a-f0-9]{24}$/.test(value); }
function cleanSearch(value: string | undefined): string { return (value ?? '').replace(/[\r\n\t]/g, ' ').trim().toLocaleLowerCase().slice(0, 100); }
