<script setup lang="ts">
import { ref, watch } from 'vue';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';

const features = useSessionFeaturesStore();
const moderators = ref<{ id: string; name: string }[]>([]);
const error = ref('');

const endpoint = () => `/api/meetings/state/${encodeURIComponent(features.currentRoomName)}/access/moderators`;

async function load() {
  try {
    const res = await fetch(endpoint());
    if (res.ok) moderators.value = (await res.json()).moderators;
  } catch (err) {
    console.error('Failed to load saved moderators:', err);
  }
}

async function remove(id: string) {
  error.value = '';
  try {
    const res = await fetch(`${endpoint()}/remove`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (!res.ok) throw new Error(`Server returned ${res.status}`);
    await load();
  } catch (err) {
    console.error('Failed to remove saved moderator:', err);
    error.value = 'Could not remove this moderator. Please try again.';
  }
}

watch(() => features.savedModeratorsVersion, load, { immediate: true });
</script>

<template>
  <div v-if="moderators.length" class="savedModerators">
    <h3 class="title">Saved moderators</h3>
    <p class="hint">Promoted during a call. They keep this role when they rejoin, until you remove it.</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div v-for="moderator in moderators" :key="moderator.id" class="row">
      <span>{{ moderator.name }}</span>
      <button type="button" class="removeBtn" :aria-label="`Remove ${moderator.name} as moderator`" @click="remove(moderator.id)">
        Remove
      </button>
    </div>
  </div>
</template>

<style scoped>
.savedModerators {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--line-light, #cbd5e1);
}
.title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--color-text-default, #0f172a);
}
.hint,
.error {
  margin: 2px 0 8px;
  font-size: 12px;
  color: var(--color-mono40, #64748b);
}
.error {
  color: #b91c1c;
}
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 0;
  font-size: 13px;
}
.row span {
  overflow-wrap: anywhere;
}
.removeBtn {
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 5px 10px;
  font-size: 12px;
  font-weight: 500;
  font-family: var(--font-body);
  cursor: pointer;
  background: rgba(239, 68, 68, 0.12);
  color: #b91c1c;
}
</style>
