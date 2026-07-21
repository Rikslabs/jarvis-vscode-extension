export type VerificationStatus = 'passed' | 'failed' | 'timed_out' | 'skipped';

export interface VerificationCheck {
  name: string;
  status: VerificationStatus;
  command: string;
  duration: number;
  exitCode: number | null;
  summary?: string;
}

export interface VerificationLog {
  check: string;
  command: string;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

export interface VerificationReport {
  status: VerificationStatus;
  duration: number;
  checks: VerificationCheck[];
  warnings: string[];
  errors: string[];
  logs: VerificationLog[];
}

