import {
  ExecutionReadinessReasonCode,
  MissionAnalysis,
  MissionRisk,
  MissionType,
  PlannedMission,
  RepositoryContextQuality,
  RepositoryImpact,
  RepositoryProjectLayer,
} from '../MissionAnalysis';
import {
  MissionPlannerError,
  MissionPlannerService,
} from '../MissionPlannerService';
import { MissionStep, MissionStepStatus } from '../domain/Mission';
import {
  RepositoryFileSignal,
  RepositoryPackageManifestSignal,
  RepositoryPlanningContextLimits as Limits,
  RepositoryPlanningSecurityBoundary,
  RepositorySearchSignal,
  SanitizedRepositoryPlanningContext,
} from './RepositoryPlanningContext';

export type RepositoryPlanningErrorCode =
  | 'SECURITY_BOUNDARY_REJECTED'
  | 'SIBLING_WORKSPACE_PATH'
  | 'CONTEXT_PATH_TOO_LONG'
  | 'CONTEXT_TOO_LARGE'
  | 'INVALID_REPOSITORY_PLAN';

export class RepositoryPlanningError extends Error {
  constructor(readonly code: RepositoryPlanningErrorCode, message: string) {
    super(message);
    this.name = 'RepositoryPlanningError';
  }
}

interface NormalizedRepositorySignals {
  readonly workspaceIdentity?: string;
  readonly repositoryName?: string;
  readonly files: readonly RepositoryFileSignal[];
  readonly searchResults: readonly RepositorySearchSignal[];
  readonly packageManifests: readonly RepositoryPackageManifestSignal[];
  readonly languages: readonly string[];
  readonly frameworks: readonly string[];
  readonly architectureHints: readonly string[];
  readonly testFrameworks: readonly string[];
  readonly buildTools: readonly string[];
  readonly securitySensitiveAreas: readonly string[];
  readonly conflictingSignals: readonly string[];
  readonly contextTruncated: boolean;
  readonly criticallyTruncated: boolean;
  readonly sanitizationWarningCount: number;
}

interface RepositorySignalAnalysis {
  readonly projectLayers: readonly RepositoryProjectLayer[];
  readonly likelyModules: readonly string[];
  readonly inferredAreas: readonly string[];
  readonly repositoryImpact: RepositoryImpact;
  readonly contextQuality: RepositoryContextQuality;
  readonly executionReadinessReasonCode?: ExecutionReadinessReasonCode;
}

export class RepositoryAwareMissionPlanner {
  constructor(
    private readonly planner: MissionPlannerService,
    private readonly securityBoundary: RepositoryPlanningSecurityBoundary
  ) {}

  plan(
    objective: string,
    context: SanitizedRepositoryPlanningContext
  ): PlannedMission {
    const authorized = this.authorize(context);
    const signals = this.normalize(authorized);
    const basePlan = this.planner.plan(objective);
    const repositoryAnalysis = this.analyzeRepository(basePlan.analysis, signals);
    const analysis = this.enrichAnalysis(
      basePlan.analysis,
      signals,
      repositoryAnalysis
    );
    const planned: PlannedMission = {
      ...basePlan,
      steps: this.enrichSteps(basePlan.steps, signals, repositoryAnalysis),
      analysis,
      metadata: {
        ...basePlan.metadata,
        repositoryAware: true,
        repositoryContextQuality: repositoryAnalysis.contextQuality,
        repositoryContextTruncated: signals.contextTruncated,
        repositoryFileCount: signals.files.length,
        repositorySearchResultCount: signals.searchResults.length,
        sanitizationWarningCount: signals.sanitizationWarningCount,
      },
    };
    try {
      this.planner.validatePlan(planned);
    } catch (error) {
      if (error instanceof MissionPlannerError) {
        throw new RepositoryPlanningError(
          'INVALID_REPOSITORY_PLAN',
          'Repository-aware mission plan failed domain validation.'
        );
      }
      throw error;
    }
    return planned;
  }

  private authorize(
    context: SanitizedRepositoryPlanningContext
  ): SanitizedRepositoryPlanningContext {
    try {
      const authorized = this.securityBoundary.authorize(context);
      if (authorized.sanitized !== true) throw new Error('Context is not sanitized.');
      return authorized;
    } catch {
      throw new RepositoryPlanningError(
        'SECURITY_BOUNDARY_REJECTED',
        'Repository planning context was rejected by the security boundary.'
      );
    }
  }

