import type { EngineeringMission, EngineeringMissionState } from '../types/engineeringAgent';
import { MissionStatus, MissionStepStatus, type MissionStep } from '../planner/domain/Mission';
import type { MissionTimelineViewModel } from './mission/MissionTimeline';

const STAGES = [
  ['context', 'Repository context', 'Collect authoritative workspace context.'],
  ['plan', 'Mission plan', 'Analyze risk and produce the engineering plan.'],
  ['proposal', 'Change proposal', 'Generate and preview proposed changes.'],
  ['engineering', 'Apply and verify', 'Apply approved changes through SafeEdit and verify the result.'],
] as const;

const ACTIVE_STAGE: Partial<Record<EngineeringMissionState, number>> = {
  idle: 0, collecting_context: 0, planning: 1, planned: 2,
  generating_changes: 2, preview_ready: 2, awaiting_approval: 3,
  applying: 3, verifying: 3, verified: 3, verification_failed: 3,
};

export function toMissionTimelineViewModel(mission: EngineeringMission | undefined): MissionTimelineViewModel {
  if (!mission) return { mission: null };
  const inferredFailureIndex = mission.verification ? 3
    : mission.proposals.length > 0 ? 3
      : mission.plan ? 2
        : mission.context ? 1 : 0;
  const activeIndex = mission.state === 'error' ? inferredFailureIndex : ACTIVE_STAGE[mission.state] ?? null;
  const terminalCompleted = mission.state === 'completed';
  const terminalFailed = mission.state === 'error' || mission.state === 'verification_failed';
  const steps = STAGES.map(([id, title, description], index): MissionStep => {
    const awaitingApproval = mission.state === 'awaiting_approval' && index === activeIndex;
    const status = terminalCompleted || (activeIndex !== null && index < activeIndex)
      ? MissionStepStatus.Completed
      : terminalFailed && index === activeIndex
        ? MissionStepStatus.Failed
        : index === activeIndex && !awaitingApproval
          ? MissionStepStatus.Active
          : mission.state === 'cancelled'
            ? MissionStepStatus.Skipped
            : MissionStepStatus.Pending;
    return {
      id: `${mission.id}:${id}`, title, description, status, order: index + 1,
      dependsOn: index === 0 ? [] : [`${mission.id}:${STAGES[index - 1][0]}`],
      startedAt: status === MissionStepStatus.Pending ? null : mission.startedAt,
      completedAt: status === MissionStepStatus.Completed ? mission.completedAt ?? null : null,
      failureReason: status === MissionStepStatus.Failed ? mission.errors.at(-1) ?? 'Mission stage failed.' : null,
      metadata: id === 'engineering' ? { capability: 'engineering' } : {},
    };
  });
  const risk = mission.plan?.risk ?? 'low';
  const reviewAvailable = Boolean(mission.plan);
  const approved = ['applying', 'verifying', 'verified', 'completed', 'verification_failed'].includes(mission.state);
  const missionStatus = terminalCompleted ? MissionStatus.Completed
    : terminalFailed ? MissionStatus.Failed
      : mission.state === 'idle' || mission.state === 'collecting_context' || mission.state === 'planning' ? MissionStatus.Planning
        : approved ? MissionStatus.Running : MissionStatus.Ready;
  const fileCount = mission.plan?.files.length ?? 0;
  const verificationResult = mission.verification ? {
    [`${mission.id}:engineering`]: {
      status: mission.verification.status === 'passed' ? MissionStepStatus.Completed : MissionStepStatus.Failed,
      startedAt: mission.startedAt,
      completedAt: mission.completedAt ?? mission.startedAt,
      durationMs: mission.verification.duration,
      summary: mission.verification.status === 'passed' ? 'Verification passed.' : 'Verification did not pass.',
      diagnostics: [...mission.verification.warnings, ...mission.verification.errors],
      outputs: {},
      error: mission.verification.errors.at(-1) ?? null,
    },
  } : undefined;

  return {
    mission: {
      id: mission.id, title: mission.title, objective: mission.objective,
      missionType: 'execution',
      createdAt: mission.startedAt, updatedAt: mission.completedAt ?? mission.startedAt,
      status: missionStatus, steps,
      currentStepId: activeIndex === null || terminalCompleted ? null : steps[activeIndex].id,
      metadata: {},
      analysis: {
        missionType: 'mixed', risk,
        complexity: fileCount > 8 ? 'high' : fileCount > 3 ? 'medium' : 'low',
        estimatedStepCount: steps.length, planningConfidence: reviewAvailable ? 100 : 0,
        executionReady: reviewAvailable && mission.errors.length === 0,
        notReadyReason: reviewAvailable ? null : 'Mission planning is incomplete.',
      },
    },
    review: reviewAvailable ? {
      missionId: mission.id,
      blockers: [],
      warnings: risk === 'high' ? [{ code: 'HIGH_RISK', message: 'High-risk mission requires explicit approval.' }] : [],
      missingContext: [], estimatedAffectedFileCount: fileCount, executionReady: true,
      approvalRequired: true, status: 'approval_required',
    } : undefined,
    approved,
    stepResults: verificationResult,
  };
}
