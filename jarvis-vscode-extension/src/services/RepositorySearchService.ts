import { createHash } from 'node:crypto';
import type { MissionHistoryRecord } from './MissionHistoryRepository';
import type { EngineeringMemoryEntry } from './EngineeringMemoryRepository';
import type { CodeReviewResult, RepositoryArchitectureGraph, RepositoryIntelligenceSnapshot } from './RepositoryIntelligenceService';

export const REPOSITORY_SEARCH_MODEL_VERSION = 1;
export const REPOSITORY_SEARCH_QUERY_LIMIT = 100;
export const REPOSITORY_SEARCH_RESULT_LIMIT = 50;
export const REPOSITORY_SEARCH_CONTEXT_LIMIT = 300;

export type RepositorySearchCategory = 'module' | 'file' | 'layer' | 'entry' | 'test' | 'review' | 'memory' | 'history';
export type RepositorySearchSource = 'repository_intelligence' | 'architecture' | 'code_review' | 'engineering_memory' | 'mission_history';
export type RepositorySearchEvidence = 'confirmed' | 'inferred' | 'high' | 'medium' | 'low';
export type RepositorySearchNavigation = 'open_file' | 'select_architecture' | 'select_review' | 'select_memory' | 'select_history';

export interface RepositorySearchResult {
  readonly id: string;
  readonly category: RepositorySearchCategory;
  readonly title: string;
  readonly context: string;
  readonly source: RepositorySearchSource;
  readonly evidence: RepositorySearchEvidence;
  readonly navigation: RepositorySearchNavigation;
}

export interface RepositorySearchModel {
  readonly modelVersion: typeof REPOSITORY_SEARCH_MODEL_VERSION;
  readonly repositoryId: string;
  readonly repositoryFingerprint: string;
  readonly query: string;
  readonly category?: RepositorySearchCategory;
  readonly results: readonly RepositorySearchResult[];
  readonly selectedResultId?: string;
}

export interface RepositorySearchSources {
  readonly intelligence: RepositoryIntelligenceSnapshot;
  readonly architecture: RepositoryArchitectureGraph;
  readonly review?: CodeReviewResult;
  readonly memories: readonly EngineeringMemoryEntry[];
  readonly history: readonly MissionHistoryRecord[];
}

interface Candidate extends RepositorySearchResult {
  readonly searchText: string;
  readonly structural: boolean;
  readonly target?: string;
}

export class RepositorySearchService {
  search(sources: RepositorySearchSources, query: string, category?: RepositorySearchCategory): RepositorySearchModel {
    const boundedQuery = clean(query, REPOSITORY_SEARCH_QUERY_LIMIT);
    const normalized = boundedQuery.toLocaleLowerCase();
    const candidates = this.candidates(sources).filter((candidate) => !category || candidate.category === category);
    const ranked = candidates.map((candidate) => ({ candidate, rank: matchRank(candidate, normalized), evidence: evidenceRank(candidate.evidence) }))
      .filter((item) => item.rank < 4)
      .sort((left, right) => left.rank - right.rank || left.evidence - right.evidence || left.candidate.category.localeCompare(right.candidate.category) || left.candidate.id.localeCompare(right.candidate.id))
      .slice(0, REPOSITORY_SEARCH_RESULT_LIMIT)
      .map(({ candidate }) => stripCandidate(candidate));
    return { modelVersion: REPOSITORY_SEARCH_MODEL_VERSION, repositoryId: sources.intelligence.workspaceId, repositoryFingerprint: sources.architecture.snapshotKey, query: boundedQuery, ...(category ? { category } : {}), results: ranked };
  }

  navigationTarget(sources: RepositorySearchSources, resultId: string): string | undefined {
    return this.candidates(sources).find((candidate) => candidate.id === resultId)?.target;
  }

