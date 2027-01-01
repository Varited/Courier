<script setup lang="ts">
/* One transfer, played by scrolling. Without scroll timelines or with reduced
   motion it is a still of the finished transfer. */
import { withBase } from 'vitepress';
</script>

<template>
  <section class="flight" aria-labelledby="flight-title">
    <div class="pin">
      <h2 id="flight-title" class="visually-hidden">Drop it. Watch it go. Delivered.</h2>
      <div class="lines" aria-hidden="true">
        <p class="l1">Drop it.</p>
        <p class="l2">Watch it go.</p>
        <p class="l3">Delivered.</p>
      </div>
      <div class="pill" aria-hidden="true">
        <div class="top">
          <div><b>Lisbon photos.zip</b><span>To maya, direct</span></div>
          <strong class="count" />
        </div>
        <div class="track">
          <div class="bar"><div class="airmail" /></div>
          <img :src="withBase('/assets/plane.png')" alt="" />
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.flight {
  background: #000;
  color: #f5f5f7;
}
.pin {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: clamp(40px, 8vh, 88px);
  min-height: 100vh;
  padding: 80px 20px;
  overflow: hidden;
}
.lines {
  display: grid;
  text-align: center;
}
.lines p {
  grid-area: 1 / 1;
  font-size: clamp(52px, 10.5vw, 150px);
  font-weight: 600;
  letter-spacing: -0.03em;
  line-height: 1.05;
}
.l1,
.l2 {
  visibility: hidden;
}
.pill {
  --p: 100;
  width: min(820px, 100%);
  padding: clamp(22px, 4vw, 44px);
  border-radius: clamp(32px, 6vw, 64px);
  background: linear-gradient(#1d1d20, #111113);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.13), 0 0 140px rgba(74, 128, 255, 0.24);
}
.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
b,
.top span {
  display: block;
}
b {
  font-size: clamp(18px, 3.4vw, 32px);
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.25;
}
.top span {
  color: #a1a1a6;
  font-size: clamp(14px, 2.2vw, 20px);
}
.count {
  font-size: clamp(36px, 8vw, 80px);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.035em;
  line-height: 1;
}
.count::after {
  counter-reset: p var(--p);
  content: counter(p) '%';
}
.track {
  position: relative;
  height: clamp(16px, 3vw, 26px);
  margin-top: clamp(28px, 5vw, 48px);
  border-radius: 99px;
  background: rgba(255, 255, 255, 0.1);
}
.bar {
  width: calc(var(--p) * 1%);
  height: 100%;
  border-radius: 99px;
  overflow: hidden;
}
.airmail {
  --s: clamp(9px, 1.6vw, 14px);
  --edge-red: #ff6055;
  --edge-blue: #5b8dff;
  --edge-paper: #f4f7fc;
  height: 100%;
}
.track img {
  position: absolute;
  top: 50%;
  left: calc(var(--p) * 1%);
  width: clamp(56px, 11vw, 108px);
  transform: translate(-62%, -56%) rotate(20deg);
  filter: drop-shadow(0 10px 18px rgba(0, 0, 0, 0.6));
}

@media (prefers-reduced-motion: no-preference) {
  @supports (animation-timeline: view()) {
    .flight {
      height: 340vh;
      view-timeline-name: --flight;
    }
    .pin {
      position: sticky;
      top: 0;
      height: 100vh;
    }
    .lines p,
    .pill {
      animation: linear both;
      animation-timeline: --flight;
      animation-range: contain 0% contain 100%;
    }
    .l1,
    .l2 {
      visibility: visible;
    }
    .lines .l1 { animation-name: line-first; }
    .lines .l2 { animation-name: line-second; }
    .lines .l3 { animation-name: line-third; }
    .pill { animation-name: focus, fly; }
  }
}
@keyframes line-first {
  0%, 20% { opacity: 1; transform: none; filter: none; }
  28%, 100% { opacity: 0; transform: translateY(-0.4em); filter: blur(12px); }
}
@keyframes line-second {
  0%, 27% { opacity: 0; transform: translateY(0.4em); filter: blur(12px); }
  36%, 68% { opacity: 1; transform: none; filter: none; }
  75%, 100% { opacity: 0; transform: translateY(-0.4em); filter: blur(12px); }
}
@keyframes line-third {
  0%, 74% { opacity: 0; transform: scale(0.9); filter: blur(12px); }
  84%, 100% { opacity: 1; transform: none; filter: none; }
}
@keyframes focus {
  0% { transform: scale(0.42); filter: blur(16px); opacity: 0.35; }
  24%, 100% { transform: none; filter: none; opacity: 1; }
}
@keyframes fly {
  0%, 24% { --p: 0; }
  76%, 100% { --p: 100; }
}
</style>
