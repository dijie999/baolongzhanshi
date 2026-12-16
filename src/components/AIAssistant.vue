<template>
  <div class="fill-height overflow-y-auto pa-4" style="background: rgb(var(--v-theme-background))">
    <div class="mx-auto" style="max-width: 900px">
      <div class="d-flex align-center mb-1">
        <v-icon icon="mdi-brain" color="primary" class="mr-2" />
        <h2 class="text-h5">{{ $t('aiAssistant.title') }}</h2>
      </div>
      <p class="text-body-2 text-medium-emphasis mt-0">{{ $t('aiAssistant.subtitle') }}</p>
      <v-alert type="info" variant="tonal" density="compact" class="mb-4">
        {{ $t('aiAssistant.disclaimer') }}
      </v-alert>

      <div class="d-flex flex-wrap ga-2 mb-4">
        <v-btn
          color="primary"
          variant="tonal"
          size="small"
          prepend-icon="mdi-debug-step-over"
          @click="send(t('aiAssistant.promptGuide'))"
        >
          {{ $t('aiAssistant.explain') }}
        </v-btn>
        <v-btn
          color="primary"
          variant="tonal"
          size="small"
          prepend-icon="mdi-sigma"
          @click="send(t('aiAssistant.promptFormula'))"
        >
          {{ $t('aiAssistant.beginner') }}
        </v-btn>
        <v-btn
          color="primary"
          variant="tonal"
          size="small"
          prepend-icon="mdi-check-decagram"
          @click="send(t('aiAssistant.promptVerify'))"
        >
          {{ $t('aiAssistant.check') }}
        </v-btn>
        <v-spacer />
        <v-btn
          variant="text"
          size="small"
          prepend-icon="mdi-broom"
          :disabled="loading || messages.length === 0"
          @click="clearChat"
        >
          {{ $t('aiAssistant.clear') }}
        </v-btn>
      </div>

      <v-card variant="outlined" class="mb-4">
        <v-card-text>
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
          </div>
          <div v-if="loading" class="d-flex align-center text-body-2 text-medium-emphasis">
            <v-progress-circular indeterminate size="16" width="2" class="mr-2" />
            {{ $t('aiAssistant.thinking') }}
          </div>
        </v-card-text>
      </v-card>

      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-4">{{ error }}</v-alert>

      <v-row no-gutters align="end">
        <v-col>
          <v-textarea
            v-model="question"
            :label="$t('aiAssistant.placeholder')"
            auto-grow
            rows="2"
            density="compact"
            variant="outlined"
            hide-details
            :disabled="loading"
            @keydown.enter.exact.prevent="submit"
          />
        </v-col>
        <v-col cols="auto" class="pl-2">
          <v-btn
            color="primary"
            size="large"
            prepend-icon="mdi-send"
            :loading="loading"
            :disabled="!question.trim()"
            @click="submit"
          >
            {{ $t('aiAssistant.send') }}
          </v-btn>
        </v-col>
      </v-row>
    </div>
  </div>
</template>

<script lang="ts">
export default { name: 'AIAssistant' };
</script>

<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { askAI } from '@/services/ai';
import { buildAIContext, type AiMessage } from '@/utils/aiContext';

const { t } = useI18n();

const messages = ref<AiMessage[]>([]);
const question = ref('');
const loading = ref(false);
const error = ref('');
let controller: AbortController | null = null;

const send = async (text: string) => {
  const content = text.trim();
  if (!content || loading.value) return;

  error.value = '';
  const history: AiMessage[] = [...messages.value, { role: 'user', content }];
  messages.value = history;
  question.value = '';
  loading.value = true;

  controller = new AbortController();
  try {
    const reply = await askAI(history, buildAIContext(), controller.signal);
    messages.value = [...history, { role: 'assistant', content: reply.reply }];
  } catch (e) {
    error.value = `${t('aiAssistant.error')}: ${e instanceof Error ? e.message : String(e)}`;
    messages.value = history;
  } finally {
    loading.value = false;
    controller = null;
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
</style>
