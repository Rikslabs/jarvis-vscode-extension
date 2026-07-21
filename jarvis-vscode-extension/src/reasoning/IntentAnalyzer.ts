import {
  EngineeringTaskType,
  IntentAnalysis,
} from '../types/engineeringReasoning';

const TASK_SIGNALS: ReadonlyArray<{
  type: EngineeringTaskType;
  words: readonly string[];
}> = [
  { type: 'security', words: ['security', 'secure', 'vulnerability', 'sanitize', 'secret', 'permission', 'authentication'] },
  { type: 'bug_fix', words: ['fix', 'bug', 'broken', 'error', 'failure', 'incorrect', 'regression'] },
  { type: 'testing', words: ['test', 'coverage', 'spec', 'assertion', 'verify'] },
  { type: 'refactor', words: ['refactor', 'restructure', 'simplify', 'cleanup', 'decouple', 'rename'] },
  { type: 'performance', words: ['performance', 'optimize', 'faster', 'latency', 'memory', 'cache'] },
  { type: 'documentation', words: ['document', 'documentation', 'readme', 'changelog', 'comments'] },
  { type: 'configuration', words: ['configure', 'configuration', 'setting', 'manifest', 'package.json', 'tsconfig'] },
  { type: 'feature', words: ['add', 'create', 'implement', 'introduce', 'support', 'feature'] },
  { type: 'maintenance', words: ['update', 'upgrade', 'maintain', 'release'] },
];

const CONSTRAINT_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\bdo not\b|\bmust not\b|\bnever\b/i, 'Explicit prohibitions are present.'],
  [/\bpreserve\b|\bwithout modification\b|\bno regressions?\b/i, 'Existing behavior must be preserved.'],
  [/\bonly\b/i, 'The requested scope contains an explicit limitation.'],
  [/\bapproval\b|\bconfirm(?:ation)?\b/i, 'User approval is part of the required workflow.'],
];

export class IntentAnalyzer {
  analyze(objective: string): IntentAnalysis {
    const normalized = objective.replace(/\s+/g, ' ').trim();
    const lower = normalized.toLowerCase();
    const scored = TASK_SIGNALS.map((signal, priority) => ({
      type: signal.type,
      score: signal.words.filter((word) => this.hasSignal(lower, word)).length,
      priority,
    })).sort((left, right) => right.score - left.score || left.priority - right.priority);
    const winner = scored[0];
    const taskType = winner.score > 0 ? winner.type : 'unknown';
    const keywords = this.tokens(lower)
      .filter((token) => token.length > 2)
      .slice(0, 20);
    const constraints = CONSTRAINT_PATTERNS
      .filter(([pattern]) => pattern.test(normalized))
      .map(([, description]) => description);

    return {
      taskType,
      primaryGoal: normalized,
      keywords,
      constraints,
      confidence: winner.score === 0 ? 0.35 : Math.min(0.95, 0.55 + winner.score * 0.1),
    };
  }

  private tokens(value: string): string[] {
    return [...new Set(value.match(/[a-z][a-z0-9_.-]*/g) ?? [])].sort();
  }

  private hasSignal(value: string, signal: string): boolean {
    const escaped = signal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9_])${escaped}($|[^a-z0-9_])`).test(value);
  }
}
