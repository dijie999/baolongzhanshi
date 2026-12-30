<template>
  <div
    class="d-flex flex-column fill-height ai-panel"
    :class="{ 'ai-drop-active': dragging }"
    style="background: rgb(var(--v-theme-background))"
    @dragover.prevent="onDragOver"
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
  >
    <div class="pa-3 pb-2">
      <div class="d-flex align-center mb-1">
        <v-icon icon="mdi-brain" color="primary" class="mr-2" size="small" />
        <h3 class="text-subtitle-1 font-weight-bold mb-0">{{ $t('aiAssistant.title') }}</h3>
        <v-spacer />
        <v-btn
          icon="mdi-broom"
          variant="text"
          size="x-small"
          density="comfortable"
          :title="$t('aiAssistant.clear')"
          :disabled="loading || messages.length === 0"
          @click="clearChat"
        />
        <v-btn
          icon="mdi-close"
          variant="text"
          size="x-small"
          density="comfortable"
          :title="$t('aiAssistant.hidePanel')"
          @click="appStore.aiPanelOpen = false"
        />
      </div>
      <p class="text-caption text-medium-emphasis mt-0 mb-2">{{ $t('aiAssistant.subtitle') }}</p>

      <!-- 双模式切换：模式一零基础分步引导 / 模式二反问式自主推导 -->
      <v-btn-toggle
        :model-value="appStore.aiMode"
        mandatory
        density="compact"
        variant="outlined"
        color="primary"
        divided
        class="mb-2 ai-mode-toggle"
        :disabled="loading"
        @update:model-value="onModeChange"
      >
        <v-btn value="guided" size="x-small" class="text-none">
          <v-icon icon="mdi-debug-step-over" size="x-small" class="mr-1" />
          {{ $t('aiAssistant.modeGuided') }}
        </v-btn>
        <v-btn value="socratic" size="x-small" class="text-none">
          <v-icon icon="mdi-comment-question-outline" size="x-small" class="mr-1" />
          {{ $t('aiAssistant.modeSocratic') }}
        </v-btn>
      </v-btn-toggle>
      <p class="text-caption text-medium-emphasis mt-0 mb-2">{{ $t(appStore.aiMode === 'guided' ? 'aiAssistant.modeGuidedDesc' : 'aiAssistant.modeSocraticDesc') }}</p>

      <div class="d-flex flex-wrap ga-1 mb-2">
        <v-btn
          color="primary"
          variant="tonal"
          size="x-small"
          prepend-icon="mdi-camera"
          :disabled="loading"
          @click="cameraInput?.click()"
        >
          {{ $t('aiAssistant.photoSolve') }}
        </v-btn>
        <v-btn
          color="primary"
          variant="tonal"
          size="x-small"
          prepend-icon="mdi-image-plus"
          :disabled="loading"
          @click="imageInput?.click()"
        >
          {{ $t('aiAssistant.uploadImage') }}
        </v-btn>
        <input
          ref="cameraInput"
          type="file"
          accept="image/*"
          capture="environment"
          class="d-none"
          @change="onImageInput"
        />
        <input
          ref="imageInput"
          type="file"
          accept="image/*"
          multiple
          class="d-none"
          @change="onImageInput"
        />
      </div>
      <p class="text-caption text-medium-emphasis mt-0 mb-2">{{ pasteHint }} · {{ dropHint }}</p>

      <div v-if="appStore.aiMode === 'guided'" class="d-flex flex-wrap ga-1">
        <v-btn
          color="primary"
          variant="tonal"
          size="x-small"
          prepend-icon="mdi-debug-step-over"
          :disabled="loading"
          @click="send(t('aiAssistant.promptGuide'))"
        >
          {{ $t('aiAssistant.explain') }}
        </v-btn>
        <v-btn
          color="primary"
          variant="tonal"
          size="x-small"
          prepend-icon="mdi-sigma"
          :disabled="loading"
          @click="send(t('aiAssistant.promptFormula'))"
        >
          {{ $t('aiAssistant.beginner') }}
        </v-btn>
        <v-btn
          color="primary"
          variant="tonal"
          size="x-small"
          prepend-icon="mdi-check-decagram"
          :disabled="loading"
          @click="send(t('aiAssistant.promptVerify'))"
        >
          {{ $t('aiAssistant.check') }}
        </v-btn>
      </div>
    </div>

    <v-divider />

    <div ref="scroller" class="flex-grow-1 overflow-y-auto px-3 py-3">
      <div v-if="messages.length === 0" class="text-body-2 text-medium-emphasis">
        {{ $t(appStore.aiMode === 'guided' ? 'aiAssistant.welcome' : 'aiAssistant.welcomeSocratic') }}
      </div>

      <div v-for="(message, index) in messages" :key="index" class="mb-4">
        <div
          class="text-caption font-weight-bold mb-1"
          :class="message.role === 'user' ? 'text-primary' : 'text-medium-emphasis'"
        >
          {{ message.role === 'user' ? $t('common.actions') : $t('aiAssistant.title') }}
        </div>
        <div class="text-body-2 ai-message" :class="{ 'ai-message-user': message.role === 'user' }">
          {{ message.content }}
        </div>
        <img v-if="message.image" :src="message.image" class="ai-image mt-2" :alt="$t('aiAssistant.imageAttached')" />

        <!-- Clickable choices: only the newest assistant turn in guided mode offers them -->
        <div
          v-if="message.role === 'assistant' && appStore.aiMode === 'guided' && index === messages.length - 1 && (message.choices?.length || !message.done)"
          class="d-flex flex-column ga-1 mt-3"
        >
          <div class="text-caption text-medium-emphasis">{{ $t('aiAssistant.choose') }}</div>
          <v-btn
            v-for="(choice, ci) in message.choices"
            :key="ci"
            color="primary"
            variant="outlined"
            size="small"
            block
            class="ai-choice justify-start text-none"
            :disabled="loading"
            @click="send(choice)"
          >
            <v-icon icon="mdi-arrow-right-circle-outline" size="x-small" class="mr-2" />
            {{ choice }}
          </v-btn>
          <!-- Fixed advance option: confirm this micro-step and move on to the next teaching step -->
          <v-btn
            v-if="!message.done"
            color="primary"
            variant="tonal"
            size="small"
            block
            class="ai-choice ai-next-step justify-start text-none"
            :disabled="loading"
            @click="send(t('aiAssistant.nextStep'))"
          >
            <v-icon icon="mdi-check-circle-outline" size="x-small" class="mr-2" />
            {{ $t('aiAssistant.nextStep') }}
          </v-btn>
        </div>

        <!-- 模式一通关：提示可切换到模式二继续进阶 -->
        <div
          v-if="message.role === 'assistant' && message.done && appStore.aiMode === 'guided'"
          class="mt-3"
        >
          <v-alert type="success" variant="tonal" density="compact" class="mb-0">
            <div class="d-flex align-center flex-wrap ga-2">
              <span>{{ $t('aiAssistant.mode1Done') }}</span>
              <v-btn size="x-small" variant="text" color="primary" class="text-none" @click="onModeChange('socratic')">
                {{ $t('aiAssistant.switchToSocratic') }}
              </v-btn>
            </div>
          </v-alert>
        </div>
      </div>

      <div v-if="pendingPlan" class="mb-3">
        <v-alert type="info" variant="tonal" density="compact">
          <div class="text-caption font-weight-bold mb-1">{{ $t('aiAssistant.planTitle') }}</div>
          <div class="text-body-2 mb-2">{{ planDescription }}</div>
          <v-btn
            color="primary"
            size="x-small"
            variant="text"
            class="text-none"
            :disabled="loading"
            @click="applyPendingPlan"
          >
            {{ $t('aiAssistant.applyPlan') }}
          </v-btn>
        </v-alert>
      </div>

      <div v-if="loading" class="d-flex align-center text-body-2 text-medium-emphasis">
        <v-progress-circular indeterminate size="16" width="2" class="mr-2" />
        {{ stage === 'recognizing' ? $t('aiAssistant.recognizing') : $t('aiAssistant.thinking') }}
      </div>
    </div>

    <v-divider />

    <div class="pa-3 pt-2">
      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-2">{{ error }}</v-alert>
      <div class="d-flex align-end ga-2">
        <v-textarea
          v-model="question"
          :label="$t('aiAssistant.placeholder')"
          auto-grow
          rows="2"
          max-rows="5"
          density="compact"
          variant="outlined"
          hide-details
          :disabled="loading"
          @keydown.enter.exact.prevent="submit"
          @paste="onPaste"
        />
        <v-btn
          color="primary"
          size="small"
          icon="mdi-send"
          :loading="loading"
          :disabled="!question.trim()"
          :title="$t('aiAssistant.send')"
          @click="submit"
        />
      </div>
      <p class="text-caption text-medium-emphasis mt-2 mb-0">{{ $t('aiAssistant.disclaimer') }}</p>
    </div>
  </div>
