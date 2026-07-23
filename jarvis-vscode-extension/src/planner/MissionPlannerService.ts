import {
  Mission,
  MissionStatus,
  MissionStep,
  createMission,
  createMissionStep,
} from './domain/Mission';
import { MissionStateMachine } from './domain/MissionStateMachine';
import {
  MissionValidationIssue,
  validateMission,
} from './domain/MissionValidation';
import {
  MissionAnalysis,
  MissionComplexity,
  MissionRisk,
  MissionType,
  PlannedMission,
} from './MissionAnalysis';

const ANALYSIS_VERSION = '1';
const PLANNER_VERSION = '0.7.0-stage2';
const CREATED_BY = 'jarvis-mission-planner';

interface StepTemplate {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly dependsOn: readonly string[];
}

const TYPE_SIGNALS: ReadonlyArray<readonly [Exclude<MissionType, 'mixed'>, RegExp]> = [
  [MissionType.Feature, /\b(add|create|implement|introduce|support|new feature)\b/i],
  [MissionType.BugFix, /\b(fix|bug|defect|crash|exception|memory leak|incorrect|broken)\b/i],
  [MissionType.Refactor, /\b(refactor|restructure|reorganize|clean up|decouple)\b/i],
  [MissionType.Performance, /\b(performance|optimi[sz]e|latency|throughput|slow|speed up)\b/i],
  [MissionType.Security, /\b(security|secure|vulnerability|cve|encrypt|permission|credential theft|hardening)\b/i],
  [MissionType.Documentation, /\b(documentation|docs|readme|guide|tutorial)\b/i],
  [MissionType.Testing, /\b(test|tests|testing|coverage|specs?)\b/i],
  [MissionType.Build, /\b(build|bundl|compile|dependency upgrade|upgrade (?:react|node|typescript))\b/i],
  [MissionType.Configuration, /\b(config|configuration|settings?|environment variable)\b/i],
  [MissionType.Research, /\b(research|investigate|explore|evaluate|spike|analy[sz]e options)\b/i],
];

const COMPLEXITY_ORDER = [
  MissionComplexity.Low,
  MissionComplexity.Medium,
  MissionComplexity.High,
  MissionComplexity.VeryHigh,
] as const;

const HIGH_RISK_TYPES: ReadonlySet<MissionType> = new Set([
  MissionType.Security,
  MissionType.Performance,
  MissionType.Mixed,
]);

const MEDIUM_RISK_TYPES: ReadonlySet<MissionType> = new Set([
  MissionType.Feature,
  MissionType.BugFix,
  MissionType.Refactor,
  MissionType.Build,
  MissionType.Configuration,
]);

export type MissionPlannerErrorCode = 'empty_objective' | 'invalid_plan';

export class MissionPlannerError extends Error {
  constructor(
    readonly code: MissionPlannerErrorCode,
    message: string,
    readonly validationErrors: readonly MissionValidationIssue[] = []
  ) {
    super(message);
    this.name = 'MissionPlannerError';
  }
}

export class MissionPlannerService {
  private readonly planningTimestamp: string;

  constructor(planningTimestamp = new Date().toISOString()) {
    this.planningTimestamp = planningTimestamp;
  }

