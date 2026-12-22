import { describe, expect, it } from 'vitest';
import { describePlan, parseModelPlan } from '@/utils/aiModelPlan';

const validPlan = {
  nodes: [
    { label: 'A', x: 0, z: 0, bcs: [1, 0, 1, 0, 0, 1] },
    { label: 'B', x: 6, z: 0, bcs: [0, 0, 1, 0, 0, 0] },
  ],
  elements: [{ label: '1', start: 'A', end: 'B' }],
  supports: [{ node: 'A', bcs: [1, 0, 1, 0, 0, 1] }],
  loads: [{ kind: 'element', target: '1', values: [0, -20000, 0, 0.333], lcs: true, type: 'concentrated' }],
};

describe('AI model plan', () => {
  it('parses the node/element/support/load schema and forces global load coordinates', () => {
    const plan = parseModelPlan(validPlan);
    expect(plan).not.toBeNull();
    expect(plan?.nodes).toHaveLength(2);
    expect(plan?.elements[0]).toMatchObject({ label: '1', start: 'A', end: 'B' });
    expect(plan?.supports).toHaveLength(1);
    expect(plan?.loads[0].lcs).toBe(false);
    expect(plan?.loads[0].target).toBe('1');
  });

  it('accepts three-value nodal loads as global Fx/Fz/My', () => {
    const plan = parseModelPlan({
      ...validPlan,
      loads: [{ kind: 'nodal', target: 'B', values: [0, -18000, 0] }],
    });
    expect(plan?.loads[0].values).toEqual([0, 0, -18000, 0, 0, 0]);
    expect(plan?.loads[0].lcs).toBe(false);
  });

  it('rejects loads pointing at unknown nodes', () => {
    expect(parseModelPlan({ ...validPlan, loads: [{ kind: 'nodal', target: 'X', values: [0, -1, 0] }] })).toBeNull();
  });

  it('describes the plan for confirmation before applying it', () => {
    const plan = parseModelPlan(validPlan);
    expect(plan && describePlan(plan)).toContain('荷载按全局坐标（lcs=false）录入');
  });
});
