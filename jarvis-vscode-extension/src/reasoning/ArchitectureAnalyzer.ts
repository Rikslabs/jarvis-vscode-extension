import { EngineeringMissionContext } from '../types/engineeringAgent';
import { ArchitectureAssessment } from '../types/engineeringReasoning';

export class ArchitectureAnalyzer {
  analyze(context: EngineeringMissionContext): ArchitectureAssessment {
    const technologies = [...new Set(context.workspace.frameworks)].sort();
    const contents = context.activeFile?.contents ?? '';
    const hasFrontend = technologies.some((item) =>
      ['React', 'Next.js', 'Vue', 'Angular'].includes(item)
    );
    const hasBackend = technologies.some((item) =>
      ['FastAPI', 'Express'].includes(item)
    );
    const isVsCode = /(?:from\s+["']vscode["']|require\(["']vscode["']\))/i.test(contents);
    let style: ArchitectureAssessment['style'] = 'unknown';
    if (isVsCode) style = 'vscode_extension';
    else if (hasFrontend && hasBackend) style = 'full_stack';
    else if (hasFrontend) style = 'frontend';
    else if (hasBackend) style = technologies.includes('FastAPI') ? 'service' : 'backend';
    else if (technologies.some((item) => ['Node', 'TypeScript', 'JavaScript', 'Python'].includes(item))) {
      style = 'library';
    }

    const evidence = [
      ...(technologies.length ? [`Detected technologies: ${technologies.join(', ')}.`] : []),
      ...(isVsCode ? ['The active file imports the VS Code extension API.'] : []),
      ...(context.workspace.packageManager
        ? [`Package manager: ${context.workspace.packageManager}.`]
        : []),
    ];
    return {
      style,
      technologies,
      evidence,
      confidence: evidence.length === 0 ? 0.25 : Math.min(0.95, 0.55 + evidence.length * 0.12),
    };
  }
}

