import { nextTick } from 'vue';
import { DofID } from '@edubeam/fem';
import { eventBus, EventType } from '@/EventBus';
import { useProjectStore } from '@/store/project';
import { importJSON, replaceModel, resetModel } from '@/utils';

export type AiPlanNode = {
  label: string;
  x: number;
  z: number;
  /** Six global DOF flags: Dx, Dy, Dz, Rx, Ry, Rz. */
  bcs: number[];
};

export type AiPlanElement = {
  label: string;
  start: string;
  end: string;
  material: string;
  section: string;
  hinges: [boolean, boolean];
};

export type AiPlanSupport = { node: string; bcs: number[] };

export type AiPlanLoad = {
  kind: 'nodal' | 'element';
  target: string;
  values: number[];
  /** Plans always use global coordinates: false means global, never local. */
  lcs: false;
  type?: 'udl' | 'concentrated' | 'trapezoidal';
  startValues?: number[];
  endValues?: number[];
};

/** Validated, minimal schema produced by image recognition and rendered on the canvas. */
export interface AiModelPlan {
  nodes: AiPlanNode[];
  elements: AiPlanElement[];
  supports: AiPlanSupport[];
  loads: AiPlanLoad[];
}

const MAX_ENTITIES = 2000;

const asLabel = (value: unknown): string | null =>
  (typeof value === 'string' || typeof value === 'number') && String(value).trim()
    ? String(value).trim().slice(0, 64)
    : null;

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const numericArray = (value: unknown, length?: number): number[] | null =>
  Array.isArray(value) &&
  value.length <= 64 &&
  (length === undefined || value.length === length) &&
  value.every(finite)
    ? value.map((v) => Number(v))
    : null;

const bcsArray = (value: unknown): number[] | null => {
  const values = numericArray(value, 6);
  return values && values.every((v) => v === 0 || v === 1) ? values : null;
};

/**
 * Validates a raw AI payload and fills the defaults the solver expects. Nothing is applied to the
 * current model here: the caller shows a human-readable plan first and asks for confirmation.
 */
export function parseModelPlan(value: unknown): AiModelPlan | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.elements)) return null;
  if (raw.nodes.length > MAX_ENTITIES || raw.elements.length > MAX_ENTITIES) return null;

  const nodes: AiPlanNode[] = [];
  const labels = new Set<string>();

  for (const item of raw.nodes) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const node = item as Record<string, unknown>;
    const label = asLabel(node.label);
    const coords = numericArray(node.coords);
    const x = coords ? coords[0] : node.x;
    const z = coords ? coords[2] ?? coords[1] : node.z;
    if (!label || labels.has(label) || !finite(x) || !finite(z)) return null;
    const bcs = bcsArray(node.bcs) ?? [0, 0, 0, 0, 0, 0];
    labels.add(label);
    nodes.push({ label, x, z, bcs });
  }

  const elements: AiPlanElement[] = [];
  const elementLabels = new Set<string>();
  for (const item of raw.elements) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const element = item as Record<string, unknown>;
    const label = asLabel(element.label);
    const start = asLabel(element.start ?? element.from ?? (Array.isArray(element.nodes) ? element.nodes[0] : null));
    const end = asLabel(element.end ?? element.to ?? (Array.isArray(element.nodes) ? element.nodes[1] : null));
    if (!label || elementLabels.has(label) || !start || !end || !labels.has(start) || !labels.has(end)) return null;
    const hinges: [boolean, boolean] = Array.isArray(element.hinges) && element.hinges.length === 2
      ? [Boolean(element.hinges[0]), Boolean(element.hinges[1])]
      : [false, false];

    elementLabels.add(label);
    elements.push({
      label,
      start,
      end,
      material: asLabel(element.material) ?? 'AI-MAT',
      section: asLabel(element.section ?? element.cs) ?? 'AI-CS',
      hinges,
    });
  }

  const supports: AiPlanSupport[] = [];
  const supportSources = Array.isArray(raw.supports) ? raw.supports : nodes.map((n) => ({ node: n.label, bcs: n.bcs }));
  for (const item of supportSources) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const support = item as Record<string, unknown>;
    const node = asLabel(support.node ?? support.target);
    const bcs = bcsArray(support.bcs);
    if (!node || !labels.has(node) || !bcs) return null;
    if (bcs.some((v) => v === 1)) supports.push({ node, bcs });
  }

  const loads: AiPlanLoad[] = [];
  if (raw.loads !== undefined && !Array.isArray(raw.loads)) return null;
  for (const item of (raw.loads ?? []) as unknown[]) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const load = item as Record<string, unknown>;
    const kind = load.kind === 'element' ? 'element' : load.kind === 'nodal' ? 'nodal' : null;
    const target = asLabel(load.target);
    if (!kind || !target || !labels.has(target) && !elementLabels.has(target)) return null;

    const values = numericArray(load.values);
    if (!values || values.length === 0) return null;
    if (kind === 'nodal' && values.length !== 3 && values.length !== 6) return null;
    if (kind === 'element' && elementLabels.has(target) && values.length < 2) return null;

    const type = load.type === 'udl' || load.type === 'concentrated' || load.type === 'trapezoidal'
      ? load.type
      : kind === 'element'
        ? 'concentrated'
        : undefined;

    const planLoad: AiPlanLoad = {
      kind,
      target,
      values: kind === 'nodal' && values.length === 3
        ? [values[0], 0, values[1], 0, values[2], 0]
        : values,
      lcs: false,
      ...(type ? { type } : {}),
    };

    if (type === 'trapezoidal') {
      planLoad.startValues = numericArray(load.startValues) ?? values;
      planLoad.endValues = numericArray(load.endValues) ?? planLoad.startValues;
    }

    loads.push(planLoad);
  }

  return { nodes, elements, supports, loads };
}

