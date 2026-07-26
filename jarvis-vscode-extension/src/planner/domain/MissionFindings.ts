export type FindingSeverity = 'info' | 'warning' | 'critical';

export interface MissionFinding {
  readonly title: string;
  readonly detail: string;
  readonly severity?: FindingSeverity;
  readonly file?: string;
  readonly line?: number;
}

export interface MissionFindings {
  readonly summary: string;
  readonly findings: readonly MissionFinding[];
  readonly recommendations?: readonly string[];
}

export function validateMissionFindings(value: unknown): value is MissionFindings {
  if (!isRecord(value) || typeof value.summary !== 'string' || value.summary.length > 500 || !Array.isArray(value.findings) || value.findings.length > 50) return false;
  if (value.recommendations !== undefined && (!Array.isArray(value.recommendations) || value.recommendations.length > 20 || !value.recommendations.every((item) => typeof item === 'string' && item.length <= 500))) return false;
  return value.findings.every((finding) => {
    if (!isRecord(finding) || typeof finding.title !== 'string' || finding.title.length > 160 || typeof finding.detail !== 'string' || finding.detail.length > 1_000) return false;
    if (finding.severity !== undefined && !['info', 'warning', 'critical'].includes(String(finding.severity))) return false;
    if (finding.line !== undefined && (typeof finding.line !== 'number' || !Number.isInteger(finding.line) || finding.line < 1 || finding.line > 1_000_000)) return false;
    if (finding.file !== undefined && (typeof finding.file !== 'string' || finding.file.length > 300 || !isWorkspaceRelative(finding.file))) return false;
    return true;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isWorkspaceRelative(file: string): boolean {
  return file.trim().length > 0 && !/^(?:[a-zA-Z]:[\\/]|[\\/])/.test(file) && !/(^|[\\/])\.\.(?:[\\/]|$)/.test(file);
}
