import { LinearStaticSolver } from '@edubeam/fem';
import type { DimensionLine } from '@/types/dimension';
import { useAppStore } from '@/store/app';
import { useProjectStore } from '@/store/project';
import { useViewerStore } from '@/store/viewer';
import type { DrawingFavorite, FavoriteViewport } from '@/types/favorite';
import { getViewerSvg } from '@/EventBus';
import { undoRedoManager } from '@/CommandManager';
import { deserializeModel, parseSerializedModel, serializeModel } from './serializeModel';
import { resetModel } from './index';
import { sanitizeUnitChoice, unitSystems, type UnitChoice } from './unitSystems';

export const FAVORITES_LIMIT = 100;

const VIEWER_KEYS = [
  'resultLabelMode',
  'diagramStyle',
  'showSupports',
  'showNodeLabels',
  'showElementLabels',
  'showLoads',
  'showNormalForce',
  'showShearForce',
  'showBendingMoment',
  'showDeformedShape',
  'showReactions',
  'colors',
  'showGrid',
  'snapToGrid',
  'gridStep',
  'showCrosshair',
  'showMechanisms',
  'animateMechanisms',
  'resultsScalePx_',
  'supportSize',
  'fontSize',
  'renderer',
  'showReadout',
  'showData',
  'reportLayout',
  'reportFigures',
  'reportGuides',
  'reportPaper',
  'reportOrientation',
  'analysis',
  'showModeShape',
  'animateModes',
] as const;

