import type { EngineeringMissionContext } from './engineeringAgent';

export type EngineeringTaskType =
  | 'feature'
  | 'bug_fix'
  | 'refactor'
  | 'testing'
  | 'documentation'
  | 'configuration'
  | 'performance'
  | 'security'
  | 'maintenance'
  | 'unknown';

export type EngineeringComplexityLevel = 'low' | 'medium' | 'high';
export type EngineeringRiskLevel = 'low' | 'medium' | 'high';
export type RepositoryImpactLevel = 'localized' | 'moderate' | 'broad';

export interface EngineeringReasoningInput {
  objective: string;
  context: EngineeringMissionContext;
}

export interface IntentAnalysis {
  taskType: EngineeringTaskType;
  primaryGoal: string;
  keywords: string[];
  constraints: string[];
  confidence: number;
}

export interface AnalyzedDependency {
  name: string;
  kind: 'internal' | 'external';
  referencedBy: string;
}

export interface DependencySummary {
  dependencies: AnalyzedDependency[];
  internalCount: number;
  externalCount: number;
  likelyAffectedModules: string[];
}

export interface ArchitectureAssessment {
  style:
    | 'vscode_extension'
    | 'frontend'
    | 'backend'
    | 'full_stack'
    | 'library'
    | 'service'
    | 'unknown';
  technologies: string[];
  evidence: string[];
  confidence: number;
}

export interface RepositoryImpactAssessment {
  level: RepositoryImpactLevel;
  estimatedFiles: number;
  affectedModules: string[];
  explanation: string;
}

export interface ComplexityEstimate {
  level: EngineeringComplexityLevel;
  score: number;
  factors: string[];
}

export interface RiskAssessment {
  level: EngineeringRiskLevel;
  score: number;
  explanation: string;
  factors: string[];
  confidence: number;
}

export interface EngineeringRecommendation {
  strategy: string;
  steps: string[];
  validationFocus: string[];
}

export interface EngineeringReasoningReport {
  intent: IntentAnalysis;
  filesAnalyzed: string[];
  dependencies: DependencySummary;
  complexity: ComplexityEstimate;
  risk: RiskAssessment;
  architecture: ArchitectureAssessment;
  impact: RepositoryImpactAssessment;
  recommendation: EngineeringRecommendation;
}
