<script setup lang="ts">
const stages = [
  { state: 'pending', exits: ['declined', 'expired', 'cancelled', 'failed'] },
  { state: 'accepted', exits: ['cancelled', 'failed'] },
  { state: 'transferring', exits: ['cancelled', 'failed'] },
  { state: 'completed', exits: [] },
];
</script>

<template>
  <ol class="machine" aria-label="Transfer states in order, with the ways each can end early">
    <li v-for="s in stages" :key="s.state">
      <code class="state" :class="{ done: s.state === 'completed' }">{{ s.state }}</code>
      <p v-if="s.exits.length">or ends as</p>
      <code v-for="e in s.exits" :key="e" class="exit">{{ e }}</code>
    </li>
  </ol>
</template>

<style scoped>
.machine {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  margin: 24px 0 !important;
  padding: 26px 22px !important;
  border-radius: var(--r-card);
  background: var(--c-tile);
  list-style: none !important;
}
li {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  margin: 0 !important;
}
li:not(:last-child)::before {
  content: '';
  position: absolute;
  top: 16px;
  left: 0;
  width: 100%;
  border-top: 1.5px solid var(--c-line);
}
code {
  font-size: 13px;
}
.state {
  position: relative;
  padding: 6px 12px !important;
  border-radius: 999px !important;
  background: var(--c-action) !important;
  color: #fff !important;
}
.state.done {
  background: #0a7d45 !important;
}
p {
  margin: 10px 0 0 !important;
  color: var(--c-ink-2);
  font-size: 13px;
}
.exit {
  background: none !important;
  padding: 0 !important;
  color: var(--c-ink) !important;
}
@media (max-width: 640px) {
  .machine {
    grid-template-columns: 1fr;
    gap: 22px;
  }
  li:not(:last-child)::before {
    display: none;
  }
}
</style>
