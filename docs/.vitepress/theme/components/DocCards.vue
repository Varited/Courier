<script setup lang="ts">
import { withBase } from 'vitepress';
defineProps<{ items: { title: string; text: string; link: string }[] }>();
</script>

<template>
  <ul class="cards">
    <li v-for="item in items" :key="item.link">
      <a class="plain" :href="withBase(item.link)">
        <strong>{{ item.title }}</strong>
        <span>{{ item.text }}</span>
      </a>
    </li>
  </ul>
</template>

<style scoped>
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
  margin: 20px 0 !important;
  padding: 0 !important;
  list-style: none !important;
}
li {
  margin: 0 !important;
}
a {
  display: block;
  height: 100%;
  padding: 20px 22px;
  border-radius: var(--r-card);
  background: var(--c-tile);
  transition: background-color 0.2s;
}
a:hover {
  background: color-mix(in srgb, var(--c-ink) 9%, var(--c-page));
}
strong {
  display: block;
  color: var(--c-ink);
  font-weight: 600;
}
span {
  display: block;
  margin-top: 4px;
  color: var(--c-ink-2);
  font-size: 15px;
  line-height: 1.45;
}
</style>
