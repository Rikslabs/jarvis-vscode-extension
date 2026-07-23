export interface RepositoryWorkspaceIdentity {
  readonly id: string;
  readonly name: string;
  readonly root: string;
}

export interface RepositoryFileSignal {
  readonly path: string;
  readonly summary?: string;
  readonly module?: string;
  readonly layer?: string;
  readonly language?: string;
}

export interface RepositorySearchSignal {
  readonly path?: string;
  readonly symbol?: string;
  readonly summary: string;
}

export interface RepositoryPackageManifestSignal {
  readonly path: string;
  readonly name?: string;
  readonly dependencies?: readonly string[];
  readonly devDependencies?: readonly string[];
}

export interface SanitizedRepositoryPlanningContext {
  readonly sanitized: true;
  readonly workspaceIdentity?: RepositoryWorkspaceIdentity;
  readonly repositoryName?: string;
  readonly languages?: readonly string[];
  readonly frameworks?: readonly string[];
  readonly packageManifests?: readonly RepositoryPackageManifestSignal[];
  readonly relevantFiles?: readonly RepositoryFileSignal[];
  readonly searchResults?: readonly RepositorySearchSignal[];
  readonly architectureHints?: readonly string[];
  readonly testFrameworks?: readonly string[];
  readonly buildTools?: readonly string[];
  readonly securitySensitiveAreas?: readonly string[];
  readonly contextTruncated?: boolean;
  readonly criticallyTruncated?: boolean;
  readonly conflictingSignals?: readonly string[];
  readonly sanitizationWarnings?: readonly string[];
}

export interface RepositoryPlanningSecurityBoundary {
  authorize(
    context: SanitizedRepositoryPlanningContext
  ): SanitizedRepositoryPlanningContext;
}

export const RepositoryPlanningContextLimits = {
  maxFiles: 40,
  maxSearchResults: 30,
  maxPackageManifests: 10,
  maxListValues: 20,
  maxPathLength: 300,
  maxSummaryLength: 500,
  maxSymbolLength: 160,
  maxNameLength: 160,
  maxTotalBytes: 128_000,
} as const;
