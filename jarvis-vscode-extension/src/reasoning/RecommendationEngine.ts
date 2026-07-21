import {
  ArchitectureAssessment,
  ComplexityEstimate,
  DependencySummary,
  EngineeringRecommendation,
  IntentAnalysis,
  RiskAssessment,
} from '../types/engineeringReasoning';

export class RecommendationEngine {
  recommend(
    intent: IntentAnalysis,
    dependencies: DependencySummary,
    complexity: ComplexityEstimate,
    risk: RiskAssessment,
    architecture: ArchitectureAssessment
  ): EngineeringRecommendation {
    const steps = [
      'Confirm the smallest set of files required by the validated mission plan.',
      'Preserve existing module boundaries and reuse established services.',
      'Preview every complete-file proposal before requesting approval.',
      'Run the applicable whitelisted verification checks after approved edits.',
    ];
    if (dependencies.internalCount > 0) {
      steps.splice(1, 0, 'Review internal imports and downstream consumers before proposing changes.');
    }
    if (risk.level === 'high') {
      steps.splice(0, 0, 'Split the work into the smallest independently reviewable change set.');
    }
    const validationFocus = [
      ...(architecture.technologies.includes('TypeScript') ? ['Type safety and compiler diagnostics'] : []),
      ...(architecture.technologies.includes('Python') ? ['Python syntax compilation'] : []),
      ...(intent.taskType === 'bug_fix' ? ['Regression coverage for the reported failure'] : []),
      ...(intent.taskType === 'security' ? ['Input boundaries and secret handling'] : []),
      ...(complexity.level === 'high' ? ['Cross-module behavior and unchanged public contracts'] : []),
    ];
    return {
      strategy: `${risk.level === 'high' ? 'Incremental' : 'Focused'} ${intent.taskType.replace('_', ' ')} implementation within the detected ${architecture.style.replace(/_/g, ' ')} architecture.`,
      steps,
      validationFocus: validationFocus.length
        ? [...new Set(validationFocus)].sort()
        : ['Existing behavior and project health'],
    };
  }
}

