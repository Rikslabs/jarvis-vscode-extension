import { ArchitectureAnalyzer } from './ArchitectureAnalyzer';
import { DependencyAnalyzer, workspaceRelativePath } from './DependencyAnalyzer';
import { IntentAnalyzer } from './IntentAnalyzer';
import { RecommendationEngine } from './RecommendationEngine';
import { RiskAnalyzer } from './RiskAnalyzer';
import {
  ComplexityEstimate,
  EngineeringReasoningInput,
  EngineeringReasoningReport,
  RepositoryImpactAssessment,
} from '../types/engineeringReasoning';
import { PromptSecurityService } from '../security/PromptSecurityService';

export class EngineeringReasoner {
  constructor(
    private readonly intentAnalyzer = new IntentAnalyzer(),
    private readonly dependencyAnalyzer = new DependencyAnalyzer(),
    private readonly riskAnalyzer = new RiskAnalyzer(),
    private readonly architectureAnalyzer = new ArchitectureAnalyzer(),
    private readonly recommendationEngine = new RecommendationEngine(),
    private readonly promptSecurity = new PromptSecurityService()
  ) {}

  analyze(input: EngineeringReasoningInput): EngineeringReasoningReport {
    const safeContext = this.promptSecurity.sanitizeReasoningContext(input.context).value;
    const safeObjective = this.promptSecurity.sanitizeText(input.objective, {
      maxLines: 100,
      maxBytes: 50_000,
    }).value;
    const safeInput = { ...input, objective: safeObjective, context: safeContext };
    const intent = this.intentAnalyzer.analyze(safeObjective);
    const dependencies = this.dependencyAnalyzer.analyze(safeContext);
    const architecture = this.architectureAnalyzer.analyze(safeContext);
    const filesAnalyzed = this.filesAnalyzed(safeInput);
    const impact = this.estimateImpact(dependencies.likelyAffectedModules, filesAnalyzed);
    const complexity = this.estimateComplexity(
      intent.taskType,
      impact,
      dependencies.dependencies.length,
      safeContext.selectedText?.text.split(/\r?\n/).length ?? 0
    );
    const risk = this.riskAnalyzer.analyze(
      intent,
      dependencies,
      impact,
      complexity,
      architecture
    );
    const recommendation = this.recommendationEngine.recommend(
      intent,
      dependencies,
      complexity,
      risk,
      architecture
    );
    return {
      intent,
      filesAnalyzed,
      dependencies,
      complexity,
      risk,
      architecture,
      impact,
      recommendation,
    };
  }

  private filesAnalyzed(input: EngineeringReasoningInput): string[] {
    const root = input.context.workspace.root;
    return [...new Set([
      ...(input.context.activeFile ? [input.context.activeFile.absolutePath] : []),
      ...input.context.relevantSearchResults.map((result) => result.path),
    ].map((file) => workspaceRelativePath(root, file)).filter((file): file is string => !!file))].sort();
  }

  private estimateImpact(
    modules: string[],
    filesAnalyzed: string[]
  ): RepositoryImpactAssessment {
    const estimatedFiles = Math.max(1, filesAnalyzed.length || modules.length);
    const level = estimatedFiles >= 6 || modules.length >= 4
      ? 'broad'
      : estimatedFiles >= 3 || modules.length >= 2
        ? 'moderate'
        : 'localized';
    return {
      level,
      estimatedFiles,
      affectedModules: modules,
      explanation: `${estimatedFiles} known file(s) across ${modules.length || 1} likely module(s) informed the estimate.`,
    };
  }

  private estimateComplexity(
    taskType: string,
    impact: RepositoryImpactAssessment,
    dependencyCount: number,
    selectedLines: number
  ): ComplexityEstimate {
    let score = 15;
    const factors: string[] = [];
    if (impact.level === 'moderate') {
      score += 20;
      factors.push('The change may span multiple files or modules.');
    } else if (impact.level === 'broad') {
      score += 40;
      factors.push('The change has broad repository impact.');
    }
    if (dependencyCount >= 5) {
      score += 15;
      factors.push('The active module has several dependencies.');
    }
    if (['refactor', 'security', 'performance'].includes(taskType)) {
      score += 15;
      factors.push(`${taskType.replace('_', ' ')} work requires additional engineering judgment.`);
    }
    if (selectedLines > 0 && selectedLines <= 50) {
      score -= 5;
      factors.push('A focused code selection narrows the immediate scope.');
    }
    score = Math.max(0, Math.min(100, score));
    return {
      level: score >= 65 ? 'high' : score >= 35 ? 'medium' : 'low',
      score,
      factors,
    };
  }
}
