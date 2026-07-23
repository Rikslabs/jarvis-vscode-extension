import type { RepositorySearchCategory, RepositorySearchModel, RepositorySearchSources } from '../services/RepositorySearchService';
import { RepositorySearchService } from '../services/RepositorySearchService';

export interface RepositorySearchHost {
  readonly currentRevision: number;
  getRepositorySearchSources(): RepositorySearchSources | undefined;
  publishRepositorySearch(model: RepositorySearchModel): void;
}

export interface RepositoryNavigator {
  openConfirmedFile(repositoryId: string, relativePath: string): Promise<boolean>;
}

export type RepositorySearchRequest = {
  readonly revision: number;
  readonly repositoryId: string;
  readonly repositoryFingerprint: string;
} & ({ readonly type: 'search'; readonly query: string; readonly category?: RepositorySearchCategory } |
  { readonly type: 'navigate'; readonly resultId: string });

export class RepositorySearchController {
  private current?: RepositorySearchModel;

  constructor(
    private readonly host: RepositorySearchHost,
    private readonly search: RepositorySearchService,
    private readonly navigator: RepositoryNavigator
  ) {}

  async handle(request: RepositorySearchRequest): Promise<void> {
    const sources = this.host.getRepositorySearchSources();
    if (!sources || request.revision !== this.host.currentRevision || request.repositoryId !== sources.intelligence.workspaceId || request.repositoryFingerprint !== sources.architecture.snapshotKey) return;
    if (request.type === 'search') {
      this.current = this.search.search(sources, request.query, request.category);
      this.host.publishRepositorySearch(this.current);
      return;
    }
    const result = this.current?.results.find((item) => item.id === request.resultId);
    if (!result || this.current?.repositoryId !== request.repositoryId || this.current.repositoryFingerprint !== request.repositoryFingerprint) return;
    if (result.navigation === 'open_file') {
      const path = this.search.navigationTarget(sources, result.id);
      if (!path || !sources.intelligence.confirmedFiles.includes(path) || !await this.navigator.openConfirmedFile(request.repositoryId, path)) return;
    }
    this.current = { ...this.current, selectedResultId: result.id };
    this.host.publishRepositorySearch(this.current);
  }
}
