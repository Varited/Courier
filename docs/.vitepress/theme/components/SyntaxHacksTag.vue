<script setup lang="ts">
import { onMounted, ref } from 'vue';

const STORAGE_KEY = 'courier-sh-badge-collapsed';
const collapsed = ref(false);

onMounted(() => {
  try {
    collapsed.value = localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    // Ignore storage errors (private mode, disabled storage, etc.).
  }
});

function setCollapsed(next: boolean) {
  collapsed.value = next;
  try {
    localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
  } catch {
    // Ignore storage errors.
  }
}
</script>

<template>
  <aside class="sh-wrap" :class="{ 'is-collapsed': collapsed }" aria-label="Event badge">
    <button
      v-if="collapsed"
      type="button"
      class="sh-chip"
      aria-label="Show SyntaxHacks 2026 badge"
      title="Made for SyntaxHacks 2026"
      @click="setCollapsed(false)"
    >
      <span class="mark" aria-hidden="true">{<b>S</b>}</span>
    </button>

    <div v-else class="sh-card">
      <span class="mark" aria-hidden="true">{<b>S</b>}</span>
      <span class="text">
        <small>Made for</small>
        <strong>SyntaxHacks 2026</strong>
      </span>
      <button
        type="button"
        class="sh-close"
        aria-label="Collapse badge"
        title="Collapse"
        @click="setCollapsed(true)"
      >
        <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6 3.5L10.5 8 6 12.5" />
        </svg>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.sh-wrap {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 40;
}

.sh-card,
.sh-chip {
  display: inline-flex;
  align-items: center;
  background: var(--c-raised);
  color: var(--c-ink);
  border: 1px solid var(--c-line);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.12);
  backdrop-filter: saturate(180%) blur(16px);
  -webkit-backdrop-filter: saturate(180%) blur(16px);
  transition: transform 0.2s var(--ease), box-shadow 0.2s, border-color 0.2s;
}

.dark .sh-card,
.dark .sh-chip {
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
}

.sh-card {
  gap: 10px;
  padding: 7px 8px 7px 9px;
  border-radius: 12px;
}

.sh-chip {
  padding: 6px;
  border-radius: 10px;
  cursor: pointer;
}

.sh-chip:hover {
  transform: translateY(-1px);
  border-color: var(--vp-c-border);
}

.mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px 7px;
  border-radius: 7px;
  background: #142a0e;
  color: #b8f227;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.02em;
}

.mark b {
  color: #fff;
}

.text {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}

.text small {
  color: var(--c-ink-2);
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.01em;
}

.text strong {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.sh-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-left: 2px;
  border-radius: 7px;
  color: var(--c-ink-2);
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}

.sh-close:hover {
  background: var(--c-fill);
  color: var(--c-ink);
}

@media (max-width: 640px) {
  .sh-wrap {
    right: 12px;
    bottom: 12px;
  }
}
</style>
