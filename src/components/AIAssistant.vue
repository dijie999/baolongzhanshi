<template>
  <div class="d-flex flex-column fill-height ai-panel" style="background: rgb(var(--v-theme-background))">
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

      <div class="d-flex flex-wrap ga-1">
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
        {{ $t('aiAssistant.welcome') }}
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

        <!-- Clickable choices: only the newest assistant turn offers them -->
        <div
          v-if="message.role === 'assistant' && index === messages.length - 1 && message.choices?.length"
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
        </div>
      </div>

      <div v-if="loading" class="d-flex align-center text-body-2 text-medium-emphasis">
        <v-progress-circular indeterminate size="16" width="2" class="mr-2" />
        {{ $t('aiAssistant.thinking') }}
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
import { nextTick, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { askAI } from '@/services/ai';
import { buildAIContext, type AiMessage } from '@/utils/aiContext';
import { useAppStore } from '@/store/app';

type ChatMessage = AiMessage & { choices?: string[] };

const { t } = useI18n();
const appStore = useAppStore();

const messages = ref<ChatMessage[]>([]);
const question = ref('');
const loading = ref(false);
const error = ref('');
const scroller = ref<HTMLElement | null>(null);
let controller: AbortController | null = null;

const scrollToBottom = async () => {
  await nextTick();
  const el = scroller.value;
  if (el) el.scrollTop = el.scrollHeight;
};

const send = async (text: string) => {
  const content = text.trim();
  if (!content || loading.value) return;

  error.value = '';
  const history: ChatMessage[] = [...messages.value, { role: 'user', content }];
  messages.value = history;
  question.value = '';
  loading.value = true;
  await scrollToBottom();

  controller = new AbortController();
  try {
    const reply = await askAI(history, buildAIContext(), controller.signal);
    messages.value = [...history, { role: 'assistant', content: reply.reply, choices: reply.choices }];
  } catch (e) {
    error.value = `${t('aiAssistant.error')}: ${e instanceof Error ? e.message : String(e)}`;
    messages.value = history;
  } finally {
    loading.value = false;
    controller = null;
    await scrollToBottom();
  }
};

const submit = () => send(question.value);

const clearChat = () => {
  messages.value = [];
  error.value = '';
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
</style>
