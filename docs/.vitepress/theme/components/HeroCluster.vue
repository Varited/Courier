<script setup lang="ts">
import { withBase } from 'vitepress';
</script>

<template>
  <div class="cluster" aria-hidden="true">
    <span class="b photo" />
    <span class="b zip"><i /><i /><i /><i /></span>
    <span class="b person">M</span>
    <span class="b wave"><i v-for="h in [30, 62, 100, 74, 44, 82, 36]" :key="h" :style="{ height: `${h}%` }" /></span>
    <span class="b doc"><i /><i /><i /></span>
    <span class="b lock"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="5" y="11" width="14" height="9" rx="2.5" fill="currentColor" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></span>
    <span class="b main"><img :src="withBase('/assets/plane.png')" alt="" /></span>
  </div>
</template>

<style scoped>
.cluster {
  --u: clamp(0.62px, 0.075vw, 1px);
  position: relative;
  width: calc(400 * var(--u));
  height: calc(320 * var(--u));
  margin: 0 auto;
}
.b {
  position: absolute;
  left: calc(50% + var(--x) * var(--u));
  top: calc(50% + var(--y) * var(--u));
  display: grid;
  place-items: center;
  width: calc(var(--d) * var(--u));
  aspect-ratio: 1;
  margin: calc(var(--d) * var(--u) / -2) 0 0 calc(var(--d) * var(--u) / -2);
  border-radius: 50%;
  overflow: hidden;
  box-shadow: 0 calc(14 * var(--u)) calc(34 * var(--u)) rgba(15, 30, 70, 0.2), inset 0 1px 1px rgba(255, 255, 255, 0.5);
}
.main {
  --d: 178; --x: 0; --y: 0;
  background: linear-gradient(160deg, #cfe5ff, #7db4fb);
}
.main img {
  width: 66%;
  image-rendering: pixelated;
}
.photo {
  --d: 108; --x: -118; --y: -62;
  background: radial-gradient(circle at 68% 30%, #fff6d0 0 13%, transparent 14%), radial-gradient(90% 60% at 20% 105%, #14634f 0 60%, transparent 61%), radial-gradient(90% 55% at 85% 108%, #2b8b6b 0 60%, transparent 61%), linear-gradient(#ff9d6c, #ffd29b);
}
.zip {
  --d: 78; --x: 36; --y: -122;
  align-content: center;
  gap: calc(4 * var(--u));
  background: linear-gradient(#ffd45c, #f7a823);
}
.zip i {
  width: calc(15 * var(--u));
  height: calc(6 * var(--u));
  border-radius: 9px;
  background: #7a4a05;
}
.zip i:nth-child(odd) { transform: translateX(-35%); }
.zip i:nth-child(even) { transform: translateX(35%); }
.person {
  --d: 92; --x: 126; --y: -30;
  background: linear-gradient(#ff7a70, #d9342b);
  color: #fff;
  font-size: calc(44 * var(--u));
  font-weight: 600;
}
.wave {
  --d: 102; --x: 98; --y: 78;
  grid-auto-flow: column;
  align-items: center;
  align-content: center;
  justify-content: center;
  grid-template-rows: 42%;
  gap: calc(4 * var(--u));
  background: linear-gradient(#3a3d63, #15172f);
}
.wave i {
  width: calc(5 * var(--u));
  border-radius: 9px;
  background: #7ee2ff;
}
.doc {
  --d: 86; --x: -34; --y: 116;
  align-content: center;
  gap: calc(8 * var(--u));
  background: linear-gradient(#fff, #e6ebf3);
}
.doc i {
  width: 46%;
  height: calc(5 * var(--u));
  border-radius: 9px;
  background: #9aa7bb;
}
.doc i:first-child { background: #0071e3; }
.lock {
  --d: 62; --x: -132; --y: 50;
  background: linear-gradient(#4bdc92, #12a35c);
  color: #fff;
}
.lock svg { width: 54%; }

@media (prefers-reduced-motion: no-preference) {
  .b {
    animation: burst 1.3s var(--ease) both, drift 7s ease-in-out 1.3s infinite alternate;
  }
  .main { animation: burst-main 1s var(--ease) both; }
  .zip { animation-delay: 0.06s, 1.3s; animation-duration: 1.3s, 6s; }
  .person { animation-delay: 0.1s, 1.4s; animation-duration: 1.3s, 8s; }
  .wave { animation-delay: 0.14s, 1.5s; animation-duration: 1.3s, 6.5s; }
  .doc { animation-delay: 0.18s, 1.5s; animation-duration: 1.3s, 7.5s; }
  .lock { animation-delay: 0.22s, 1.6s; animation-duration: 1.3s, 5.5s; }
}
@keyframes burst {
  from { transform: translate(calc(var(--x) * var(--u) * -1), calc(var(--y) * var(--u) * -1)) scale(0.2); opacity: 0; }
}
@keyframes burst-main {
  from { transform: scale(0.6); opacity: 0; }
}
@keyframes drift {
  to { transform: translate(calc(var(--x) * var(--u) * 0.07), calc(var(--y) * var(--u) * 0.1)); }
}
</style>
