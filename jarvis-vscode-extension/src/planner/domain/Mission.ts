export const MissionStatus = {
  Draft: 'draft',
  Planning: 'planning',
  Ready: 'ready',
  Running: 'running',
  Paused: 'paused',
  Completed: 'completed',
  Failed: 'failed',
  Cancelled: 'cancelled',
} as const;

export type MissionStatus = typeof MissionStatus[keyof typeof MissionStatus];

export const MissionStepStatus = {
  Pending: 'pending',
  Active: 'active',
  Completed: 'completed',
  Failed: 'failed',
  Blocked: 'blocked',
  Skipped: 'skipped',
} as const;

export type MissionStepStatus =
  typeof MissionStepStatus[keyof typeof MissionStepStatus];

export type MissionMetadata = Readonly<Record<string, unknown>>;
export type MissionType = 'analysis' | 'execution';
import type { MissionFindings } from './MissionFindings';

export interface MissionStep {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: MissionStepStatus;
  readonly order: number;
  readonly dependsOn: readonly string[];
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly failureReason: string | null;
  readonly metadata: MissionMetadata;
}

export interface Mission {
  readonly id: string;
  readonly title: string;
  readonly objective: string;
  readonly missionType: MissionType;
  readonly findings?: MissionFindings;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly status: MissionStatus;
  readonly steps: readonly MissionStep[];
  readonly currentStepId: string | null;
  readonly metadata: MissionMetadata;
}

export interface CreateMissionStepInput {
  id: string;
  title: string;
  description?: string;
  order: number;
  dependsOn?: readonly string[];
  metadata?: MissionMetadata;
}

export interface CreateMissionInput {
  id: string;
  title: string;
  objective: string;
  missionType?: MissionType;
  findings?: MissionFindings;
  steps?: readonly MissionStep[];
  metadata?: MissionMetadata;
  createdAt?: string;
}

export function createMissionStep(input: CreateMissionStepInput): MissionStep {
  return {
    id: input.id,
    title: input.title,
    description: input.description ?? '',
    status: MissionStepStatus.Pending,
    order: input.order,
    dependsOn: [...(input.dependsOn ?? [])],
    startedAt: null,
    completedAt: null,
    failureReason: null,
    metadata: { ...(input.metadata ?? {}) },
  };
}

export function createMission(input: CreateMissionInput): Mission {
  const createdAt = input.createdAt ?? new Date().toISOString();
  return {
    id: input.id,
    title: input.title,
    objective: input.objective,
    missionType: input.missionType ?? 'execution',
    ...(input.findings ? { findings: input.findings } : {}),
    createdAt,
    updatedAt: createdAt,
    status: MissionStatus.Draft,
    steps: [...(input.steps ?? [])],
    currentStepId: null,
    metadata: { ...(input.metadata ?? {}) },
  };
}
