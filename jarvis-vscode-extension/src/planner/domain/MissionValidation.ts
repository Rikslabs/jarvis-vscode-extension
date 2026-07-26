import { Mission, MissionStep } from './Mission';
import { validateMissionFindings } from './MissionFindings';

export type MissionValidationErrorCode =
  | 'empty_mission_id'
  | 'empty_mission_title'
  | 'empty_mission_objective'
  | 'invalid_mission_type'
  | 'invalid_findings'
  | 'empty_step_id'
  | 'empty_step_title'
  | 'duplicate_mission_id'
  | 'duplicate_step_id'
  | 'invalid_dependency'
  | 'self_dependency'
  | 'cyclic_dependency'
  | 'invalid_mission_transition'
  | 'invalid_step_transition';

export interface MissionValidationIssue {
  readonly code: MissionValidationErrorCode;
  readonly message: string;
  readonly missionId?: string;
  readonly stepId?: string;
  readonly dependencyId?: string;
  readonly cycle?: readonly string[];
}

export type MissionValidationResult =
  | { readonly valid: true; readonly errors: readonly [] }
  | { readonly valid: false; readonly errors: readonly MissionValidationIssue[] };

export class MissionValidationError extends Error {
  constructor(readonly issue: MissionValidationIssue) {
    super(issue.message);
    this.name = 'MissionValidationError';
  }
}

export function validateMission(mission: Mission): MissionValidationResult {
  const errors: MissionValidationIssue[] = [];
  if (!mission.id.trim()) {
    errors.push({ code: 'empty_mission_id', message: 'Mission id must not be empty.' });
  }
  if (!mission.title.trim()) {
    errors.push({
      code: 'empty_mission_title',
      message: 'Mission title must not be empty.',
      missionId: mission.id,
    });
  }
  if (!mission.objective.trim()) {
    errors.push({
      code: 'empty_mission_objective',
      message: 'Mission objective must not be empty.',
      missionId: mission.id,
    });
  }
  if (mission.missionType !== 'analysis' && mission.missionType !== 'execution') {
    errors.push({ code: 'invalid_mission_type', message: 'Mission type must be analysis or execution.', missionId: mission.id });
  }
  if (mission.findings !== undefined && !validateMissionFindings(mission.findings)) {
    errors.push({ code: 'invalid_findings', message: 'Mission findings are malformed or unsafe.', missionId: mission.id });
  }
  errors.push(...validateSteps(mission.steps, mission.id));
  if (
    mission.currentStepId !== null &&
    !mission.steps.some((step) => step.id === mission.currentStepId)
  ) {
    errors.push({
      code: 'invalid_dependency',
      message: `Current step "${mission.currentStepId}" does not exist in mission "${mission.id}".`,
      missionId: mission.id,
      dependencyId: mission.currentStepId,
    });
  }
  return result(errors);
}

export function validateMissionIds(
  missions: readonly Mission[]
): MissionValidationResult {
  const seen = new Set<string>();
  const errors: MissionValidationIssue[] = [];
  missions.forEach((mission) => {
    if (seen.has(mission.id)) {
      errors.push({
        code: 'duplicate_mission_id',
        message: `Duplicate mission id "${mission.id}".`,
        missionId: mission.id,
      });
    }
    seen.add(mission.id);
  });
  return result(errors);
}

export function validateSteps(
  steps: readonly MissionStep[],
  missionId?: string
): readonly MissionValidationIssue[] {
  const errors: MissionValidationIssue[] = [];
  const stepIds = new Set<string>();

  steps.forEach((step) => {
    if (!step.id.trim()) {
      errors.push({
        code: 'empty_step_id',
        message: 'Mission step id must not be empty.',
        missionId,
      });
    }
    if (!step.title.trim()) {
      errors.push({
        code: 'empty_step_title',
        message: `Mission step "${step.id}" title must not be empty.`,
        missionId,
        stepId: step.id,
      });
    }
    if (stepIds.has(step.id)) {
      errors.push({
        code: 'duplicate_step_id',
        message: `Duplicate mission step id "${step.id}".`,
        missionId,
        stepId: step.id,
      });
    }
    stepIds.add(step.id);
  });

  steps.forEach((step) => {
    step.dependsOn.forEach((dependencyId) => {
      if (dependencyId === step.id) {
        errors.push({
          code: 'self_dependency',
          message: `Mission step "${step.id}" cannot depend on itself.`,
          missionId,
          stepId: step.id,
          dependencyId,
        });
      } else if (!stepIds.has(dependencyId)) {
        errors.push({
          code: 'invalid_dependency',
          message: `Mission step "${step.id}" depends on unknown step "${dependencyId}".`,
          missionId,
          stepId: step.id,
          dependencyId,
        });
      }
    });
  });

  const cycle = findDependencyCycle(steps, stepIds);
  if (cycle) {
    errors.push({
      code: 'cyclic_dependency',
      message: `Mission step dependency cycle detected: ${cycle.join(' -> ')}.`,
      missionId,
      cycle,
    });
  }
  return errors;
}

function findDependencyCycle(
  steps: readonly MissionStep[],
  validIds: ReadonlySet<string>
): readonly string[] | null {
  const dependencies = new Map(steps.map((step) => [step.id, step.dependsOn]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const path: string[] = [];
  let detected: readonly string[] | null = null;

  const visit = (stepId: string): void => {
    if (detected || visited.has(stepId)) return;
    if (visiting.has(stepId)) {
      const start = path.indexOf(stepId);
      detected = [...path.slice(start), stepId];
      return;
    }
    visiting.add(stepId);
    path.push(stepId);
    (dependencies.get(stepId) ?? [])
      .filter((dependencyId) => validIds.has(dependencyId))
      .forEach(visit);
    path.pop();
    visiting.delete(stepId);
    visited.add(stepId);
  };

  steps.forEach((step) => visit(step.id));
  return detected;
}

function result(errors: MissionValidationIssue[]): MissionValidationResult {
  return errors.length === 0
    ? { valid: true, errors: [] }
    : { valid: false, errors };
}