</template>

<script lang="ts">
export default { name: 'AIAssistant' };
</script>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { askAI, recognizeImage } from '@/services/ai';
import { buildAIContext, currentModelKey, type AiMessage } from '@/utils/aiContext';
import { applyAiPlan, describePlan, parseModelPlan, type AiModelPlan } from '@/utils/aiModelPlan';
import { fileToImageDataUrl, isImageFile } from '@/utils/imageInput';
import { useAppStore } from '@/store/app';

type ChatMessage = AiMessage & { choices?: string[]; done?: boolean; image?: string };

const { t } = useI18n();
const appStore = useAppStore();

const messages = ref<ChatMessage[]>([]);
const question = ref('');
const loading = ref(false);
/** Which long-running step is showing the spinner: vision recognition or the teaching turn. */
const stage = ref<'recognizing' | 'guiding'>('guiding');
const error = ref('');
const scroller = ref<HTMLElement | null>(null);
const cameraInput = ref<HTMLInputElement | null>(null);
const imageInput = ref<HTMLInputElement | null>(null);
const dragging = ref(false);
const pendingPlan = ref<AiModelPlan | null>(null);
// The conversation belongs to one drawing. If the canvas changes, start a fresh teaching session
// instead of letting the tutor mix the new geometry with answers about the previous problem.
const lastAskedModelKey = ref('');
const pasteHint = computed(() => t('aiAssistant.pasteHint'));
const dropHint = computed(() => t('aiAssistant.dropHint'));
const planDescription = computed(() => (pendingPlan.value ? describePlan(pendingPlan.value) : ''));
let controller: AbortController | null = null;