/** Short, checkable summary shown before the plan replaces the current drawing. */
export function describePlan(plan: AiModelPlan): string {
  const global = plan.loads.length === 0 || plan.loads.every((load) => load.lcs === false);
  return [
    `${plan.nodes.length} 个节点`,
    `${plan.elements.length} 根杆件`,
    `${plan.supports.length} 个支座`,
    `${plan.loads.length} 个荷载`,
    global ? '荷载按全局坐标（lcs=false）录入' : '含局部坐标荷载',
  ].join(' · ');
}

/**
 * `createNode` takes a set of DofID, not six 0/1 flags. A planar beam only uses Dx(0), Dz(2)
 * and Ry(4); the solver ignores Dy/Rx/Rz. The vision model emits six flags ordered
 * [Fx,Fy,Fz,Mx,My,Mz] = [Dx,Dy,Dz,Rx,Ry,Rz], so map that onto the three in-plane DOFs.
 * Already-normalised DofID arrays (e.g. [0,2,4]) are kept as-is.
 */
const flagsToDofIds = (flags: readonly number[]): number[] => {
  const isSixFlags = flags.length === 6 && flags.every((v) => v === 0 || v === 1);
  if (!isSixFlags) return [...new Set(flags.filter((v) => v === 0 || v === 2 || v === 4))];
  const dofs: number[] = [];
  if (flags[0] === 1) dofs.push(DofID.Dx);
  if (flags[2] === 1) dofs.push(DofID.Dz);
  if (flags[4] === 1) dofs.push(DofID.Ry);
  return dofs;
};

/**
 * Recognition plans follow the textbook y-up convention (up is positive, so downward loads are
 * negative). The solver and the SVG both use z-down (down is positive) — see
 * `utils/axisConvention.ts`. Negate the vertical component and the out-of-plane moment to convert
 * y-up to z-down; horizontal components and bcs flags are unaffected.
 */
const flipToSolverAxes = (values: readonly number[]): number[] => {
  const out = [...values];
  if (out.length > 2) out[2] = -out[2]; // vertical force Fz / displacement Dz
  if (out.length > 4) out[4] = -out[4]; // moment about the out-of-plane axis, My / Ry
  return out;
};

/**
 * Element loads (UDL / concentrated / trapezoidal) carry two global components [fx, fz], not the
 * six-DOF [Fx,Fy,Fz,Mx,My,Mz] the vision model emits. Keeping six makes the model unserializable:
 * `parseSerializedModel` validates UDL rows as exactly two numbers, so undo/redo and favorites
 * silently fail to restore and the canvas falls back to an empty model ("no material/section").
 * Collapse to [global X, global Z] (indices 0 and 2) and flip fz from y-up to z-down.
 */
const elementLoadValues = (values: readonly number[]): number[] => {
  const collapsed = values.length <= 2 ? [...values] : [values[0], values[2]];
  if (collapsed.length > 1) collapsed[1] = -collapsed[1]; // fz: y-up -> z-down
  return collapsed;
};

const planToProject = (plan: AiModelPlan) => {
  // The solver stores boundary conditions on the node, not in a separate supports list. Vision
  // plans may put them under `supports` only, so merge those back onto the matching nodes.
  const supportByNode = new Map(plan.supports.map((support) => [support.node, support.bcs]));
  return {
    edubeam: true,
    domain: {
      materials: [
        { label: 'AI-MAT', d: 7850, e: 210000000000, g: 81000000000, alpha: 0.000012 },
      ],
      crossSections: [
        { label: 'AI-CS', a: 0.01, iy: 0.00008, h: 0.2, k: 1 },
      ],
      nodes: plan.nodes.map((node) => ({
        label: node.label,
        // Node z also comes in y-up; negate to the solver's z-down (down positive).
        coords: [node.x, -node.z, 0],
        bcs: flagsToDofIds(supportByNode.get(node.label) ?? node.bcs),
      })),
      elements: plan.elements.map((element) => ({
        label: element.label,
        nodes: [element.start, element.end],
        mat: 'AI-MAT',
        cs: 'AI-CS',
        hinges: element.hinges,
      })),
      loadCases: [
        {
          label: 'AI-LC',
          nodalLoads: plan.loads
            .filter((load) => load.kind === 'nodal')
            .map((load) => ({ target: load.target, values: flipToSolverAxes(load.values), lcs: false })),
          elementLoads: plan.loads
            .filter((load) => load.kind === 'element')
            .map((load) => ({
              type: load.type ?? 'concentrated',
              target: load.target,
              values: elementLoadValues(load.values),
              lcs: false,
              ...(load.startValues ? { startValues: elementLoadValues(load.startValues) } : {}),
              ...(load.endValues ? { endValues: elementLoadValues(load.endValues) } : {}),
            })),
          prescribedBC: [],
        },
      ],
    },
    dimensions: [],
  };
};

/** Applies a validated plan as one undoable model replacement and fits the new drawing. */
export function applyModelPlan(plan: AiModelPlan): boolean {
  const saved = replaceModel('aiPlan', () => {
    resetModel();
    importJSON(planToProject(plan));
  });
  useProjectStore().solve();
  void nextTick(() => eventBus.emit(EventType.FIT_CONTENT));
  return saved;
}

/** Entry point used by the AI panel. Kept as a separate name for callers that speak in plans. */
export const applyAiPlan = (plan: AiModelPlan): boolean => applyModelPlan(plan);