  private normalize(
    context: SanitizedRepositoryPlanningContext
  ): NormalizedRepositorySignals {
    const root = context.workspaceIdentity?.root
      ? this.normalizeRoot(context.workspaceIdentity.root)
      : undefined;
    let bounded = this.exceedsStringBounds(context);
    const files = this.uniqueBy(
      (context.relevantFiles ?? []).map((file) => this.normalizeFile(file, root)),
      (file) => file.path
    );
    const searchResults = this.uniqueBy(
      (context.searchResults ?? []).map((result) => this.normalizeSearch(result, root)),
      (result) => `${result.path ?? ''}\u0000${result.symbol ?? ''}\u0000${result.summary}`
    );
    const manifests = this.uniqueBy(
      (context.packageManifests ?? []).map((manifest) =>
        this.normalizeManifest(manifest, root)
      ),
      (manifest) => manifest.path
    );
    bounded ||= files.length > Limits.maxFiles;
    bounded ||= searchResults.length > Limits.maxSearchResults;
    bounded ||= manifests.length > Limits.maxPackageManifests;

    const normalized: NormalizedRepositorySignals = {
      workspaceIdentity: context.workspaceIdentity && root
        ? this.clean(context.workspaceIdentity.id || context.workspaceIdentity.name, Limits.maxNameLength)
        : undefined,
      repositoryName: context.repositoryName
        ? this.clean(context.repositoryName, Limits.maxNameLength)
        : undefined,
      files: files.slice(0, Limits.maxFiles),
      searchResults: searchResults.slice(0, Limits.maxSearchResults),
      packageManifests: manifests.slice(0, Limits.maxPackageManifests),
      languages: this.list(context.languages),
      frameworks: this.list(context.frameworks),
      architectureHints: this.list(context.architectureHints),
      testFrameworks: this.list(context.testFrameworks),
      buildTools: this.list(context.buildTools),
      securitySensitiveAreas: this.list(context.securitySensitiveAreas),
      conflictingSignals: this.list(context.conflictingSignals),
      contextTruncated: Boolean(context.contextTruncated || bounded),
      criticallyTruncated: Boolean(context.criticallyTruncated),
      sanitizationWarningCount: Math.min(
        context.sanitizationWarnings?.length ?? 0,
        Limits.maxListValues
      ),
    };
    if (Buffer.byteLength(JSON.stringify(normalized), 'utf8') > Limits.maxTotalBytes) {
      throw new RepositoryPlanningError(
        'CONTEXT_TOO_LARGE',
        'Repository planning context exceeds the bounded total size.'
      );
    }
    return normalized;
  }

  private normalizeFile(
    file: RepositoryFileSignal,
    root?: string
  ): RepositoryFileSignal {
    return {
      path: this.relativePath(file.path, root),
      ...(file.summary
        ? { summary: this.clean(file.summary, Limits.maxSummaryLength) }
        : {}),
      ...(file.module
        ? { module: this.clean(file.module, Limits.maxNameLength) }
        : {}),
      ...(file.layer
        ? { layer: this.clean(file.layer, Limits.maxNameLength).toLowerCase() }
        : {}),
      ...(file.language
        ? { language: this.clean(file.language, Limits.maxNameLength).toLowerCase() }
        : {}),
    };
  }

  private normalizeSearch(
    result: RepositorySearchSignal,
    root?: string
  ): RepositorySearchSignal {
    return {
      ...(result.path ? { path: this.relativePath(result.path, root) } : {}),
      ...(result.symbol
        ? { symbol: this.clean(result.symbol, Limits.maxSymbolLength) }
        : {}),
      summary: this.clean(result.summary, Limits.maxSummaryLength),
    };
  }

  private normalizeManifest(
    manifest: RepositoryPackageManifestSignal,
    root?: string
  ): RepositoryPackageManifestSignal {
    return {
      path: this.relativePath(manifest.path, root),
      ...(manifest.name
        ? { name: this.clean(manifest.name, Limits.maxNameLength) }
        : {}),
      dependencies: this.list(manifest.dependencies),
      devDependencies: this.list(manifest.devDependencies),
    };
  }

