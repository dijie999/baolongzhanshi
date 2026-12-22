<template>
  <v-dialog v-model="open" max-width="960" scrollable>
    <v-card class="pa-1">
      <v-card-title>
        <div class="d-flex align-center">
          <div class="flex-grow-1">{{ $t('favorites.title') }}</div>
          <v-btn
            icon="mdi-close"
            size="small"
            variant="text"
            :aria-label="$t('dialogs.common.cancel')"
            @click="closeModal()"
          />
        </div>
      </v-card-title>
      <v-card-text class="pt-0">
        <p class="text-body-2 text-medium-emphasis">{{ $t('favorites.instructions') }}</p>
        <div class="d-flex ga-2 mb-4">
          <v-text-field
            v-model="draftName"
            density="compact"
            hide-details
            :label="$t('favorites.name')"
            @keyup.enter="saveCurrent"
          />
          <v-btn color="primary" variant="tonal" class="text-none" :disabled="!draftName.trim()" @click="saveCurrent">
            <v-icon class="mr-1">mdi-star-plus-outline</v-icon>{{ $t('favorites.saveCurrent') }}
          </v-btn>
        </div>
        <p v-if="favorites.entries.length === 0" class="text-body-2 text-medium-emphasis py-6">
          {{ $t('favorites.empty') }}
        </p>
        <div v-else class="favorite-grid">
          <v-card v-for="{ entry, ...preview } in previews" :key="entry.id" variant="outlined" class="favorite-card">
            <button class="favorite-preview" :aria-label="$t('favorites.restore')" @click="restore(entry)">
              <SVGElementViewer
                :id="`favorite-${entry.id}`"
                :theme="themeName"
                :solver="preview.solver"
                :nodes="preview.nodes"
                :elements="preview.elements"
                :nodal-loads="preview.nodalLoads"
                :element-loads="preview.elementLoads"
                :show-loads="true"
                :show-reactions="false"
                :show-deformed-shape="false"
                :show-normal-force="false"
                :show-shear-force="false"
                :show-moments="false"
                :padding="6"
                :mobile-padding="6"
                :zoom-enabled="false"
                :results-scale-px="28"
                :support-size="0.5"
                :plot="tileLook"
              />
            </button>
            <v-card-text class="pa-3">
              <v-text-field
                v-if="renaming === entry.id"
                v-model="renameDraft"
                density="compact"
                autofocus
                hide-details
                :label="$t('favorites.name')"
                @keyup.enter="commitRename(entry)"
                @keyup.esc="renaming = null"
              />
              <div v-else class="d-flex align-center">
                <div class="text-body-2 font-weight-medium flex-grow-1 text-truncate" :title="entry.name">
                  {{ entry.name }}
                </div>
                <v-btn
                  icon="mdi-pencil-outline"
                  size="x-small"
                  variant="text"
                  :aria-label="$t('favorites.rename')"
                  @click="startRename(entry)"
                />
              </div>
              <div class="text-caption text-medium-emphasis mt-1">{{ formatDate(entry.updatedAt) }}</div>
              <div class="text-caption text-medium-emphasis">
                {{ $t('favorites.counts', { nodes: entry.nodes, elements: entry.elements }) }}
              </div>
              <div class="d-flex align-center mt-2">
                <v-btn size="small" variant="tonal" color="primary" class="text-none" @click="restore(entry)">{{
                  $t('favorites.restore')
                }}</v-btn>
                <v-spacer />
                <v-btn
                  v-if="renaming === entry.id"
                  size="small"
                  variant="text"
                  class="text-none"
                  @click="commitRename(entry)"
                  >{{ $t('common.saveProject') }}</v-btn
                >
                <v-btn
                  icon="mdi-delete-outline"
                  size="small"
                  variant="text"
                  :aria-label="$t('favorites.remove')"
                  @click="askRemove(entry)"
                />
              </div>
              <div v-if="removing === entry.id" class="mt-2">
                <div class="text-caption mb-1">{{ $t('favorites.confirmRemove') }}</div>
                <v-btn size="small" color="error" variant="tonal" class="text-none" @click="remove(entry)">{{
                  $t('favorites.remove')
                }}</v-btn>
                <v-btn size="small" variant="text" class="text-none" @click="removing = null">{{
                  $t('dialogs.common.cancel')
                }}</v-btn>
              </div>
            </v-card-text>
          </v-card>
        </div>
      </v-card-text>
    </v-card>
    <v-snackbar v-model="notice" :timeout="3500" color="info">{{ noticeText }}</v-snackbar>
  </v-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { closeModal } from 'jenesius-vue-modal';
