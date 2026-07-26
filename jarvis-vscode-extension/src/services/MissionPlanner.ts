import { OllamaClient } from '../ollamaClient';
import {
  MissionPlan,
  MissionRisk,
  PlannedFileAction,
  PlannedFileChange,
} from '../types/mission';
import type { EngineeringReasoningReport } from '../types/engineeringReasoning';
import { PromptSecurityService } from '../security/PromptSecurityService';

export interface MissionPlanningInput {
  userRequest: string;
  repositoryContext: string;
  engineeringReasoning?: EngineeringReasoningReport;
}

type PathValidator = (relativePath: string, userRequest: string) => void;

const RISKS = new Set<MissionRisk>(['low', 'medium', 'high']);
const ACTIONS = new Set<PlannedFileAction>(['modify', 'create', 'delete']);

export class MissionPlanner {
  constructor(
    private readonly client: OllamaClient,
    private readonly validatePath: PathValidator,
    private readonly promptSecurity = new PromptSecurityService()
  ) {}

  async plan(input: MissionPlanningInput): Promise<MissionPlan> {
    const response = await this.client.chat([
      {
        role: 'system',
        content:
          'You are JARVIS Mission Planner. Return only valid JSON with no markdown or commentary. Plan edits but never claim to execute them.',
      },
      {
        role: 'user',
        content: this.buildPlanningPrompt(input),
      },
    ]);

    return this.validatePlan(this.parseJson(response), input.userRequest);
  }

  validatePlan(value: unknown, userRequest: string): MissionPlan {
    if (!this.isRecord(value)) {
      throw new Error('Mission plan must be a JSON object.');
    }
    if (
      typeof value.summary !== 'string' ||
      !RISKS.has(value.risk as MissionRisk) ||
      !Array.isArray(value.files) ||
      !Array.isArray(value.steps) ||
      !Array.isArray(value.warnings)
    ) {
      throw new Error('Mission plan is missing required fields or has an invalid risk level.');
    }
    if (value.files.length > 10) {
      throw new Error('Mission plans may affect at most 10 files in v0.3.');
    }

    const files = value.files.map((file, index) =>
      this.validateFile(file, index, userRequest)
    );
    const uniquePaths = new Set(files.map((file) => file.path.toLowerCase()));
    if (uniquePaths.size !== files.length) {
      throw new Error('Mission plan contains duplicate file paths.');
    }
    const steps = this.stringArray(value.steps, 'steps');
    const warnings = this.stringArray(value.warnings, 'warnings');
    if (!value.summary.trim()) {
      throw new Error('Mission summary must not be empty.');
    }

    return {
      summary: value.summary.trim(),
      risk: value.risk as MissionRisk,
      files,
      steps,
      warnings,
    };
  }

  private validateFile(
    value: unknown,
    index: number,
    userRequest: string
  ): PlannedFileChange {
    if (
      !this.isRecord(value) ||
      typeof value.path !== 'string' ||
      typeof value.action !== 'string' ||
      typeof value.reason !== 'string' ||
      !ACTIONS.has(value.action as PlannedFileAction)
    ) {
      throw new Error(`Mission file entry ${index + 1} is malformed.`);
    }
    this.validatePath(value.path, userRequest);
    return {
      path: value.path.replace(/\\/g, '/'),
      action: value.action as PlannedFileAction,
      reason: value.reason.trim(),
    };
  }

  private buildPlanningPrompt(input: MissionPlanningInput): string {
    return this.promptSecurity.sanitizeMissionPlanningContext(`Create a minimal, safe edit plan for this request:
${input.userRequest}

Repository context:
${input.repositoryContext}

Engineering reasoning (advisory; validate it against repository context):
${input.engineeringReasoning ? JSON.stringify(input.engineeringReasoning, null, 2) : 'Not available'}

Required JSON shape:
{
  "summary": "Short mission summary",
  "risk": "low | medium | high",
  "files": [{"path":"workspace-relative/path","action":"modify","reason":"Why"}],
  "steps": ["Step 1"],
  "warnings": []
}
Each file action must be exactly one of: "modify", "create", or "delete".
Do not use combined values such as "modify/create/delete" or "modify created delete", and do not put descriptions in the action field; put explanatory text in "reason".
For analysis-only or read-only requests, return "files": [] and do not invent modification entries.
Use workspace-relative paths. Include no more than 10 files.`).value;
  }

  private parseJson(response: string): unknown {
    const trimmed = response.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try {
      return JSON.parse(trimmed);
    } catch {
      const start = trimmed.indexOf('{');
      const end = trimmed.lastIndexOf('}');
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(trimmed.slice(start, end + 1));
        } catch {
          // Report one consistent validation error below.
        }
      }
      throw new Error('Ollama returned malformed mission-plan JSON.');
    }
  }

  private stringArray(value: unknown[], field: string): string[] {
    if (!value.every((item) => typeof item === 'string')) {
      throw new Error(`Mission plan ${field} must contain only strings.`);
    }
    return value.map((item) => (item as string).trim());
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
}
