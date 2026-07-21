import { OllamaClient } from '../ollamaClient';
import {
  ActiveFileContext,
  SelectedCodeContext,
  WorkspaceSearchResult,
} from './RepositoryContextService';
import {
  MissionPlan,
  MissionRisk,
  PlannedFileAction,
  PlannedFileChange,
} from '../types/mission';
import type { EngineeringReasoningReport } from '../types/engineeringReasoning';

export interface MissionPlanningInput {
  userRequest: string;
  repositoryContext: string;
  activeFile: ActiveFileContext | null;
  selectedText: SelectedCodeContext | null;
  relevantSearchResults: WorkspaceSearchResult[];
  engineeringReasoning?: EngineeringReasoningReport;
}

type PathValidator = (relativePath: string, userRequest: string) => void;

const RISKS = new Set<MissionRisk>(['low', 'medium', 'high']);
const ACTIONS = new Set<PlannedFileAction>(['modify', 'create', 'delete']);

export class MissionPlanner {
  constructor(
    private readonly client: OllamaClient,
    private readonly validatePath: PathValidator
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
    const activeFile = input.activeFile
      ? `${input.activeFile.filename} (${input.activeFile.language})`
      : 'None';
    const selection = input.selectedText
      ? `Lines ${input.selectedText.startLine}-${input.selectedText.endLine}:\n${input.selectedText.text}`
      : 'None';
    const results = input.relevantSearchResults
      .map((result) => `${result.path}:${result.matchingLine ?? ''} ${result.preview}`)
      .join('\n');

    return this.redactSensitive(`Create a minimal, safe edit plan for this request:
${input.userRequest}

Repository context:
${input.repositoryContext}

Engineering reasoning (advisory; validate it against repository context):
${input.engineeringReasoning ? JSON.stringify(input.engineeringReasoning, null, 2) : 'Not available'}

Active file: ${activeFile}
Selected text: ${selection}
Relevant search results:
${results || 'None'}

Required JSON shape:
{
  "summary": "Short mission summary",
  "risk": "low | medium | high",
  "files": [{"path":"workspace-relative/path","action":"modify | create | delete","reason":"Why"}],
  "steps": ["Step 1"],
  "warnings": []
}
Use workspace-relative paths. Include no more than 10 files.`);
  }

  private redactSensitive(value: string): string {
    return value
      .replace(
        /-----BEGIN [^-]+ PRIVATE KEY-----[\s\S]*?-----END [^-]+ PRIVATE KEY-----/gi,
        '[REDACTED PRIVATE KEY]'
      )
      .replace(
        /((?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[=:]\s*)[^\s,;]+/gi,
        '$1[REDACTED]'
      )
      .replace(/^[A-Z][A-Z0-9_]*\s*=.*$/gm, '[REDACTED ENVIRONMENT VALUE]');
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