  plan(objective: string): PlannedMission {
    const normalizedObjective = objective.replace(/\s+/g, ' ').trim();
    if (!normalizedObjective) {
      throw new MissionPlannerError(
        'empty_objective',
        'Mission objective must not be empty.'
      );
    }

    const missionType = this.classifyMissionType(normalizedObjective);
    const complexity = this.estimateComplexity(normalizedObjective, missionType);
    const risk = this.estimateRisk(normalizedObjective, missionType);
    const templates = this.stepTemplates(complexity);
    const analysis = this.analyze(
      normalizedObjective,
      missionType,
      complexity,
      risk,
      templates.length
    );
    const missionId = this.missionId(normalizedObjective);
    const steps = this.createSteps(missionId, templates, missionType);
    const draft = createMission({
      id: missionId,
      title: this.missionTitle(normalizedObjective),
      objective: normalizedObjective,
      createdAt: this.planningTimestamp,
      steps,
      metadata: {
        analysisVersion: ANALYSIS_VERSION,
        plannerVersion: PLANNER_VERSION,
        createdBy: CREATED_BY,
        estimatedComplexity: complexity,
        estimatedRisk: risk,
        planningTimestamp: this.planningTimestamp,
      },
    });
    const stateMachine = new MissionStateMachine(() => this.planningTimestamp);
    const planning = stateMachine.transitionMission(draft, MissionStatus.Planning);
    const ready = stateMachine.transitionMission(planning, MissionStatus.Ready);
    const planned: PlannedMission = {
      ...ready,
      currentStepId: steps[0]?.id ?? null,
      analysis,
    };
    this.validatePlan(planned);
    return planned;
  }

  validatePlan(mission: Mission): void {
    const validation = validateMission(mission);
    if (!validation.valid) {
      throw new MissionPlannerError(
        'invalid_plan',
        `Mission plan validation failed with ${validation.errors.length} error(s).`,
        validation.errors
      );
    }
  }

  private classifyMissionType(objective: string): MissionType {
    const matches = TYPE_SIGNALS
      .filter(([, pattern]) => pattern.test(objective))
      .map(([type]) => type);
    const unique = [...new Set(matches)];
    if (unique.length > 1) return MissionType.Mixed;
    return unique[0] ?? MissionType.Research;
  }

  private estimateComplexity(
    objective: string,
    missionType: MissionType
  ): MissionComplexity {
    const base: Record<MissionType, number> = {
      [MissionType.Feature]: 1,
      [MissionType.BugFix]: 1,
      [MissionType.Refactor]: 1,
      [MissionType.Performance]: 2,
      [MissionType.Security]: 2,
      [MissionType.Documentation]: 0,
      [MissionType.Testing]: 1,
      [MissionType.Build]: 1,
      [MissionType.Configuration]: 1,
      [MissionType.Research]: 0,
      [MissionType.Mixed]: 2,
    };
    let score = base[missionType];
    if (/\b(system-wide|across the (?:repository|codebase)|migration|architecture|breaking change)\b/i.test(objective)) {
      score++;
    }
    if (objective.split(' ').length > 24) score++;
    if (/\b(simple|small|minor|single file|typo)\b/i.test(objective)) score--;
    return COMPLEXITY_ORDER[Math.max(0, Math.min(3, score))];
  }

  private estimateRisk(objective: string, missionType: MissionType): MissionRisk {
    if (
      HIGH_RISK_TYPES.has(missionType) ||
      /\b(production|data migration|breaking change|credentials?|payments?|authorization)\b/i.test(objective)
    ) {
      return MissionRisk.High;
    }
    if (MEDIUM_RISK_TYPES.has(missionType)) {
      return MissionRisk.Medium;
    }
    return MissionRisk.Low;
  }

  private analyze(
    objective: string,
    missionType: MissionType,
    complexity: MissionComplexity,
    risk: MissionRisk,
    estimatedStepCount: number
  ): MissionAnalysis {
    const explicitSignalCount = TYPE_SIGNALS.filter(([, pattern]) =>
      pattern.test(objective)
    ).length;
    const complexityPenalty = COMPLEXITY_ORDER.indexOf(complexity) * 4;
    const planningConfidence = Math.max(
      0,
      Math.min(100, (explicitSignalCount === 1 ? 94 : explicitSignalCount > 1 ? 78 : 68) - complexityPenalty)
    );
    const notReadyReason = missionType === MissionType.Research
      ? 'Research findings are required before implementation can be planned.'
      : missionType === MissionType.Mixed
        ? 'The objective combines multiple engineering concerns and requires scope confirmation.'
        : complexity === MissionComplexity.VeryHigh
          ? 'Very-high-complexity work requires additional decomposition and review.'
          : null;
    return {
      missionType,
      complexity,
      risk,
      estimatedStepCount,
      planningConfidence,
      executionReady: notReadyReason === null,
      notReadyReason,
    };
  }