  private candidates(sources: RepositorySearchSources): Candidate[] {
    const values = new Map<string, Candidate>();
    const add = (category: RepositorySearchCategory, title: string, context: string, source: RepositorySearchSource, evidence: RepositorySearchEvidence, navigation: RepositorySearchNavigation, stableKey: string, structural = false, target?: string): void => {
      const id = stableId(category, stableKey);
      const candidate = { id, category, title: clean(title, 160), context: clean(context, REPOSITORY_SEARCH_CONTEXT_LIMIT), source, evidence, navigation, searchText: clean(`${title} ${context}`, 800).toLocaleLowerCase(), structural, ...(target ? { target } : {}) };
      const existing = values.get(id);
      if (!existing || evidenceRank(candidate.evidence) < evidenceRank(existing.evidence)) values.set(id, candidate);
    };
    const snapshot = sources.intelligence;
    for (const module of snapshot.likelyModules) add('module', module, 'Repository module identified by repository intelligence.', 'repository_intelligence', 'inferred', 'select_architecture', module, true);
    for (const layer of snapshot.projectLayers) add('layer', layer, 'Architectural layer identified by repository intelligence.', 'repository_intelligence', 'inferred', 'select_architecture', layer, true);
    for (const file of snapshot.confirmedFiles) {
      const category: RepositorySearchCategory = snapshot.entryPoints.includes(file) ? 'entry' : snapshot.tests.includes(file) ? 'test' : 'file';
      add(category, file, category === 'entry' ? 'Confirmed repository entry point.' : category === 'test' ? 'Confirmed repository test file.' : 'Confirmed workspace file.', 'repository_intelligence', 'confirmed', 'open_file', file, true, file);
    }
    for (const node of sources.architecture.nodes) {
      const category = architectureCategory(node.kind);
      const opensFile = Boolean(node.confirmed && node.location && (node.kind === 'file' || node.kind === 'entry' || node.kind === 'test'));
      add(category, node.label, node.location ? `${node.location}. Architecture node.` : 'Architecture node.', 'architecture', node.confirmed ? 'confirmed' : 'inferred', opensFile ? 'open_file' : 'select_architecture', node.id, true, opensFile ? node.location : undefined);
    }
    for (const finding of sources.review?.findings ?? []) add('review', `${finding.category.replaceAll('_', ' ')} · ${finding.location}`, `${finding.explanation} ${finding.recommendedAction}`, 'code_review', severityEvidence(finding.severity), 'select_review', finding.id);
    for (const memory of sources.memories) add('memory', memory.summary, `${memory.why} ${memory.evidence.join(' ')}`, 'engineering_memory', memory.confidence, 'select_memory', memory.id);
    for (const record of sources.history) add('history', record.title, `${record.outcome}. ${record.stepSummary} ${record.diagnostics.join(' ')}`, 'mission_history', 'high', 'select_history', record.missionId);
    return [...values.values()];
  }
}

function matchRank(candidate: Candidate, query: string): number {
  if (!query) return 3;
  const title = candidate.title.toLocaleLowerCase();
  if (title === query) return 0;
  if (title.startsWith(query)) return 1;
  if (candidate.structural && candidate.searchText.includes(query)) return 2;
  const words = query.split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((word) => candidate.searchText.includes(word)) ? 3 : 4;
}

function evidenceRank(value: RepositorySearchEvidence): number {
  return value === 'confirmed' || value === 'high' ? 0 : value === 'medium' ? 1 : 2;
}

function architectureCategory(kind: string): RepositorySearchCategory {
  return kind === 'module' ? 'module' : kind === 'layer' ? 'layer' : kind === 'entry' ? 'entry' : kind === 'test' ? 'test' : 'file';
}

function severityEvidence(severity: string): RepositorySearchEvidence {
  return severity === 'high' ? 'high' : severity === 'medium' ? 'medium' : 'low';
}

function stripCandidate(candidate: Candidate): RepositorySearchResult {
  const { searchText: _searchText, structural: _structural, target: _target, ...result } = candidate;
  return result;
}

function stableId(category: string, value: string): string {
  return createHash('sha256').update(`${category}\0${value}`).digest('hex').slice(0, 24);
}

function clean(value: string, limit: number): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, limit);
}