const scrollToBottom = async () => {
  await nextTick();
  const el = scroller.value;
  if (el) el.scrollTop = el.scrollHeight;
};

const send = async (text: string) => {
  const content = text.trim();
  if (!content || loading.value) return;

  stage.value = 'guiding';
  error.value = '';
  const modelKey = currentModelKey();
  if (lastAskedModelKey.value && lastAskedModelKey.value !== modelKey) {
    messages.value = [];
    pendingPlan.value = null;
  }
  const history: ChatMessage[] = [...messages.value, { role: 'user', content }];
  messages.value = history;
  question.value = '';
  loading.value = true;
  await scrollToBottom();

  controller = new AbortController();
  try {
    const reply = await askAI(history, buildAIContext(), appStore.aiMode, controller.signal);
    lastAskedModelKey.value = modelKey;
    messages.value = [...history, { role: 'assistant', content: reply.reply, choices: reply.choices, done: reply.done }];
  } catch (e) {
    error.value = `${t('aiAssistant.error')}: ${e instanceof Error ? e.message : String(e)}`;
    messages.value = history;
  } finally {
    loading.value = false;
    controller = null;
    await scrollToBottom();
  }
};

/** Shared entry for camera, file picker, Ctrl+V and drop: compress first, then recognise. */
const handleImageFile = async (file?: File | null) => {
  if (!file || loading.value) return;
  if (!isImageFile(file)) {
    error.value = t('aiAssistant.imageOnly');
    return;
  }

  error.value = '';
  stage.value = 'recognizing';
  loading.value = true;
  // A newly uploaded image is a new problem. Never carry the previous problem's teaching history
  // into recognition or the first guided reply.
  appStore.aiProblem = '';
  appStore.aiProblemModelKey = '';
  pendingPlan.value = null;
  lastAskedModelKey.value = '';
  await scrollToBottom();

  controller = new AbortController();
  try {
    const image = await fileToImageDataUrl(file);
    const withImage: ChatMessage[] = [{ role: 'user', content: t('aiAssistant.imageAttached'), image }];
    messages.value = withImage;
    await scrollToBottom();

    // The vision model is a reasoning model: occasionally its thinking consumes the whole token
    // budget and the JSON plan is truncated. Retry once with a fresh request before giving up.
    let result = await recognizeImage(image, t('aiAssistant.recognizePrompt'), controller.signal);
    let parsed = result.plan ? parseModelPlan(result.plan) : null;
    if (!parsed) {
      messages.value = [...withImage, { role: 'assistant', content: t('aiAssistant.recognizing') }];
      await scrollToBottom();
      result = await recognizeImage(image, t('aiAssistant.recognizePrompt'), controller.signal);
      parsed = result.plan ? parseModelPlan(result.plan) : null;
    }

    appStore.aiProblem = result.problem;
    pendingPlan.value = parsed;
    if (!parsed) error.value = t('aiAssistant.noPlan');

    // Recognising a problem should immediately render it on the canvas: the user asks for the
    // structure to be drawn, not for a plan they have to apply by hand. Keep pendingPlan so the
    // card stays visible (and can re-apply after an undo), but apply the model up front.
    if (parsed) applyAiPlan(parsed);

    // Bind the recognised wording to the exact canvas it describes. If the user edits the model
    // afterwards, buildAIContext will mark this problem as stale and omit it automatically.
    appStore.aiProblemModelKey = currentModelKey();
    lastAskedModelKey.value = appStore.aiProblemModelKey;

    messages.value = [
      ...withImage,
      {
        role: 'assistant',
        content: result.problem ? `${t('aiAssistant.recognized')}\n${result.problem}` : t('aiAssistant.noPlan'),
      },
      ...(parsed ? [{ role: 'assistant' as const, content: t('aiAssistant.planApplied') }] : []),
    ];
    await scrollToBottom();

    // Teaching is the point of an upload, not just drawing. Start the step-by-step guidance even
    // when the plan failed to parse, as long as the problem text was recognised — otherwise the
    // user sees only an error and no choice buttons. `send` switches the spinner back to guiding.
    if (appStore.aiMode === 'guided' && result.problem) {
      loading.value = false;
      controller = null;
      await send(t('aiAssistant.promptGuide'));
      return;
    }
  } catch (e) {
    error.value = `${t('aiAssistant.error')}: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    loading.value = false;
    controller = null;
    await scrollToBottom();
  }
};

const onImageInput = (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  input.value = '';
  void handleImageFile(file);
};

const onPaste = (event: ClipboardEvent) => {
  const file = Array.from(event.clipboardData?.items ?? [])
    .find((item) => item.type.startsWith('image/'))
    ?.getAsFile();
  if (!file) return;
  event.preventDefault();
  void handleImageFile(file);
};

const onDragOver = () => {
  dragging.value = true;
};

const onDragLeave = () => {
  dragging.value = false;
};

const onDrop = (event: DragEvent) => {
  dragging.value = false;
  const file = Array.from(event.dataTransfer?.files ?? []).find(isImageFile);
  if (file) void handleImageFile(file);
};

const applyPendingPlan = async () => {
  const plan = pendingPlan.value;
  if (!plan || loading.value) return;
  applyAiPlan(plan);
  pendingPlan.value = null;
  messages.value = [...messages.value, { role: 'assistant', content: t('aiAssistant.planApplied') }];
  await scrollToBottom();
};

const submit = () => send(question.value);

const clearChat = () => {
  messages.value = [];
  error.value = '';
  pendingPlan.value = null;
  lastAskedModelKey.value = '';
};

/** Switching tutor mode starts a fresh conversation: the two modes teach in fundamentally different ways. */
const onModeChange = (value: unknown) => {
  const next = value === 'socratic' ? 'socratic' : 'guided';
  if (next === appStore.aiMode) return;
  controller?.abort();
  controller = null;
  loading.value = false;
  appStore.aiMode = next;
  clearChat();
};

onUnmounted(() => controller?.abort());
</script>

<style scoped>
.ai-message {
  white-space: pre-wrap;
  line-height: 1.6;
}
.ai-message-user {
  font-weight: 500;
}
.ai-choice {
  min-height: 32px;
  border-color: rgba(var(--v-theme-primary), 0.4);
}
.ai-next-step {
  border-color: rgba(var(--v-theme-primary), 0.7);
  font-weight: 500;
}
.ai-mode-toggle {
  width: 100%;
}
.ai-mode-toggle .v-btn {
  flex: 1 1 0;
}
.ai-image {
  max-width: 100%;
  max-height: 180px;
  border-radius: 8px;
  border: 1px solid rgba(var(--v-theme-primary), 0.25);
}
.ai-drop-active {
  outline: 2px dashed rgb(var(--v-theme-primary));
  outline-offset: -4px;
}
</style>
