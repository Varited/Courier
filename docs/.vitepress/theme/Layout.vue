<script setup lang="ts">
import DefaultTheme from 'vitepress/theme';
import { useData } from 'vitepress';
import { computed, nextTick, provide } from 'vue';
import SiteFooter from './components/SiteFooter.vue';
import SyntaxHacksTag from './components/SyntaxHacksTag.vue';

const { Layout } = DefaultTheme;
const { isDark, frontmatter } = useData();

// Doc pages have a fixed sidebar that a full-width footer would run under.
const showFooter = computed(() => frontmatter.value.sidebar === false || frontmatter.value.layout === 'page');

provide('toggle-appearance', async () => {
  const canDissolve =
    'startViewTransition' in document &&
    !document.hidden &&
    window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
  if (!canDissolve) {
    isDark.value = !isDark.value;
    return;
  }
  const root = document.documentElement;
  root.dataset.themeDir = isDark.value ? 'to-light' : 'to-dark';
  root.classList.add('is-switching-theme');
  try {
    await document.startViewTransition(async () => {
      isDark.value = !isDark.value;
      await nextTick();
    }).finished;
  } catch {
    // The browser skipped the swipe, for example in a hidden tab. The theme still changed.
  } finally {
    root.classList.remove('is-switching-theme');
    delete root.dataset.themeDir;
  }
});
</script>

<template>
  <Layout>
    <template #layout-bottom>
      <SiteFooter v-if="showFooter" />
      <SyntaxHacksTag />
    </template>
  </Layout>
</template>
