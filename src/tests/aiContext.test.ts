import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { DofID, LinearStaticSolver } from '@edubeam/fem';
import { useAppStore } from '@/store/app';
import { useProjectStore } from '@/store/project';
import { buildAIContext, currentModelKey, modelKeyFromProject } from '@/utils/aiContext';

const installModel = (span = 4) => {
  const solver = new LinearStaticSolver();
  solver.domain.createNode('A', [0, 0, 0], [DofID.Dx, DofID.Dz]);
  solver.domain.createNode('B', [span, 0, 0], [DofID.Dz]);
  useProjectStore().solver = solver;
};

describe('AI current-problem grounding', () => {
  beforeEach(() => {
    vi.stubGlobal('APP_VERSION', 'test');
    vi.stubGlobal('APP_COMMIT', 'test');
    setActivePinia(createPinia());
  });

  it('keeps a recognised problem only while the canvas still matches it', () => {
    installModel();
    const app = useAppStore();
    app.aiProblem = '简支梁，跨度 4 m，求跨中弯矩。';
    app.aiProblemModelKey = currentModelKey();

    const matched = JSON.parse(buildAIContext());
    expect(matched.problemStatus).toBe('matched');
    expect(matched.problem).toContain('跨度 4 m');

    installModel(6);
    const stale = JSON.parse(buildAIContext());
    expect(stale.problemStatus).toBe('stale');
    expect(stale.problem).toBe('');
    expect(stale.project.domain.nodes.find((n: { label: string }) => n.label === 'B').coords[0]).toBe(6);
  });

  it('does not invent a problem when none was recognised', () => {
    installModel();
    const context = JSON.parse(buildAIContext());
    expect(context.problemStatus).toBe('none');
    expect(context.problem).toBe('');
  });

  it('produces a stable key for the same model and a different key after an edit', () => {
    installModel();
    const first = currentModelKey();
    expect(currentModelKey()).toBe(first);
    installModel(5);
    expect(currentModelKey()).not.toBe(first);
    expect(modelKeyFromProject({ domain: { nodes: [{ x: 1 }] } })).not.toBe(
      modelKeyFromProject({ domain: { nodes: [{ x: 2 }] } })
    );
  });
});