  private analyzeRepository(
    mission: MissionAnalysis,
    signals: NormalizedRepositorySignals
  ): RepositorySignalAnalysis {
    const projectLayers = this.projectLayers(signals.files);
    const likelyModules = this.uniqueSorted([
      ...signals.files.map((file) => file.module ?? this.moduleFromPath(file.path)),
    ].filter(Boolean) as string[]);
    const inferredAreas = this.uniqueSorted([
      ...projectLayers,
      ...signals.frameworks.map((framework) => `${framework} application`),
      ...signals.architectureHints,
    ]);
    const repositoryImpact: RepositoryImpact = signals.files.length === 0
      ? 'unknown'
      : projectLayers.includes('mixed')
        ? 'broad'
        : signals.files.length <= 2
        ? 'localized'
        : signals.files.length <= 8
          ? 'moderate'
          : 'broad';
    const reason = this.readinessReason(mission, signals);
    const contextQuality: RepositoryContextQuality = signals.conflictingSignals.length > 0
      ? 'conflicting'
      : !signals.workspaceIdentity || signals.files.length === 0
        ? 'insufficient'
        : signals.contextTruncated
          ? 'partial'
          : 'complete';
    return {
      projectLayers,
      likelyModules,
      inferredAreas,
      repositoryImpact,
      contextQuality,
      ...(reason ? { executionReadinessReasonCode: reason } : {}),
    };
  }

  private readinessReason(
    mission: MissionAnalysis,
    signals: NormalizedRepositorySignals
  ): ExecutionReadinessReasonCode | undefined {
    if (!signals.workspaceIdentity) return 'MISSING_WORKSPACE_CONTEXT';
    if (signals.conflictingSignals.length > 0) {
      return 'CONFLICTING_REPOSITORY_SIGNALS';
    }
    if (signals.criticallyTruncated) return 'CONTEXT_TRUNCATED';
    if (mission.missionType === MissionType.Mixed) return 'AMBIGUOUS_OBJECTIVE';
    if (this.isCodeChange(mission.missionType) && signals.files.length === 0) {
      return 'NO_RELEVANT_FILES';
    }
    if (
      mission.missionType === MissionType.Security &&
      signals.securitySensitiveAreas.length === 0
    ) {
      return 'SECURITY_CONTEXT_INSUFFICIENT';
    }
    if (
      mission.risk === MissionRisk.High &&
      signals.testFrameworks.length === 0 &&
      signals.buildTools.length === 0
    ) {
      return 'TEST_STRATEGY_UNKNOWN';
    }
    return undefined;
  }

  private enrichAnalysis(
    base: MissionAnalysis,
    signals: NormalizedRepositorySignals,
    repository: RepositorySignalAnalysis
  ): MissionAnalysis {
    const reason = repository.executionReadinessReasonCode;
    return {
      ...base,
      repositoryAware: true,
      ...(signals.workspaceIdentity
        ? { workspaceIdentity: signals.workspaceIdentity }
        : {}),
      projectLayers: repository.projectLayers,
      languages: this.uniqueSorted([
        ...signals.languages,
        ...signals.files.map((file) => file.language).filter(Boolean) as string[],
      ]),
      frameworks: signals.frameworks,
      buildTools: signals.buildTools,
      testFrameworks: signals.testFrameworks,
      confirmedFiles: signals.files.map((file) => file.path),
      likelyModules: repository.likelyModules,
      inferredAreas: repository.inferredAreas,
      repositoryImpact: repository.repositoryImpact,
      contextQuality: repository.contextQuality,
      contextTruncated: signals.contextTruncated,
      executionReady: base.executionReady && reason === undefined,
      notReadyReason: reason ? this.reasonText(reason) : base.notReadyReason,
      ...(reason ? { executionReadinessReasonCode: reason } : {}),
    };
  }

