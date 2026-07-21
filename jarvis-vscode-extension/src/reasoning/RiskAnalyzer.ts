import {
  ArchitectureAssessment,
  ComplexityEstimate,
  DependencySummary,
  IntentAnalysis,
  RepositoryImpactAssessment,
  RiskAssessment,
} from '../types/engineeringReasoning';

export class RiskAnalyzer {
  analyze(
    intent: IntentAnalysis,
    dependencies: DependencySummary,
    impact: RepositoryImpactAssessment,
    complexity: ComplexityEstimate,
    architecture: ArchitectureAssessment
  ): RiskAssessment {
    let score = 10;
    const factors: string[] = [];
    if (complexity.level === 'medium') {
      score += 20;
      factors.push('The mission has medium implementation complexity.');
    } else if (complexity.level === 'high') {
      score += 40;
      factors.push('The mission has high implementation complexity.');
    }
    if (impact.level === 'moderate') {
      score += 15;
      factors.push('Several repository modules may be affected.');
    } else if (impact.level === 'broad') {
      score += 30;
      factors.push('The mission may have broad repository impact.');
    }
    if (intent.taskType === 'security') {
      score += 15;
      factors.push('Security-sensitive behavior requires additional review.');
    }
    if (/\b(delete|remove|migrate|replace|breaking)\b/i.test(intent.primaryGoal)) {
      score += 20;
      factors.push('The objective contains potentially destructive or breaking changes.');
    }
    if (dependencies.externalCount >= 5) {
      score += 10;
      factors.push('The active module has several external dependencies.');
    }
    score = Math.min(100, score);
    const level = score >= 65 ? 'high' : score >= 35 ? 'medium' : 'low';
    return {
      level,
      score,
      explanation: factors.length
        ? factors.join(' ')
        : 'The requested change appears localized with limited dependency impact.',
      factors,
      confidence: Math.min(
        0.95,
        0.45 + intent.confidence * 0.25 + architecture.confidence * 0.2 +
          Math.min(0.1, dependencies.likelyAffectedModules.length * 0.02)
      ),
    };
  }
}