import { LinearStaticSolver } from '@edubeam/fem';
import SVGElementViewer from '../SVGElementViewer.vue';
import { useThemeName } from '@/utils/theme';
import { useTileLook } from '@/utils/useEditorLook';
import { deserializeModel } from '@/utils/serializeModel';
import { restoreFavorite } from '@/utils/favorites';
import { useFavoritesStore } from '@/store/favorites';
import { useAppStore } from '@/store/app';
import { eventBus, EventType } from '@/EventBus';
import type { DrawingFavorite } from '@/types/favorite';
import type { DimensionLine } from '@/types/dimension';

const open = ref(true);
const favorites = useFavoritesStore();
const appStore = useAppStore();
const { t } = useI18n();
const themeName = useThemeName();
const tileLook = useTileLook();
const draftName = ref('');
const renaming = ref<string | null>(null);
const renameDraft = ref('');
const removing = ref<string | null>(null);
const notice = ref(false);
const noticeText = ref('');

const previews = computed(() =>
  favorites.entries.map((entry) => {
    const solver = new LinearStaticSolver();
    const dimensions: DimensionLine[] = [];
    deserializeModel(entry.model, solver, dimensions);
    return {
      entry,
      solver,
      nodes: [...solver.domain.nodes.values()],
      elements: [...solver.domain.elements.values()],
      nodalLoads: solver.loadCases[0].nodalLoadList,
      elementLoads: solver.loadCases[0].elementLoadList,
    };
  })
);

const formatDate = (time: number) => {
  try {
    return new Intl.DateTimeFormat(appStore.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(time);
  } catch {
    return new Date(time).toLocaleString();
  }
};

const saveCurrent = () => {
  if (!draftName.value.trim()) return;
  const result = favorites.save(draftName.value);
  noticeText.value = result.ok
    ? result.evicted
      ? `${t('favorites.saved')} ${t('favorites.evicted')}`
      : t('favorites.saved')
    : t('favorites.saveFailed');
  notice.value = true;
  if (result.ok) draftName.value = '';
};

const restore = (entry: DrawingFavorite) => {
  try {
    restoreFavorite(entry);
    closeModal();
    // Wait for the viewer tab to mount before restoring its camera.
    setTimeout(() => {
      if (entry.viewport) eventBus.emit(EventType.RESTORE_VIEWPORT, entry.viewport);
      else eventBus.emit(EventType.FIT_CONTENT);
    }, 50);
  } catch (error) {
    console.error(error);
    noticeText.value = t('favorites.restoreFailed');
    notice.value = true;
  }
};

const startRename = (entry: DrawingFavorite) => {
  renaming.value = entry.id;
  renameDraft.value = entry.name;
  removing.value = null;
};
const commitRename = (entry: DrawingFavorite) => {
  if (favorites.rename(entry.id, renameDraft.value)) renaming.value = null;
};
const askRemove = (entry: DrawingFavorite) => {
  removing.value = entry.id;
  renaming.value = null;
};
const remove = (entry: DrawingFavorite) => {
  favorites.remove(entry.id);
  removing.value = null;
};
</script>

<style scoped>
.favorite-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
}
.favorite-card {
  overflow: hidden;
}
.favorite-preview {
  display: block;
  width: 100%;
  height: 140px;
  padding: 0;
  border: 0;
  border-bottom: 1px solid rgba(var(--v-border-color), 0.25);
  background: transparent;
  cursor: pointer;
}
</style>