  private enrichSteps(
    steps: readonly MissionStep[],
    signals: NormalizedRepositorySignals,
    repository: RepositorySignalAnalysis
  ): readonly MissionStep[] {
    const firstFile = signals.files[0]?.path;
    const testFile = signals.files.find((file) =>
      /(^|\/)(tests?|__tests__)(\/|$)|\.(?:test|spec)\.[^/]+$/i.test(file.path)
    )?.path;
    const symbols = this.uniqueSorted(
      signals.searchResults.map((result) => result.symbol).filter(Boolean) as string[]
    ).slice(0, 2);
    return steps.map((step) => {
      const phase = step.metadata.phase;
      if (phase === 'inspect' && firstFile) {
        return this.describeStep(
          step,
          `Inspect ${firstFile}`,
          `Review the confirmed file ${firstFile} and its current responsibilities.`
        );
      }
      if (phase === 'dependencies' && symbols.length > 0) {
        return this.describeStep(
          step,
          `Review ${symbols.join(' and ')} dependencies`,
          `Trace the confirmed repository symbols ${symbols.join(' and ')} without expanding beyond supplied context.`
        );
      }
      if (phase === 'locate' && repository.likelyModules.length > 0) {
        const modules = repository.likelyModules.slice(0, 2).join(' and ');
        return this.describeStep(
          step,
          `Review ${modules} modules`,
          `Assess the likely affected modules ${modules} from the supplied repository signals.`
        );
      }
      if (phase === 'changes' && repository.projectLayers.length > 0) {
        const layers = repository.projectLayers.join(' and ');
        return this.describeStep(
          step,
          `Plan updates to ${layers} areas`,
          `Define changes limited to the confirmed ${layers} repository scope.`
        );
      }
      if (phase === 'testing' && testFile) {
        return this.describeStep(
          step,
          `Inspect existing tests in ${testFile}`,
          `Use the confirmed test file ${testFile} to plan focused regression coverage.`
        );
      }
      if (phase === 'testing' && signals.testFrameworks.length > 0) {
        const frameworks = signals.testFrameworks.slice(0, 2).join(' and ');
        return this.describeStep(
          step,
          `Plan ${frameworks} testing`,
          `Plan focused coverage using the detected test framework signals: ${frameworks}.`
        );
      }
      if ((phase === 'validation' || phase === 'prepare') && signals.buildTools.length > 0) {
        const tools = signals.buildTools.slice(0, 2).join(' and ');
        return this.describeStep(
          step,
          `Plan validation with ${tools}`,
          `Define non-executing validation expectations for the detected build tools: ${tools}.`
        );
      }
      return step;
    });
  }

  private describeStep(
    step: MissionStep,
    title: string,
    description: string
  ): MissionStep {
    return { ...step, title, description, status: MissionStepStatus.Pending };
  }

  private projectLayers(
    files: readonly RepositoryFileSignal[]
  ): readonly RepositoryProjectLayer[] {
    const layers = new Set<RepositoryProjectLayer>();
    files.forEach((file) => {
      const explicit = file.layer?.toLowerCase();
      if (explicit && this.isProjectLayer(explicit)) layers.add(explicit);
      const path = file.path.toLowerCase();
      if (/(^|\/)(frontend|client|ui|components?)(\/|$)/.test(path)) layers.add('frontend');
      if (/(^|\/)(backend|server|api|routes?|services?)(\/|$)/.test(path)) layers.add('backend');
      if (/(^|\/)(tests?|__tests__)(\/|$)|\.(test|spec)\./.test(path)) layers.add('tests');
      if (/(^|\/)(config|configuration)(\/|$)|(^|\/)(package\.json|tsconfig\.json)$/.test(path)) layers.add('configuration');
      if (/(^|\/)(docs?)(\/|$)|(^|\/)(readme|changelog)/.test(path)) layers.add('documentation');
    });
    if (layers.has('frontend') && layers.has('backend')) return ['mixed'];
    return [...layers].sort();
  }

  private isProjectLayer(value: string): value is RepositoryProjectLayer {
    return ['frontend', 'backend', 'tests', 'configuration', 'documentation', 'mixed']
      .includes(value);
  }

  private isCodeChange(type: MissionType): boolean {
    return type !== MissionType.Documentation && type !== MissionType.Research;
  }

  private reasonText(code: ExecutionReadinessReasonCode): string {
    const reasons: Record<ExecutionReadinessReasonCode, string> = {
      MISSING_WORKSPACE_CONTEXT: 'Selected workspace context is missing.',
      NO_RELEVANT_FILES: 'No relevant files were confirmed for this code-change objective.',
      AMBIGUOUS_OBJECTIVE: 'The objective combines multiple engineering concerns.',
      CONTEXT_TRUNCATED: 'Repository context was critically truncated.',
      CONFLICTING_REPOSITORY_SIGNALS: 'Repository signals conflict and require clarification.',
      TEST_STRATEGY_UNKNOWN: 'High-risk work lacks build and test strategy signals.',
      SECURITY_CONTEXT_INSUFFICIENT: 'Security-sensitive work lacks sufficient repository context.',
    };
    return reasons[code];
  }

