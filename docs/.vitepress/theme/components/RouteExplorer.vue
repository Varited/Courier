<script setup lang="ts">
import { withBase } from 'vitepress';
import { computed, ref } from 'vue';
import Icon from './Icon.vue';
import Segmented from './Segmented.vue';

const routes = {
  direct: {
    label: 'Direct',
    title: 'Straight from your device to theirs.',
    text: 'You are both online. The server introduces the two devices, then file data goes between them without passing through it.',
    middle: ['server', 'Server', 'Introduces you, never holds the file'],
    end: 'Online',
  },
  relay: {
    label: 'Relay',
    title: 'Around a network that says no.',
    text: 'A strict firewall blocks the direct path. If nothing connects within 12 seconds, Courier tries once more through a TURN relay that only passes along encrypted data.',
    middle: ['relay', 'TURN relay', 'Passes on data it cannot read'],
    end: 'Online',
  },
  offline: {
    label: 'Offline',
    title: 'Sealed, and waiting for them.',
    text: 'They are away. Your device encrypts the file for each of theirs and uploads the result. It waits up to seven days, then it is deleted.',
    middle: ['lock', 'Storage', 'Holds a sealed file for 7 days'],
    end: 'Away for now',
  },
} as const;
type Route = keyof typeof routes;

const picked = ref<string>('direct');
const route = computed(() => routes[picked.value as Route]);
const options = Object.entries(routes).map(([value, r]) => ({ value, label: r.label }));
</script>

<template>
  <div class="routes">
    <Segmented v-model="picked" label="Delivery route" :options="options" />
    <div class="map" :class="picked">
      <div class="track" aria-hidden="true">
        <img :key="picked" :src="withBase('/assets/plane.png')" alt="" width="44" height="32" />
      </div>
      <div class="node"><span class="chip"><Icon name="laptop" :size="34" /></span><b>You</b><small>Online</small></div>
      <div class="node mid"><span class="chip"><Icon :name="route.middle[0]" :size="34" /></span><b>{{ route.middle[1] }}</b><small>{{ route.middle[2] }}</small></div>
      <div class="node"><span class="chip"><Icon name="laptop" :size="34" /></span><b>Them</b><small>{{ route.end }}</small></div>
    </div>
    <div class="copy" aria-live="polite">
      <p class="title">{{ route.title }}</p>
      <p>{{ route.text }}</p>
    </div>
  </div>
</template>

<style scoped>
.routes {
  padding: clamp(24px, 4vw, 48px) clamp(16px, 4vw, 48px);
  border-radius: var(--r-tile);
  background: var(--c-tile);
  text-align: center;
}
.map {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  max-width: 760px;
  margin: 64px auto 32px;
}
.node {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0 6px;
}
.chip {
  position: relative;
  display: grid;
  place-items: center;
  width: 84px;
  height: 84px;
  margin-bottom: 12px;
  border-radius: 24px;
  background: var(--c-raised);
  color: var(--c-ink);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.07);
}
.direct .mid .chip {
  background: transparent;
  box-shadow: inset 0 0 0 1.5px var(--c-line);
  color: var(--c-ink-2);
}
b {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.4;
}
small {
  max-width: 170px;
  color: var(--c-ink-2);
  font-size: 13px;
  line-height: 1.4;
}
.track {
  position: absolute;
  z-index: 1;
  top: 42px;
  left: 16.667%;
  right: 16.667%;
  height: 0;
}
.track::before {
  content: '';
  position: absolute;
  inset: -1px 0 auto;
  z-index: -1;
  border-top: 2px dashed var(--c-line);
}
/* Direct goes over the server, not through it. */
.direct .track::before {
  top: -62px;
  height: 62px;
  border: 2px dashed var(--c-line);
  border-bottom: 0;
  border-radius: 50% 50% 0 0 / 100% 100% 0 0;
}
.track img {
  position: absolute;
  top: -16px;
  left: 0;
  margin-left: -22px;
  animation: 3.4s ease-in-out infinite both;
}
.direct img {
  animation-name: fly-direct;
}
.relay img {
  animation-name: fly-relay;
}
.offline img {
  animation-name: fly-offline;
  animation-duration: 5.5s;
}
@keyframes fly-direct {
  0% { left: 0; transform: none; opacity: 0; }
  8% { left: 2%; opacity: 1; transform: translateY(-14px); }
  25% { left: 20%; transform: translateY(-50px) rotate(4deg); }
  50% { left: 50%; transform: translateY(-62px) rotate(20deg); }
  75% { left: 80%; transform: translateY(-50px) rotate(38deg); }
  92% { left: 98%; opacity: 1; transform: translateY(-14px) rotate(48deg); }
  100% { left: 100%; transform: rotate(48deg); opacity: 0; }
}
@keyframes fly-relay {
  0% { left: 0; opacity: 0; }
  10% { opacity: 1; }
  45%, 55% { left: 50%; opacity: 1; transform: rotate(20deg) scale(0.75); }
  90% { opacity: 1; }
  100% { left: 100%; opacity: 0; }
}
@keyframes fly-offline {
  0% { left: 0; opacity: 0; }
  6% { opacity: 1; }
  28% { left: 50%; opacity: 1; transform: rotate(20deg); }
  33%, 66% { left: 50%; opacity: 0; transform: scale(0.4); }
  71% { left: 50%; opacity: 1; transform: rotate(20deg); }
  94% { opacity: 1; }
  100% { left: 100%; opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .track img {
    display: none;
  }
}
.copy {
  min-height: 108px;
}
.copy p {
  max-width: 560px;
  margin: 0 auto;
  color: var(--c-ink-2);
  font-size: 17px;
  line-height: 1.5;
}
.copy .title {
  margin-bottom: 6px;
  color: var(--c-ink);
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.25;
}
@media (max-width: 560px) {
  .chip {
    width: 64px;
    height: 64px;
    border-radius: 19px;
  }
  .track {
    top: 32px;
  }
  .copy {
    min-height: 210px;
  }
}
</style>
