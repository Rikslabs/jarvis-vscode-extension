import type { CodeReviewResult, RepositoryArchitectureGraph, RepositoryImpactAnalysis, RepositoryIntelligenceSnapshot, RepositoryIntelligenceService } from '../services/RepositoryIntelligenceService';

export interface RepositoryIntelligenceHost {
  readonly currentRevision: number;
  publishRepositoryIntelligence(snapshot: RepositoryIntelligenceSnapshot, architecture?: RepositoryArchitectureGraph): void;
  publishCodeReview(review: CodeReviewResult | undefined): void;
  publishImpactAnalysis(impact: RepositoryImpactAnalysis | undefined): void;
}

export interface MarkdownReportExporter { export(markdown: string): Promise<void>; }

export const ARCHITECTURE_CACHE_LIMIT = 10;
export const CODE_REVIEW_CACHE_LIMIT = 20;
export const IMPACT_CACHE_LIMIT = 50;

export class RepositoryIntelligenceController {
  private current?: RepositoryIntelligenceSnapshot;
  private generation = 0;
  private activeRefresh?: Promise<void>;
  private readonly reviews = new Map<string, CodeReviewResult>();
  private readonly architectures = new Map<string, RepositoryArchitectureGraph>();
  private readonly impacts = new Map<string, RepositoryImpactAnalysis>();
  private currentReview?: CodeReviewResult;
  private currentArchitecture?: RepositoryArchitectureGraph;

  constructor(private readonly host: RepositoryIntelligenceHost, private readonly intelligence: RepositoryIntelligenceService, private readonly exporter?: MarkdownReportExporter) {}

  async refresh(revision?: number): Promise<void> {
    if (this.activeRefresh || (revision !== undefined && revision !== this.host.currentRevision)) return;
    const operation = Promise.resolve().then(() => this.performRefresh());
    this.activeRefresh = operation;
    try { await operation; } finally { if (this.activeRefresh === operation) this.activeRefresh = undefined; }
  }

  private async performRefresh(): Promise<void> {
    const generation = ++this.generation;
    const hasValidSnapshot = this.current !== undefined && ['ready', 'partial', 'stale'].includes(this.current.state);
    this.currentReview = undefined;
    this.host.publishCodeReview(undefined);
    if (!hasValidSnapshot) this.currentArchitecture = undefined;
    this.host.publishImpactAnalysis(undefined);
    if (!hasValidSnapshot) {
      this.host.publishRepositoryIntelligence(this.intelligence.loading(this.current?.workspaceId ?? 'workspace'));
    }
    const snapshot = await this.intelligence.analyze();
    if (generation !== this.generation) return;
    // Guard: do not replace a valid non-empty snapshot with an empty result
    // from a transient refresh while the same workspace remains active.
    // This prevents the UI from clearing when the webview is recreated
    // or when a temporary initialization race produces an empty snapshot.
    if (
      this.current &&
      this.current.state !== 'empty' &&
      this.current.state !== 'loading' &&
      this.current.state !== 'failed' &&
      snapshot.state === 'empty' &&
      this.current.workspaceId === snapshot.workspaceId
    ) {
      return;
    }
    this.current = snapshot;
    const cacheKey = `${snapshot.workspaceId}:${snapshot.generatedAt}`;
    const architecture = this.architectures.get(cacheKey) ?? this.intelligence.architecture(snapshot);
    if (!this.architectures.has(cacheKey)) {
      if (this.architectures.size >= ARCHITECTURE_CACHE_LIMIT) this.architectures.delete(this.architectures.keys().next().value as string);
      this.architectures.set(cacheKey, architecture);
    }
    this.currentArchitecture = architecture;
    this.host.publishRepositoryIntelligence(snapshot, architecture);
  }

  review(revision: number, selectedFiles: readonly string[]): void {
    if (revision !== this.host.currentRevision || !this.current || !['ready', 'partial'].includes(this.current.state)) return;
    const requested = [...new Set(selectedFiles)].sort();
    const cacheKey = `${this.current.workspaceId}:${this.current.generatedAt}:${requested.join('\0')}`;
    const review = this.reviews.get(cacheKey) ?? this.intelligence.review(this.current, requested);
    this.currentReview = review;
    if (!this.reviews.has(cacheKey)) {
      if (this.reviews.size >= CODE_REVIEW_CACHE_LIMIT) this.reviews.delete(this.reviews.keys().next().value as string);
      this.reviews.set(cacheKey, review);
    }
    this.host.publishCodeReview(this.currentReview);
  }

  async exportReview(revision: number): Promise<void> {
    if (revision !== this.host.currentRevision || !this.currentReview || !this.exporter) return;
    await this.exporter.export(this.intelligence.toMarkdown(this.currentReview));
  }

  analyzeImpact(revision: number, nodeId: string): void {
    if (revision !== this.host.currentRevision || !this.current || !this.currentArchitecture || !this.currentArchitecture.nodes.some((node) => node.id === nodeId)) return;
    const cacheKey = `${this.current.workspaceId}:${this.current.generatedAt}:${this.currentArchitecture.snapshotKey}:${nodeId}`;
    const impact = this.impacts.get(cacheKey) ?? this.intelligence.impact(this.currentArchitecture, nodeId);
    if (!impact) return;
    if (!this.impacts.has(cacheKey)) {
      if (this.impacts.size >= IMPACT_CACHE_LIMIT) this.impacts.delete(this.impacts.keys().next().value as string);
      this.impacts.set(cacheKey, impact);
    }
    this.host.publishImpactAnalysis(impact);
  }

  invalidate(): void {
    if (!this.current || this.current.state === 'loading') return;
    this.current = this.intelligence.stale(this.current);
    this.reviews.clear();
    this.architectures.clear();
    this.impacts.clear();
    this.currentReview = undefined;
    this.currentArchitecture = undefined;
    this.host.publishCodeReview(undefined);
    this.host.publishImpactAnalysis(undefined);
    this.host.publishRepositoryIntelligence(this.current);
  }

  async workspaceChanged(): Promise<void> {
    this.generation++;
    this.current = undefined;
    this.reviews.clear();
    this.architectures.clear();
    this.impacts.clear();
    this.currentReview = undefined;
    this.currentArchitecture = undefined;
    this.host.publishCodeReview(undefined);
    this.host.publishImpactAnalysis(undefined);
    this.host.publishRepositoryIntelligence(this.intelligence.loading('workspace'));
    const previous = this.activeRefresh;
    if (previous) {
      await previous;
      if (this.activeRefresh === previous) this.activeRefresh = undefined;
    }
    await this.refresh();
  }
}
