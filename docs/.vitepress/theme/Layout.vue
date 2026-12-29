<script setup lang="ts">
import DefaultTheme from 'vitepress/theme';
import { useData, useRoute } from 'vitepress';
import { nextTick, provide, onMounted, onUnmounted, watch } from 'vue';
import TechStrip from './components/TechStrip.vue';
import SyntaxHacksTag from './components/SyntaxHacksTag.vue';
import HeroBackdrop from './components/HeroBackdrop.vue';

const { Layout } = DefaultTheme;
const { isDark } = useData();
const route = useRoute();

const enableTransitions = () =>
  'startViewTransition' in document &&
  window.matchMedia('(prefers-reduced-motion: no-preference)').matches;

provide('toggle-appearance', async () => {
  if (!enableTransitions()) {
    isDark.value = !isDark.value;
    return;
  }

  document.documentElement.classList.add('is-theme-waving');

  const transition = document.startViewTransition(async () => {
    isDark.value = !isDark.value;
    await nextTick();
  });

  try {
    await transition.ready;

    // Diagonal wave sweeping smoothly across the entire screen
    const clipPath = isDark.value
      ? [
          'polygon(0% 0%, 0% 0%, -35% 100%, -35% 100%)',
          'polygon(0% 0%, 140% 0%, 140% 100%, 0% 100%)',
        ]
      : [
          'polygon(135% 0%, 135% 0%, 100% 100%, 100% 100%)',
          'polygon(-40% 0%, 100% 0%, 100% 100%, -40% 100%)',
        ];

    const anim = document.documentElement.animate(
      { clipPath },
      {
        duration: 650,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
        pseudoElement: '::view-transition-new(root)',
      }
    );

    await anim.finished;
  } finally {
    document.documentElement.classList.remove('is-theme-waving');
  }
});

let activeTiltEl: HTMLElement | null = null;
const TILT_SELECTOR = '.VPFeature, .VPButton, .asset-btn';

function resetTilt(el: HTMLElement) {
  el.classList.remove('is-tilting');
  el.style.transform = '';
}

function onPointerMove(e: PointerEvent) {
  if (e.pointerType === 'touch') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(TILT_SELECTOR) ?? null;

  if (activeTiltEl && activeTiltEl !== target) {
    resetTilt(activeTiltEl);
    activeTiltEl = null;
  }

  if (!target) return;

  activeTiltEl = target;
  target.classList.add('is-tilting');

  const rect = target.getBoundingClientRect();
  const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));

  const isButton = target.classList.contains('VPButton');
  const maxTilt = isButton ? 14 : 9;
  const scale = isButton ? 1.04 : 1.02;

  const rotateY = (x - 0.5) * maxTilt * 2;
  const rotateX = (0.5 - y) * maxTilt * 2;

  target.style.transform = `perspective(750px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) scale3d(${scale}, ${scale}, ${scale})`;
  target.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
  target.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
}

function onPointerLeaveWindow() {
  if (activeTiltEl) {
    resetTilt(activeTiltEl);
    activeTiltEl = null;
  }
}

function setupScrollReveals() {
  if (typeof window === 'undefined') return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const targets = document.querySelectorAll('.vp-doc h2, .vp-doc .custom-block');

  if (reduced || !('IntersectionObserver' in window)) {
    targets.forEach((el) => el.classList.add('is-visible'));
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.08, rootMargin: '0px 0px -24px 0px' }
  );

  targets.forEach((el) => {
    el.classList.add('courier-reveal');
    observer.observe(el);
  });
}

onMounted(() => {
  setupScrollReveals();
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerleave', onPointerLeaveWindow);
});

onUnmounted(() => {
  document.removeEventListener('pointermove', onPointerMove);
  document.removeEventListener('pointerleave', onPointerLeaveWindow);
});

watch(
  () => route.path,
  async () => {
    await nextTick();
    setupScrollReveals();
  }
);
</script>

<template>
  <Layout>
    <template #home-hero-before>
      <HeroBackdrop />
    </template>
    <template #home-hero-after>
      <TechStrip />
    </template>
    <template #layout-bottom>
      <SyntaxHacksTag />
    </template>
    <template #doc-before>
      <div :key="route.path" class="courier-page-transition"></div>
    </template>
  </Layout>
</template>
