import { defineStore } from 'pinia';
import { ref } from 'vue';
import { captureFavorite, FAVORITES_LIMIT, validateFavorite } from '@/utils/favorites';
import type { DrawingFavorite } from '@/types/favorite';

export const FAVORITES_KEY = 'edubeam.favorites';

const readStorage = (): DrawingFavorite[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? '[]');
    return Array.isArray(parsed)
      ? parsed
          .map(validateFavorite)
          .filter((entry): entry is DrawingFavorite => entry !== null)
          .slice(0, FAVORITES_LIMIT)
      : [];
  } catch {
    return [];
  }
};

/** Keep as many favorites as fit; older ones are evicted only when the browser storage is full. */
const writeStorage = (entries: DrawingFavorite[]): DrawingFavorite[] => {
  const kept = [...entries];
  for (;;) {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(kept));
      return kept;
    } catch {
      if (kept.length === 0) return kept;
      kept.pop();
    }
  }
};

export const useFavoritesStore = defineStore('favorites', () => {
  const entries = ref<DrawingFavorite[]>(readStorage());

  const update = (change: (current: DrawingFavorite[]) => DrawingFavorite[]) => {
    entries.value = writeStorage(change(readStorage())).slice(0, FAVORITES_LIMIT);
  };

  const save = (name: string): { ok: boolean; evicted: boolean } => {
    let entry: DrawingFavorite | null = null;
    try {
      entry = validateFavorite(captureFavorite(name));
    } catch (error) {
      console.error('Could not capture drawing favorite', error);
    }
    if (!entry) return { ok: false, evicted: false };
    const captured = entry;
    let previousCount = 0;
    update((current) => {
      previousCount = current.length;
      return [captured, ...current].slice(0, FAVORITES_LIMIT);
    });
    const ok = entries.value.some((item) => item.id === captured.id);
    const evicted = ok && entries.value.length < Math.min(previousCount + 1, FAVORITES_LIMIT);
    return { ok, evicted };
  };

  const rename = (id: string, name: string) => {
    const trimmed = name.trim().slice(0, 80);
    if (!trimmed) return false;
    update((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, name: trimmed, updatedAt: Date.now() } : entry))
    );
    return true;
  };

  const remove = (id: string) => update((current) => current.filter((entry) => entry.id !== id));

  return { entries, save, rename, remove };
});
