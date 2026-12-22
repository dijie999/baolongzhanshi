import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { DofID } from '@edubeam/fem';
import { applyModelPlan, parseModelPlan } from '@/utils/aiModelPlan';
import { useProjectStore } from '@/store/project';

/**
 * Regression test: a vision plan may carry supports only under `supports`, with six 0/1 flags
 * in [Fx,Fy,Fz,Mx,My,Mz] order. The solver needs DofID sets on the nodes (Dx/Dz/Ry for a planar
 * beam). If the flags are passed straight through, the structure is unrestrained and the solve
 * reports a rigid-body mechanism — the user sees "no result on the canvas".
 */
const simplySupportedPlan = {
  nodes: [
    { label: 'A', x: 0, z: 0 },
    { label: 'C', x: 2, z: 0 },
    { label: 'B', x: 4, z: 0 },
  ],
  elements: [
    { label: '1', start: 'A', end: 'C' },
    { label: '2', start: 'C', end: 'B' },
  ],
  supports: [
    { node: 'A', bcs: [1, 1, 1, 1, 0, 1] },
    { node: 'B', bcs: [0, 1, 1, 1, 0, 1] },
  ],
  loads: [{ kind: 'nodal', target: 'C', values: [0, 0, -20000, 0, 0, 0], lcs: false }],
};

describe('AI plan produces a solvable model', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('maps support-only 0/1 flags onto in-plane DofID and solves a simply supported beam', () => {
    const plan = parseModelPlan(simplySupportedPlan);
    expect(plan).not.toBeNull();
    applyModelPlan(plan!);

    const project = useProjectStore();
    const a = project.solver.domain.nodes.get('A')!;
    const b = project.solver.domain.nodes.get('B')!;
    // Six flags [Fx,Fy,Fz,Mx,My,Mz] -> Dx/Dz/Ry only; Dy/Rx/Rz are out of plane.
    expect([...a.bcs].sort()).toEqual([DofID.Dx, DofID.Dz].sort());
    expect([...b.bcs]).toEqual([DofID.Dz]);

    expect(project.solveDiagnostics.errors).toHaveLength(0);
    expect(project.solveDiagnostics.incomplete).toHaveLength(0);
    expect(project.solver.loadCases[0].solved).toBe(true);
  });

  it('flips a y-up downward load (+Fz) onto the solver z-down vertical DOF', () => {
    const plan = parseModelPlan(simplySupportedPlan);
    expect(plan).not.toBeNull();
    applyModelPlan(plan!);

    const project = useProjectStore();
    const load = project.solver.loadCases[0].nodalLoadList[0];
    expect(load.target).toBe('C');
    // Vision emits -20000 (y-up: down is negative); the solver is z-down, so down is +20000.
    expect(load.values[DofID.Dz]).toBe(20000);
  });

  // A vision plan gives element loads six global DOF components [Fx,Fy,Fz,Mx,My,Mz], but the
  // UDL solver and serializer expect two [fx,fz]. If the six are passed through, the serialized
  // model fails validation, undo/redo restore falls back to an empty model, and the canvas shows
  // "no material / no cross section". Regression for the overhanging beam with a 20 kN/m UDL.
  it('collapses a six-component UDL to [fx,fz] and keeps the model restorable and solved', () => {
    const overhangPlan = {
      nodes: [
        { label: 'C', x: 0, z: 0 }, { label: 'A', x: 2, z: 0 }, { label: 'E', x: 4, z: 0 },
        { label: 'B', x: 6, z: 0 }, { label: 'D', x: 8, z: 0 },
      ],
      elements: [
        { label: '1', start: 'C', end: 'A' }, { label: '2', start: 'A', end: 'E' },
        { label: '3', start: 'E', end: 'B' }, { label: '4', start: 'B', end: 'D' },
      ],
      supports: [
        { node: 'A', bcs: [1, 0, 1, 0, 0, 0] },
        { node: 'B', bcs: [0, 0, 1, 0, 0, 0] },
      ],
      loads: [
        { kind: 'nodal', target: 'C', values: [0, 0, -30000, 0, 0, 0], lcs: false },
        { kind: 'nodal', target: 'D', values: [0, 0, -40000, 0, 0, 0], lcs: false },
        { kind: 'element', target: '3', type: 'udl', values: [0, 0, -20000, 0, 0, 0], lcs: false },
      ],
    };

    const plan = parseModelPlan(overhangPlan);
    expect(plan).not.toBeNull();
    applyModelPlan(plan!);

    const project = useProjectStore();
    // The model survives the replace + undo snapshot round-trip (no empty-model fallback).
    expect(project.solver.domain.materials.size).toBeGreaterThan(0);
    expect(project.solver.domain.crossSections.size).toBeGreaterThan(0);
    expect(project.solver.domain.nodes.size).toBe(5);
    expect(project.solver.domain.elements.size).toBe(4);
    expect(project.solveDiagnostics.errors).toHaveLength(0);
    expect(project.solver.loadCases[0].solved).toBe(true);

    // Six global components became two [fx, fz]; fz flipped from y-up (-20000) to z-down (+20000).
    const udl = project.solver.loadCases[0].elementLoadList[0] as unknown as { values: number[] };
    expect(Array.from(udl.values)).toEqual([0, 20000]);

    // Hand-check of the statically determinate beam: RA = 35 kN, RB = 75 kN upward. In the
    // solver's z-down convention the downward loads are positive, so the upward reactions read
    // as negative now.
    const reactionAt = (label: string) => {
      const node = project.solver.domain.nodes.get(label)!;
      const reactions = node.getReactions(project.solver.loadCases[0], true);
      const index = reactions.dofs.findIndex((dof) => dof === DofID.Dz);
      const values = reactions.values;
      return 'get' in values ? (values as { get: (at: number[]) => number }).get([index]) : (values as number[])[index];
    };
    expect(reactionAt('A')).toBeCloseTo(-35000, 0);
    expect(reactionAt('B')).toBeCloseTo(-75000, 0);
  });
});