  private stepTemplates(complexity: MissionComplexity): readonly StepTemplate[] {
    const inspect: StepTemplate = {
      key: 'inspect',
      title: 'Inspect existing implementation',
      description: 'Understand the current behavior and relevant engineering constraints.',
      dependsOn: [],
    };
    const locate: StepTemplate = {
      key: 'locate',
      title: 'Locate affected modules',
      description: 'Identify the modules and boundaries likely to be affected.',
      dependsOn: ['inspect'],
    };
    const dependencies: StepTemplate = {
      key: 'dependencies',
      title: 'Identify dependencies',
      description: 'Map internal and external dependencies that constrain the change.',
      dependsOn: ['locate'],
    };
    const changes: StepTemplate = {
      key: 'changes',
      title: 'Determine required changes',
      description: 'Define the minimal implementation changes needed for the objective.',
      dependsOn: complexity === MissionComplexity.Low
        ? ['locate']
        : ['locate', 'dependencies'],
    };
    const risks: StepTemplate = {
      key: 'risks',
      title: 'Estimate risks',
      description: 'Evaluate compatibility, security, regression, and operational risks.',
      dependsOn: ['changes'],
    };
    const testing: StepTemplate = {
      key: 'testing',
      title: 'Plan testing',
      description: 'Specify focused tests and regression checks for the planned change.',
      dependsOn: complexity === MissionComplexity.Low
        ? ['changes']
        : ['changes', 'risks'],
    };
    const validation: StepTemplate = {
      key: 'validation',
      title: 'Plan validation and review',
      description: 'Define review gates and evidence required before implementation is accepted.',
      dependsOn: ['testing'],
    };
    const rollout: StepTemplate = {
      key: 'rollout',
      title: 'Plan rollout and recovery',
      description: 'Define sequencing, compatibility, and recovery considerations.',
      dependsOn: ['testing', 'validation'],
    };
    const finalDependency = complexity === MissionComplexity.VeryHigh
      ? 'rollout'
      : complexity === MissionComplexity.High
        ? 'validation'
        : 'testing';
    const prepare: StepTemplate = {
      key: 'prepare',
      title: 'Prepare implementation',
      description: 'Produce an ordered, reviewable implementation outline without executing it.',
      dependsOn: [finalDependency],
    };

    if (complexity === MissionComplexity.Low) {
      return [inspect, locate, changes, testing, prepare];
    }
    const templates = [inspect, locate, dependencies, changes, risks, testing];
    if (complexity === MissionComplexity.High) return [...templates, validation, prepare];
    if (complexity === MissionComplexity.VeryHigh) {
      return [...templates, validation, rollout, prepare];
    }
    return [...templates, prepare];
  }

  private createSteps(
    missionId: string,
    templates: readonly StepTemplate[],
    missionType: MissionType
  ): readonly MissionStep[] {
    const ids = new Map(
      templates.map((template, index) => [
        template.key,
        `${missionId}-step-${String(index + 1).padStart(2, '0')}-${template.key}`,
      ])
    );
    return templates.map((template, index) => createMissionStep({
      id: ids.get(template.key)!,
      title: template.title,
      description: template.description,
      order: index + 1,
      dependsOn: template.dependsOn.map((key) => ids.get(key)!),
      metadata: { phase: template.key, missionType },
    }));
  }

  private missionId(objective: string): string {
    const normalized = objective.toLowerCase();
    const slug = normalized
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 36) || 'mission';
    let hash = 2166136261;
    [...normalized].forEach((character) => {
      hash ^= character.codePointAt(0)!;
      hash = Math.imul(hash, 16777619);
    });
    return `mission-${slug}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
  }

  private missionTitle(objective: string): string {
    return `Plan: ${objective}`.slice(0, 120);
  }
}
