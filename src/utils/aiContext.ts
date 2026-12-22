import { Beam2D } from '@edubeam/fem';
import { useProjectStore } from '@/store/project';
import { useAppStore } from '@/store/app';
import { exportJSON } from '@/utils';

type AiMessage = { role: 'user' | 'assistant'; content: string };

const round = (value: number, digits = 4) => Number(value.toFixed(digits));

/**
 * A compact, display-unit snapshot of the model and its solved results.
 * The proxy sends this to DeepSeek with the user's question; the full project
 * file is deliberately not sent, both for privacy and to stay under token limits.
 */
export function buildAIContext(): string {
  const project = useProjectStore();
  const app = useAppStore();
  const solver = project.solver;
  const loadCase = solver.loadCases[0];
  const diagnostics = project.solveDiagnostics;

  const issues = (items: readonly { code: string; summary?: string }[]) =>
    items.map((issue) => ({ code: issue.code, message: issue.summary ?? '' }));

  const result: Record<string, unknown> = {
    // The photographed/scanned problem statement, when available. The tutor must reason against
    // this text instead of inventing conditions or repeatedly asking what the question already says.
    problem: app.aiProblem.trim(),
    model: {
      nodes: project.nodes.length,
      beams: project.beams.length,
      materials: project.materials.length,
      crossSections: project.crossSections.length,
      loadCases: solver.loadCases.length,
      solved: loadCase?.solved ?? false,
      analysis: 'static',
    },
    units: {
      length: app.units.Length,
      force: app.units.Force,
      moment: app.units.Moment,
      displacement: app.units.Displacement,
      temperature: app.units.Temperature,
    },
    diagnostics: {
      errors: issues(diagnostics.errors),
      incomplete: issues(diagnostics.incomplete),
      warnings: issues(diagnostics.warnings),
    },
  };

  if (loadCase?.solved) {
    let maxDeflection = 0;
    let maxN = 0;
    let maxV = 0;
    let maxM = 0;

    for (const element of solver.domain.elements.values()) {
      if (!(element instanceof Beam2D)) continue;

      const def = element.computeGlobalDefl(loadCase, 10);
      const n = element.computeNormalForce(loadCase, 10).N as number[];
      const v = element.computeShearForce(loadCase, 10).V as number[];
      const m = element.computeBendingMoment(loadCase, 10).M as number[];

      for (const value of [...def.u, ...def.w]) {
        if (Number.isFinite(value)) maxDeflection = Math.max(maxDeflection, Math.abs(value));
      }
      maxN = Math.max(maxN, ...n.map(Math.abs));
      maxV = Math.max(maxV, ...v.map(Math.abs));
      maxM = Math.max(maxM, ...m.map(Math.abs));
    }

    result.results = {
      maxDeflection: round(app.convertDisplacement(maxDeflection)),
      maxNormalForce: round(app.convertForce(maxN)),
      maxShearForce: round(app.convertForce(maxV)),
      maxBendingMoment: round(app.convertMoment(maxM)),
    };
  }

  // The model topology and loads: enough to explain where numbers come from.
  result.project = exportJSON();

  return JSON.stringify(result);
}

export type { AiMessage };
