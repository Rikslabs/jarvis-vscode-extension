import { spawn } from 'child_process';
import { mkdtemp, readFile, rm, stat } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  VerificationCheck,
  VerificationLog,
  VerificationReport,
  VerificationStatus,
} from '../types/verification';
import { RepositoryContextService } from './RepositoryContextService';

const VERIFICATION_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_CAPTURED_OUTPUT = 2_000_000;
const SEARCH_EXCLUDE = '**/{node_modules,.git,out,dist,build,.next,coverage}/**';

type VerificationCommandId = 'npm-build' | 'npm-test' | 'typescript' | 'python-compile';

interface VerificationCommand {
  id: VerificationCommandId;
  name: string;
  executable: string;
  args: string[];
  display: string;
  cwd: string;
  env?: NodeJS.ProcessEnv;
}

interface CommandResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  duration: number;
  timedOut: boolean;
  truncated: boolean;
}

export class VerificationService implements vscode.Disposable {
  private readonly output = vscode.window.createOutputChannel('JARVIS Verification');
  private activeChild?: ReturnType<typeof spawn>;
  private verificationInProgress = false;
  private cancelRequested = false;
  private disposed = false;
  private readonly approvedWorkspaceExecutions = new Set<string>();

  constructor(
    private readonly repositoryContext: RepositoryContextService,
    private readonly timeoutMs = VERIFICATION_TIMEOUT_MS
  ) {}

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancel();
    this.output.dispose();
  }

  async verify(
    affectedPaths: string[] = [],
    capturedWorkspaceRoot?: string,
    capturedFrameworks?: string[]
  ): Promise<VerificationReport> {
    if (this.disposed) {
      throw new Error('Verification service is disposed.');
    }
    if (this.verificationInProgress) {
      throw new Error('A verification run is already in progress.');
    }
    this.verificationInProgress = true;
    this.cancelRequested = false;
    try {
      return await this.verifyInternal(
        affectedPaths,
        capturedWorkspaceRoot,
        capturedFrameworks
      );
    } finally {
      this.verificationInProgress = false;
      this.activeChild = undefined;
    }
  }

  cancel(): void {
    this.cancelRequested = true;
    if (this.activeChild) this.terminateChild(this.activeChild);
  }

  private async verifyInternal(
    affectedPaths: string[],
    capturedWorkspaceRoot?: string,
    capturedFrameworks?: string[]
  ): Promise<VerificationReport> {
    const started = Date.now();
    const workspace = await this.repositoryContext.getWorkspaceInfo();
    const workspaceRoot = capturedWorkspaceRoot ?? workspace.root;
    if (!workspaceRoot) {
      return this.emptyReport(started, 'Open a workspace before running verification.');
    }

    const cwd = await this.findProjectRoot(workspaceRoot, affectedPaths);
    const scripts = await this.readPackageScripts(cwd);
    const frameworks = new Set(capturedFrameworks ?? workspace.frameworks);
    const commands: VerificationCommand[] = [];
    const warnings: string[] = [];

    const webFramework = ['React', 'Next.js', 'Vue', 'Angular'].some((name) =>
      frameworks.has(name)
    );
    const hasTypeScript = frameworks.has('TypeScript');
    const hasNode = frameworks.has('Node');
    const hasPython = frameworks.has('Python') || frameworks.has('FastAPI');

    if (webFramework) {
      if (scripts.build) {
        commands.push(this.npmCommand('npm-build', 'Build', ['run', 'build'], cwd));
      } else if (hasTypeScript && (await this.localTypeScriptExists(cwd))) {
        commands.push(this.npmCommand('typescript', 'TypeScript', ['tsc', '--noEmit'], cwd, true));
      } else {
        warnings.push('No whitelisted web build or local TypeScript check is available.');
      }
    } else if (hasNode) {
      if (this.hasUsableTestScript(scripts.test)) {
        commands.push(this.npmCommand('npm-test', 'Tests', ['test'], cwd));
      } else if (scripts.build) {
        commands.push(this.npmCommand('npm-build', 'Build', ['run', 'build'], cwd));
      } else {
        warnings.push('No npm test or build script is available.');
      }
    }

    if (hasTypeScript && !commands.some((command) =>
      command.id === 'typescript' || command.id === 'npm-build'
    )) {
      if (await this.localTypeScriptExists(cwd)) {
        commands.push(this.npmCommand('typescript', 'TypeScript', ['tsc', '--noEmit'], cwd, true));
      } else {
        warnings.push('Skipped TypeScript: local tsc is unavailable and package installation is forbidden.');
      }
    }

    let pythonCache: string | undefined;
    if (hasPython) {
      const pythonFiles = await this.pythonFilesWithin(cwd);
      if (pythonFiles.length > 0) {
        for (const files of this.chunkPythonFiles(pythonFiles)) {
          commands.push({
            id: 'python-compile',
            name: frameworks.has('FastAPI') ? 'FastAPI Python Compile' : 'Python Compile',
            executable: 'python',
            args: ['-m', 'py_compile', ...files],
            display: `python -m py_compile (${files.length} files)`,
            cwd,
          });
        }
      } else {
        warnings.push('No Python files were found to compile.');
      }
    }

    const checks: VerificationCheck[] = [];
    const logs: VerificationLog[] = [];
    const errors: string[] = [];
    const deadline = started + this.timeoutMs;

    if (commands.length === 0) {
      warnings.push('No applicable whitelisted verification command was detected.');
      return {
        status: 'skipped',
        duration: this.secondsSince(started),
        checks,
        warnings,
        errors,
        logs,
        execution: { kind: 'static', status: 'not_required' },
      };
    }

    if (!vscode.workspace.isTrusted) {
      return this.executionBlockedReport(
        started,
        'Verification process execution is blocked because the workspace is not trusted. Trust the workspace before running build, test, TypeScript, or Python checks.',
        warnings
      );
    }

    const approval = await this.requestExecutionApproval(workspaceRoot, commands);
    if (!approval) {
      return {
        status: 'cancelled',
        duration: this.secondsSince(started),
        checks,
        warnings: [...warnings, 'Verification execution was cancelled before any process started.'],
        errors,
        logs,
        execution: {
          kind: 'process',
          status: 'declined',
          reason: 'The user did not approve repository verification execution.',
        },
      };
    }

    if (commands.some((command) => command.id === 'python-compile')) {
      pythonCache = await mkdtemp(path.join(tmpdir(), 'jarvis-pycache-'));
      for (const command of commands) {
        if (command.id === 'python-compile') {
          command.env = { ...process.env, PYTHONPYCACHEPREFIX: pythonCache };
        }
      }
    }

    let trustRevoked = false;

    try {
      for (const command of commands) {
        if (this.cancelRequested) break;
        if (!vscode.workspace.isTrusted) {
          trustRevoked = true;
          errors.push('Verification stopped because Workspace Trust was revoked before process execution.');
          break;
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          checks.push(this.timeoutCheck(command));
          errors.push(`${command.name} timed out after ${this.timeoutMs / 1000} seconds.`);
          break;
        }
        const result = await this.runWhitelisted(command, remaining);
        const status: VerificationStatus = result.timedOut
          ? 'timed_out'
          : result.exitCode === 0
            ? 'passed'
            : 'failed';
        const summary = status === 'passed'
          ? undefined
          : this.summarizeFailure(command.name, result.stdout, result.stderr, status);
        checks.push({
          name: command.name,
          status,
          command: command.display,
          duration: result.duration,
          exitCode: result.exitCode,
          summary,
        });
        logs.push({
          check: command.name,
          command: command.display,
          stdout: result.stdout,
          stderr: result.stderr,
          truncated: result.truncated,
        });
        if (summary) errors.push(summary);
        if (status !== 'passed') break;
      }
    } finally {
      if (pythonCache) await this.removePythonCache(pythonCache);
    }

    const status: VerificationStatus = trustRevoked
      ? 'blocked'
      : this.cancelRequested
        ? 'cancelled'
        : checks.some((check) => check.status === 'timed_out')
      ? 'timed_out'
      : checks.some((check) => check.status === 'failed')
        ? 'failed'
        : checks.length === 0
          ? 'skipped'
          : 'passed';
    return {
      status,
      duration: this.secondsSince(started),
      checks,
      warnings,
      errors,
      logs,
      execution: {
        kind: 'process',
        status: trustRevoked ? 'blocked' : 'completed',
        ...(trustRevoked ? { reason: errors.at(-1) } : {}),
      },
    };
  }

  formatReport(report: VerificationReport, missionSummary?: string, filesModified = 0): string {
    const passed = report.status === 'passed';
    const heading = missionSummary
      ? passed ? 'Mission Complete' : report.status === 'blocked' ? 'Mission Verification Blocked' : report.status === 'cancelled' ? 'Mission Verification Cancelled' : 'Mission Failed Verification'
      : passed ? 'Workspace Verification Passed' : report.status === 'blocked' ? 'Workspace Verification Blocked' : report.status === 'cancelled' ? 'Workspace Verification Cancelled' : 'Workspace Verification Failed';
    const lines = [heading];
    if (missionSummary) lines.push(`Mission Summary: ${missionSummary}`, `Files Modified: ${filesModified}`);
    lines.push('', 'Verification');
    if (report.checks.length === 0) lines.push('– No checks executed');
    for (const check of report.checks) {
      const icon = check.status === 'passed' ? '✓' : '✗';
      lines.push(`${icon} ${check.name}${check.summary ? ` — ${check.summary}` : ''}`);
    }
    lines.push('', `Duration: ${report.duration.toFixed(1)} sec`, `Status: ${report.status.toUpperCase()}`);
    if (report.warnings.length) lines.push('', 'Warnings:', ...report.warnings.map((item) => `- ${item}`));
    if (report.errors.length) lines.push('', 'Errors:', ...report.errors.map((item) => `- ${item}`));
    if (!passed) {
      lines.push('', 'Run “JARVIS: Show Verification Report” to view the full log.');
      if (missionSummary) lines.push('You can start another repair mission after reviewing the failure.');
    }
    return lines.join('\n');
  }

  showReport(
    report: VerificationReport,
    missionSummary?: string,
    filesModified = 0
  ): void {
    this.output.clear();
    if (missionSummary) {
      this.output.appendLine(`Mission Summary: ${missionSummary}`);
      this.output.appendLine(`Files Modified: ${filesModified}`);
    }
    this.output.appendLine(`Status: ${report.status.toUpperCase()}`);
    this.output.appendLine(`Duration: ${report.duration.toFixed(1)} sec`);
    if (report.warnings.length) {
      this.output.appendLine(`Warnings:\n${report.warnings.map((item) => `- ${item}`).join('\n')}`);
    }
    if (report.errors.length) {
      this.output.appendLine(`Errors:\n${report.errors.map((item) => `- ${item}`).join('\n')}`);
    }
    for (const log of report.logs) {
      this.output.appendLine(`\n=== ${log.check}: ${log.command} ===`);
      if (log.stdout) this.output.appendLine(`STDOUT\n${log.stdout}`);
      if (log.stderr) this.output.appendLine(`STDERR\n${log.stderr}`);
      if (log.truncated) this.output.appendLine('[Output truncated at 2 MB]');
    }
    this.output.show(true);
  }

  private async runWhitelisted(command: VerificationCommand, timeoutMs: number): Promise<CommandResult> {
    this.assertWhitelisted(command);
    const started = Date.now();
    return new Promise((resolve) => {
      const invocation = this.platformInvocation(command);
      const child = spawn(invocation.executable, invocation.args, {
        cwd: command.cwd,
        env: command.env ?? process.env,
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
      });
      this.activeChild = child;
      let stdout = '';
      let stderr = '';
      let truncated = false;
      let timedOut = false;
      const capture = (current: string, chunk: Buffer): string => {
        if (current.length >= MAX_CAPTURED_OUTPUT) {
          truncated = true;
          return current;
        }
        const next = current + chunk.toString('utf8');
        if (next.length > MAX_CAPTURED_OUTPUT) truncated = true;
        return next.slice(0, MAX_CAPTURED_OUTPUT);
      };
      child.stdout?.on('data', (chunk: Buffer) => { stdout = capture(stdout, chunk); });
      child.stderr?.on('data', (chunk: Buffer) => { stderr = capture(stderr, chunk); });
      child.on('error', (error) => { stderr = capture(stderr, Buffer.from(error.message)); });
      const timer = setTimeout(() => {
        timedOut = true;
        this.terminateChild(child);
      }, timeoutMs);
      child.on('close', (exitCode) => {
        clearTimeout(timer);
        if (this.activeChild === child) this.activeChild = undefined;
        resolve({
          exitCode,
          stdout,
          stderr,
          duration: this.secondsSince(started),
          timedOut,
          truncated,
        });
      });
    });
  }

  private assertWhitelisted(command: VerificationCommand): void {
    const args = command.args;
    const pythonArgsValid =
      args.length >= 3 &&
      args[0] === '-m' &&
      args[1] === 'py_compile' &&
      args.slice(2).every((file) => path.isAbsolute(file) && file.endsWith('.py') && this.isInside(command.cwd, file));
    const valid =
      (command.id === 'npm-build' && command.executable === 'npm' && command.display === 'npm run build' && this.same(args, ['run', 'build'])) ||
      (command.id === 'npm-test' && command.executable === 'npm' && command.display === 'npm test' && this.same(args, ['test'])) ||
      (command.id === 'typescript' && command.executable === 'npx' && command.display === 'npx tsc --noEmit' && this.same(args, ['tsc', '--noEmit'])) ||
      (command.id === 'python-compile' && command.executable === 'python' && command.display.startsWith('python -m py_compile') && pythonArgsValid);
    if (!valid) throw new Error(`Rejected non-whitelisted verification command: ${command.display}`);
  }

  private npmCommand(
    id: 'npm-build' | 'npm-test' | 'typescript',
    name: string,
    args: string[],
    cwd: string,
    npx = false
  ): VerificationCommand {
    return {
      id,
      name,
      executable: npx ? 'npx' : 'npm',
      args,
      display: npx ? 'npx tsc --noEmit' : `npm ${args.join(' ')}`,
      cwd,
    };
  }

  private async findProjectRoot(workspaceRoot: string, affectedPaths: string[]): Promise<string> {
    const activeFile = this.repositoryContext.getActiveFile()?.absolutePath;
    const firstTarget = affectedPaths[0]
      ? path.resolve(workspaceRoot, affectedPaths[0])
      : activeFile;
    let candidate = firstTarget ? path.dirname(firstTarget) : workspaceRoot;
    while (this.isInside(workspaceRoot, candidate)) {
      if (await this.hasProjectMarker(candidate)) return candidate;
      if (candidate === workspaceRoot) break;
      candidate = path.dirname(candidate);
    }
    return workspaceRoot;
  }

  private async hasProjectMarker(directory: string): Promise<boolean> {
    for (const marker of ['package.json', 'tsconfig.json', 'pyproject.toml', 'requirements.txt']) {
      try {
        if ((await stat(path.join(directory, marker))).isFile()) return true;
      } catch {
        // Try the next marker.
      }
    }
    return false;
  }

  private async readPackageScripts(cwd: string): Promise<Record<string, string>> {
    try {
      const parsed = JSON.parse(await readFile(path.join(cwd, 'package.json'), 'utf8')) as Record<string, unknown>;
      return this.recordOfStrings(parsed.scripts);
    } catch {
      return {};
    }
  }

  private async localTypeScriptExists(cwd: string): Promise<boolean> {
    const executable = path.join(cwd, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
    try {
      return (await stat(executable)).isFile();
    } catch {
      return false;
    }
  }

  private async pythonFilesWithin(cwd: string): Promise<string[]> {
    const files = await vscode.workspace.findFiles('**/*.py', SEARCH_EXCLUDE);
    return files
      .map((uri) => uri.fsPath)
      .filter((file) => this.isInside(cwd, file));
  }

  private chunkPythonFiles(files: string[]): string[][] {
    const chunks: string[][] = [];
    let current: string[] = [];
    let length = 0;
    for (const file of files) {
      if (current.length > 0 && (current.length >= 100 || length + file.length > 20_000)) {
        chunks.push(current);
        current = [];
        length = 0;
      }
      current.push(file);
      length += file.length + 1;
    }
    if (current.length) chunks.push(current);
    return chunks;
  }

  private summarizeFailure(
    name: string,
    stdout: string,
    stderr: string,
    status: VerificationStatus
  ): string {
    if (status === 'timed_out') return `${name} timed out after ${this.timeoutMs / 1000} seconds.`;
    const output = `${stdout}\n${stderr}`;
    const typeScriptErrors = output.match(/error TS\d+:/g)?.length ?? 0;
    const primary = output.match(/^(.+?)(?:\((\d+),\d+\)|:(\d+):\d+):?\s*-?\s*error TS\d+:\s*(.+)$/m);
    if (typeScriptErrors > 0) {
      const location = primary ? `${path.basename(primary[1])} line ${primary[2] ?? primary[3]}` : undefined;
      return `TypeScript failed. ${typeScriptErrors} error(s) found.${location ? ` Primary error: ${location}: ${primary?.[4]}` : ''}`;
    }
    const firstUsefulLine = output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => /error|failed|exception|traceback/i.test(line));
    return `${name} failed.${firstUsefulLine ? ` Primary error: ${firstUsefulLine.slice(0, 300)}` : ''}`;
  }

  private timeoutCheck(command: VerificationCommand): VerificationCheck {
    return {
      name: command.name,
      status: 'timed_out',
      command: command.display,
      duration: 0,
      exitCode: null,
      summary: `${command.name} was not started because the verification timeout was reached.`,
    };
  }

  private emptyReport(started: number, warning: string): VerificationReport {
    return {
      status: 'skipped',
      duration: this.secondsSince(started),
      checks: [],
      warnings: [warning],
      errors: [],
      logs: [],
      execution: { kind: 'static', status: 'not_required' },
    };
  }

  private executionBlockedReport(
    started: number,
    reason: string,
    warnings: string[] = []
  ): VerificationReport {
    return {
      status: 'blocked',
      duration: this.secondsSince(started),
      checks: [],
      warnings,
      errors: [reason],
      logs: [],
      execution: { kind: 'process', status: 'blocked', reason },
    };
  }

  private async requestExecutionApproval(
    workspaceRoot: string,
    commands: VerificationCommand[]
  ): Promise<boolean> {
    const key = this.comparablePath(path.resolve(workspaceRoot));
    if (this.approvedWorkspaceExecutions.has(key)) return true;
    const includesNpmScripts = commands.some((command) =>
      command.id === 'npm-build' || command.id === 'npm-test'
    );
    const detail = includesNpmScripts
      ? 'npm build and test scripts are defined by this repository and can execute repository code. Approval applies to this verification run only unless you choose to remember it for this workspace.'
      : 'Verification starts local compiler processes using fixed JARVIS command descriptors. Approval applies to this verification run only unless you choose to remember it for this workspace.';
    const choice = await vscode.window.showWarningMessage(
      'Allow JARVIS to execute repository verification?',
      { modal: true, detail },
      'Run Verification',
      'Always Allow in This Workspace',
      'Cancel'
    );
    if (choice === 'Always Allow in This Workspace') {
      this.approvedWorkspaceExecutions.add(key);
      return true;
    }
    return choice === 'Run Verification';
  }

  private async removePythonCache(directory: string): Promise<void> {
    const parent = path.resolve(tmpdir());
    const resolved = path.resolve(directory);
    if (path.dirname(resolved) === parent && path.basename(resolved).startsWith('jarvis-pycache-')) {
      await rm(resolved, { recursive: true, force: true });
    }
  }

  private platformInvocation(command: VerificationCommand): {
    executable: string;
    args: string[];
  } {
    if (process.platform !== 'win32' || command.executable === 'python') {
      return { executable: command.executable, args: command.args };
    }
    return {
      executable: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/s', '/c', `${command.executable}.cmd`, ...command.args],
    };
  }

  private terminateChild(child: ReturnType<typeof spawn>): void {
    if (!child.pid) return;
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
        shell: false,
        windowsHide: true,
      });
      killer.unref();
      return;
    }
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
    setTimeout(() => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }, 2000).unref();
  }

  private hasUsableTestScript(script: string | undefined): boolean {
    return Boolean(script && !/no test specified/i.test(script));
  }

  private isInside(root: string, candidate: string): boolean {
    const relative = path.relative(root, candidate);
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
  }

  private record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  }

  private recordOfStrings(value: unknown): Record<string, string> {
    const entries = Object.entries(this.record(value)).filter((entry): entry is [string, string] =>
      typeof entry[1] === 'string'
    );
    return Object.fromEntries(entries);
  }

  private same(left: string[], right: string[]): boolean {
    return left.length === right.length && left.every((item, index) => item === right[index]);
  }

  private comparablePath(value: string): string {
    return process.platform === 'win32' ? value.toLowerCase() : value;
  }

  private secondsSince(started: number): number {
    return (Date.now() - started) / 1000;
  }
}
