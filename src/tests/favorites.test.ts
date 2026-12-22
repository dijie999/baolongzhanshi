import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useFavoritesStore, FAVORITES_KEY } from '@/store/favorites';
import { useProjectStore } from '@/store/project';
import { useViewerStore } from '@/store/viewer';
import { useAppStore } from '@/store/app';
import { captureFavorite, restoreFavorite, validateFavorite } from '@/utils/favorites';
import { buildStarterModel } from '@/utils/starterModel';
import { resetModel, serializeModel } from '@/utils';
import { undoRedoManager } from '@/CommandManager';

const loadDrawing = () => {
  resetModel();
  buildStarterModel(useProjectStore().solver, useProjectStore().dimensions);
};

describe('drawing favorites', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    loadDrawing();
  });

  it('saves, persists and restores the complete model and viewer state', () => {
    const project = useProjectStore();
    const viewer = useViewerStore();
    const favorites = useFavoritesStore();
    viewer.showBendingMoment = false;
    viewer.showGrid = false;
    viewer.renderer = 'classic';
    viewer.showData = true;
    const model = serializeModel(project.solver, project.dimensions);

    expect(favorites.save('考试题 A').ok).toBe(true);
    expect(favorites.entries[0].model).toBe(model);
    setActivePinia(createPinia());
    loadDrawing();
    const reloaded = useFavoritesStore();
    expect(reloaded.entries).toHaveLength(1);

    restoreFavorite(reloaded.entries[0]);
    expect(serializeModel(project.solver, project.dimensions)).toBe(model);
    expect(project.dimensions).toHaveLength(1);
    expect(viewer).toMatchObject({ showBendingMoment: false, showGrid: false, renderer: 'classic', showData: true });
  });

  it('restores units, axis convention and the drawing camera', () => {
    const app = useAppStore();
    const favorite = captureFavorite('带视角');
    favorite.drawing.axisConvention = 'y-up';
    favorite.drawing.numberStyle = 'engineering';
    favorite.viewport = { x: -10, y: 20, w: 800, h: 600 };
    restoreFavorite(favorite);
    expect(app.axisConvention).toBe('y-up');
    expect(app.numberStyle).toBe('engineering');
    expect(validateFavorite(favorite)?.viewport).toEqual(favorite.viewport);
  });

  it('renames and removes favorites', () => {
    const favorites = useFavoritesStore();
    favorites.save('旧名字');
    const id = favorites.entries[0].id;
    expect(favorites.rename(id, '新名字')).toBe(true);
    expect(favorites.entries[0].name).toBe('新名字');
    favorites.remove(id);
    expect(favorites.entries).toHaveLength(0);
    expect(localStorage.getItem(FAVORITES_KEY)).toBe('[]');
  });

  it('rejects corrupt data without changing the current drawing', () => {
    const project = useProjectStore();
    const before = serializeModel(project.solver, project.dimensions);
    const favorite = captureFavorite('损坏测试');
    expect(validateFavorite({ ...favorite, model: 'not-a-model' })).toBeNull();
    expect(validateFavorite({ ...favorite, viewport: { x: 0, y: 0, w: -1, h: 2 } })).toBeNull();
    expect(() => restoreFavorite({ ...favorite, viewer: {} })).toThrow();
    expect(serializeModel(project.solver, project.dimensions)).toBe(before);
  });

  it('clears old undo history after a complete restore', () => {
    const favorite = captureFavorite('历史测试');
    const clear = vi.spyOn(undoRedoManager, 'clearHistory');
    restoreFavorite(favorite);
    expect(clear).toHaveBeenCalledOnce();
    clear.mockRestore();
  });
});
