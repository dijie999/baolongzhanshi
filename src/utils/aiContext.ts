import { Beam2D } from '@edubeam/fem';
import { useProjectStore } from '@/store/project';
import { useAppStore } from '@/store/app';
import { exportJSON } from '@/utils';

type AiMessage = { role: 'user' | 'assistant'; content: string };

const round = (value: number, digits = 4) => Number(value.toFixed(digits));

/** Stable fingerprint of the drawing itself (no solved results), used to reject stale problem text. */
export function modelKeyFromProject(project: unknown): string {
  const snapshot = (typeof project === 'object' && project !== null ? project : {}) as {
    domain?: unknown;
    dimensions?: unknown;
  };
  // exportJSON also carries an export date and app version; neither is part of the drawing.
  const json = JSON.stringify({ domain: snapshot.domain, dimensions: snapshot.dimensions });
  let hash = 2166136261;
  for (let i = 0; i < json.length; i += 1) {
    hash ^= json.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${json.length}:${hash >>> 0}`;
}

/** Fingerprint of the model currently visible on the canvas. */
export function currentModelKey(): string {
  return modelKeyFromProject(exportJSON());
}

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
    // The photographed/scanned problem statement is only valid for the exact model it produced.
    // Once the user edits the canvas, the old text is deliberately omitted to prevent cross-problem teaching.
    problem: '',
    problemStatus: 'none' as 'matched' | 'stale' | 'none',
    modelKey: '',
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

  // The model topology and loads: enough to explain where numbers come from. Export metadata
  // (date/version/commit) is irrelevant to the tutor and is deliberately left out.
  const exported = exportJSON() as { domain: unknown; dimensions: unknown };
  const projectJson = { domain: exported.domain, dimensions: exported.dimensions };
  const modelKey = modelKeyFromProject(projectJson);
  const recognizedProblem = app.aiProblem.trim();
  const problemMatches = Boolean(recognizedProblem && app.aiProblemModelKey && app.aiProblemModelKey === modelKey);
  result.project = projectJson;
  result.modelKey = modelKey;
  result.problemStatus = problemMatches ? 'matched' : recognizedProblem ? 'stale' : 'none';
  if (problemMatches) result.problem = recognizedProblem;

  return JSON.stringify(result);
}

export type { AiMessage };
