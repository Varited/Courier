<template>
  <div class="hero-backdrop" aria-hidden="true">
    <div class="hero-glow"></div>
    <svg class="hero-arcs" viewBox="0 0 1200 420" preserveAspectRatio="xMidYMid slice" fill="none">
      <path d="M -40 340 Q 280 40 620 220 T 1260 90" class="arc-track" />
      <path d="M -40 340 Q 280 40 620 220 T 1260 90" class="arc-pulse p1" />

      <path d="M -60 110 Q 340 310 720 120 T 1280 280" class="arc-track" />
      <path d="M -60 110 Q 340 310 720 120 T 1280 280" class="arc-pulse p2" />

      <path d="M 120 440 Q 520 -20 980 260 T 1300 180" class="arc-track" />
      <path d="M 120 440 Q 520 -20 980 260 T 1300 180" class="arc-pulse p3" />
    </svg>
  </div>
</template>

<style scoped>
.hero-backdrop {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 520px;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  -webkit-mask-image: radial-gradient(ellipse 85% 80% at 50% 42%, #000 38%, transparent 100%);
  mask-image: radial-gradient(ellipse 85% 80% at 50% 42%, #000 38%, transparent 100%);
}

.hero-glow {
  position: absolute;
  inset: -15% 5% 0;
  background:
    radial-gradient(ellipse 52% 48% at 50% 38%, rgba(28, 85, 214, 0.16), transparent 72%),
    radial-gradient(ellipse 30% 28% at 68% 30%, rgba(224, 69, 59, 0.08), transparent 70%);
  filter: blur(28px);
}

.dark .hero-glow {
  background:
    radial-gradient(ellipse 56% 50% at 50% 38%, rgba(111, 162, 255, 0.24), transparent 72%),
    radial-gradient(ellipse 34% 28% at 68% 30%, rgba(255, 112, 100, 0.12), transparent 70%);
}

.hero-arcs {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.arc-track {
  stroke: var(--courier-sky-line);
  stroke-opacity: 0.16;
  stroke-width: 1.25;
  stroke-dasharray: 5 7;
}

.dark .arc-track {
  stroke-opacity: 0.22;
}

.arc-pulse {
  stroke: var(--courier-blue);
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-opacity: 0.55;
  stroke-dasharray: 90 1400;
  animation: arcGlide 11s linear infinite;
}

.p2 {
  stroke: var(--courier-edge-red);
  stroke-opacity: 0.35;
  animation-duration: 14s;
  animation-delay: -5s;
}

.p3 {
  animation-duration: 17s;
  animation-delay: -9s;
}

@keyframes arcGlide {
  from {
    stroke-dashoffset: 1490;
  }
  to {
    stroke-dashoffset: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .arc-pulse {
    animation: none;
    stroke-opacity: 0;
  }
}
</style>
