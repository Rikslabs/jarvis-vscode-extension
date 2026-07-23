import { Mission } from './domain/Mission';

export const MissionType = {
  Feature: 'feature',
  BugFix: 'bug_fix',
  Refactor: 'refactor',
  Performance: 'performance',
  Security: 'security',
  Documentation: 'documentation',
  Testing: 'testing',
  Build: 'build',
  Configuration: 'configuration',
  Research: 'research',
  Mixed: 'mixed',
} as const;

export type MissionType = typeof MissionType[keyof typeof MissionType];

export const MissionComplexity = {
  Low: 'low',
  Medium: 'medium',
  High: 'high',
  VeryHigh: 'very_high',
} as const;

export type MissionComplexity =
  typeof MissionComplexity[keyof typeof MissionComplexity];

export const MissionRisk = {
  Low: 'low',
  Medium: 'medium',
  High: 'high',
} as const;

export type MissionRisk = typeof MissionRisk[keyof typeof MissionRisk];

export type RepositoryProjectLayer =
  | 'frontend'
  | 'backend'
  | 'tests'
  | 'configuration'
  | 'documentation'
  | 'mixed';

export type RepositoryImpact = 'localized' | 'moderate' | 'broad' | 'unknown';

export type RepositoryContextQuality =
  | 'complete'
  | 'partial'
  | 'insufficient'
  | 'conflicting';

export type ExecutionReadinessReasonCode =
  | 'MISSING_WORKSPACE_CONTEXT'
  | 'NO_RELEVANT_FILES'
  | 'AMBIGUOUS_OBJECTIVE'
  | 'CONTEXT_TRUNCATED'
  | 'CONFLICTING_REPOSITORY_SIGNALS'
  | 'TEST_STRATEGY_UNKNOWN'
  | 'SECURITY_CONTEXT_INSUFFICIENT';

export interface MissionAnalysis {
  readonly missionType: MissionType;
  readonly complexity: MissionComplexity;
  readonly risk: MissionRisk;
  readonly estimatedStepCount: number;
  readonly planningConfidence: number;
  readonly executionReady: boolean;
  readonly notReadyReason: string | null;
  readonly repositoryAware?: boolean;
  readonly workspaceIdentity?: string;
  readonly projectLayers?: readonly RepositoryProjectLayer[];
  readonly languages?: readonly string[];
  readonly frameworks?: readonly string[];
  readonly buildTools?: readonly string[];
  readonly testFrameworks?: readonly string[];
  readonly confirmedFiles?: readonly string[];
  readonly likelyModules?: readonly string[];
  readonly inferredAreas?: readonly string[];
  readonly repositoryImpact?: RepositoryImpact;
  readonly contextQuality?: RepositoryContextQuality;
  readonly contextTruncated?: boolean;
  readonly executionReadinessReasonCode?: ExecutionReadinessReasonCode;
}

export interface PlannedMission extends Mission {
  readonly analysis: MissionAnalysis;
}