  private relativePath(value: string, root?: string): string {
    const normalized = value.replace(/\\/g, '/').replace(/\/{2,}/g, '/').trim();
    if (normalized.length > Limits.maxPathLength) {
      throw new RepositoryPlanningError(
        'CONTEXT_PATH_TOO_LONG',
        'Repository planning context contains a path exceeding the allowed length.'
      );
    }
    const comparable = normalized.toLowerCase();
    const comparableRoot = root?.toLowerCase();
    let relative = normalized;
    if (this.isAbsolutePath(normalized)) {
      if (!root || (comparable !== comparableRoot && !comparable.startsWith(`${comparableRoot}/`))) {
        throw new RepositoryPlanningError(
          'SIBLING_WORKSPACE_PATH',
          'Repository planning context contains a path outside the selected workspace.'
        );
      }
      relative = normalized.slice(root.length).replace(/^\//, '');
    }
    if (
      !relative ||
      relative.startsWith('/') ||
      relative.split('/').some((segment) => segment === '..')
    ) {
      throw new RepositoryPlanningError(
        'SIBLING_WORKSPACE_PATH',
        'Repository planning context contains a path outside the selected workspace.'
      );
    }
    return relative;
  }

  private normalizeRoot(value: string): string {
    return value.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/$/, '');
  }

  private isAbsolutePath(value: string): boolean {
    return /^[a-z]:\//i.test(value) || value.startsWith('/');
  }

  private moduleFromPath(path: string): string {
    const parts = path.split('/');
    return parts.length > 1 ? parts.slice(0, Math.min(2, parts.length - 1)).join('/') : '';
  }

  private list(values: readonly string[] | undefined): readonly string[] {
    return this.uniqueSorted(
      (values ?? []).map((value) => this.clean(value, Limits.maxNameLength)).filter(Boolean)
    ).slice(0, Limits.maxListValues);
  }

  private clean(value: string, maximum: number): string {
    return value.replace(/\s+/g, ' ').trim().slice(0, maximum);
  }

  private uniqueSorted(values: readonly string[]): string[] {
    return [...new Set(values)].sort((left, right) => left.localeCompare(right, 'en'));
  }

  private uniqueBy<T>(values: readonly T[], key: (value: T) => string): T[] {
    const ordered = [...values].sort((left, right) => {
      const keyOrder = key(left).localeCompare(key(right), 'en', { sensitivity: 'base' });
      return keyOrder || JSON.stringify(left).localeCompare(JSON.stringify(right), 'en');
    });
    const unique = new Map<string, T>();
    ordered.forEach((value) => {
      const normalizedKey = key(value).toLowerCase();
      if (!unique.has(normalizedKey)) unique.set(normalizedKey, value);
    });
    return [...unique.values()];
  }

  private exceedsStringBounds(context: SanitizedRepositoryPlanningContext): boolean {
    const exceeds = (value: string | undefined, maximum: number): boolean =>
      Boolean(value && value.replace(/\s+/g, ' ').trim().length > maximum);
    const lists = [
      context.languages,
      context.frameworks,
      context.architectureHints,
      context.testFrameworks,
      context.buildTools,
      context.securitySensitiveAreas,
      context.conflictingSignals,
      context.sanitizationWarnings,
    ];
    return Boolean(
      lists.some((values) => (values?.length ?? 0) > Limits.maxListValues) ||
      (context.relevantFiles ?? []).some((file) =>
        exceeds(file.summary, Limits.maxSummaryLength) ||
        exceeds(file.module, Limits.maxNameLength) ||
        exceeds(file.layer, Limits.maxNameLength) ||
        exceeds(file.language, Limits.maxNameLength)
      ) ||
      (context.searchResults ?? []).some((result) =>
        exceeds(result.summary, Limits.maxSummaryLength) ||
        exceeds(result.symbol, Limits.maxSymbolLength)
      ) ||
      (context.packageManifests ?? []).some((manifest) =>
        exceeds(manifest.name, Limits.maxNameLength)
      )
    );
  }
}