const ENUMS: Record<string, readonly string[]> = {
  renderer: ['classic', 'plot'],
  analysis: ['static', 'modal'],
  reportLayout: ['column', 'row'],
  reportPaper: ['a4', 'a3', 'letter', 'legal'],
  reportOrientation: ['portrait', 'landscape'],
  resultLabelMode: ['axis', 'horizontal'],
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const captureViewport = (): FavoriteViewport | undefined => {
  const values = (getViewerSvg()?.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  if (values.length !== 4 || !values.every(finite) || values[2] <= 0 || values[3] <= 0) return undefined;
  return { x: values[0], y: values[1], w: values[2], h: values[3] };
};

export const captureFavorite = (name: string): DrawingFavorite => {
  const project = useProjectStore();
  const viewer = useViewerStore();
  const app = useAppStore();
  const model = serializeModel(project.solver, project.dimensions);
  if (!model) throw new Error('The drawing has no model to save.');
  const parsed = parseSerializedModel(model);
  const now = Date.now();

  return {
    schemaVersion: 1,
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim(),
    createdAt: now,
    updatedAt: now,
    model,
    nodes: Array.isArray(parsed?.n) ? parsed.n.length : project.nodes.length,
    elements: Array.isArray(parsed?.e) ? parsed.e.length : project.beams.length,
    viewer: Object.fromEntries(VIEWER_KEYS.map((key) => [key, clone(viewer[key])])),
    drawing: {
      units: clone(app.unitChoice()),
      numberStyle: app.numberStyle,
      axisConvention: app.axisConvention,
    },
    viewport: captureViewport(),
  };
};

/** Accept only settings this version understands, so a bad entry cannot break the live stores. */
export const validateFavorite = (value: unknown): DrawingFavorite | null => {
  if (!isRecord(value) || value.schemaVersion !== 1) return null;
  if (typeof value.id !== 'string' || typeof value.name !== 'string' || !value.name.trim()) return null;
  if (!finite(value.createdAt) || !finite(value.updatedAt)) return null;
  if (typeof value.model !== 'string' || parseSerializedModel(value.model) === null) return null;
  if (!finite(value.nodes) || !finite(value.elements)) return null;
  if (!isRecord(value.viewer) || !isRecord(value.drawing)) return null;

  const current = useViewerStore();
  for (const key of VIEWER_KEYS) {
    if (!(key in value.viewer)) return null;
    const saved = value.viewer[key];
    if (ENUMS[key]) {
      if (typeof saved !== 'string' || !ENUMS[key].includes(saved)) return null;
    } else if (key === 'colors' || key === 'diagramStyle') {
      if (!isRecord(saved)) return null;
      const shape = current[key] as Record<string, unknown>;
      for (const field of Object.keys(shape)) {
        if (typeof shape[field] === 'boolean' && typeof saved[field] !== 'boolean') return null;
        if (
          typeof shape[field] === 'string' &&
          (typeof saved[field] !== 'string' || (key === 'colors' && !/^#[0-9a-f]{6}$/i.test(saved[field] as string)))
        )
          return null;
        if (key === 'diagramStyle' && field === 'fill' && !['hatch', 'solid', 'none'].includes(saved[field] as string))
          return null;
      }
    } else if (key === 'reportFigures') {
      if (!Array.isArray(saved) || !saved.every((f) => ['loads', 'reactions', 'N', 'V', 'M', 'w'].includes(String(f))))
        return null;
    } else if (['gridStep', 'resultsScalePx_', 'supportSize', 'fontSize'].includes(key)) {
      if (!finite(saved) || saved <= 0) return null;
    } else if (typeof current[key] === 'boolean' && typeof saved !== 'boolean') return null;
  }

  const drawing = value.drawing;
  if (!isRecord(drawing.units) || typeof drawing.numberStyle !== 'string' || typeof drawing.axisConvention !== 'string')
    return null;
  if (!['scientific', 'engineering'].includes(drawing.numberStyle)) return null;
  if (!['z-down', 'y-up'].includes(drawing.axisConvention)) return null;
  const units = sanitizeUnitChoice(drawing.units as UnitChoice, unitSystems.si);
  if (Object.keys(units).length !== Object.keys(drawing.units).length) return null;

  let viewport: FavoriteViewport | undefined;
  if (value.viewport !== undefined) {
    if (!isRecord(value.viewport) || !['x', 'y', 'w', 'h'].every((key) => finite(value.viewport![key]))) return null;
    const box = value.viewport;
    if ((box.w as number) <= 0 || (box.h as number) <= 0) return null;
    viewport = { x: box.x as number, y: box.y as number, w: box.w as number, h: box.h as number };
  }

  return {
    schemaVersion: 1,
    id: value.id,
    name: value.name.trim().slice(0, 80),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    model: value.model,
    nodes: value.nodes,
    elements: value.elements,
    viewer: clone(value.viewer),
    drawing: clone(drawing) as DrawingFavorite['drawing'],
    viewport,
  };
};

/** Restore everything atomically: validate into temporary stores before touching the live drawing. */
export const restoreFavorite = (favorite: DrawingFavorite): void => {
  const entry = validateFavorite(favorite);
  if (!entry) throw new Error('This favorite is invalid or belongs to a newer version.');
  const project = useProjectStore();
  const viewer = useViewerStore();
  const app = useAppStore();
  const solver = new LinearStaticSolver();
  const dimensions: DimensionLine[] = [];
  // Deserializing into a scratch solver first means invalid references cannot damage the live project.
  if (!deserializeModel(entry.model, solver, dimensions)) throw new Error('The saved model could not be read.');

  project.clearSelection();
  project.clearSelection2();
  Object.assign(viewer, clone(entry.viewer));
  const units = sanitizeUnitChoice(entry.drawing.units as UnitChoice, unitSystems.si);
  app.applyUnitChoice(units);
  app.numberStyle = entry.drawing.numberStyle as typeof app.numberStyle;
  app.axisConvention = entry.drawing.axisConvention as typeof app.axisConvention;

  resetModel();
  project.solver.domain.nodes.clear();
  project.solver.domain.elements.clear();
  project.solver.domain.materials.clear();
  project.solver.domain.crossSections.clear();
  deserializeModel(entry.model, project.solver, project.dimensions);
  project.modeIndex = 0;
  project.dismissedWarnings = [];
  project.solve();
  undoRedoManager.clearHistory();
  const drawingTab = app.tabs.find((tab) => tab.props.id === 'viewer');
  app.tab = drawingTab?.value ?? app.tab;
};
