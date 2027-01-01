<script setup lang="ts">
import { withBase } from 'vitepress';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import Icon from './Icon.vue';
import TechStrip from './TechStrip.vue';

const bgVideo = ref<HTMLVideoElement>();
const activeFeature = ref(0);
const wheelPaused = ref(false);
let cycleTimer: ReturnType<typeof setInterval> | undefined;

onMounted(() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced && bgVideo.value) {
    bgVideo.value.pause();
  }
  if (!reduced) {
    cycleTimer = setInterval(() => {
      if (!wheelPaused.value) {
        activeFeature.value = (activeFeature.value + 1) % features.length;
      }
    }, 3800);
  }
});

onBeforeUnmount(() => {
  if (cycleTimer) clearInterval(cycleTimer);
});

function onTiltMove(e: MouseEvent) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const el = e.currentTarget as HTMLElement;
  const r = el.getBoundingClientRect();
  const px = (e.clientX - r.left) / r.width;
  const py = (e.clientY - r.top) / r.height;
  el.style.setProperty('--rx', `${((0.5 - py) * 10).toFixed(2)}deg`);
  el.style.setProperty('--ry', `${((px - 0.5) * 12).toFixed(2)}deg`);
  el.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
  el.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
}

function onTiltLeave(e: MouseEvent) {
  const el = e.currentTarget as HTMLElement;
  el.style.setProperty('--rx', '0deg');
  el.style.setProperty('--ry', '0deg');
  el.style.setProperty('--mx', '50%');
  el.style.setProperty('--my', '50%');
}

const features = [
  {
    icon: 'laptop',
    title: 'Floating pill',
    text: 'Drop a file on the always-on-top pill from anywhere on your screen.',
    link: '/guide/floating-pill',
  },
  {
    icon: 'down',
    title: 'Direct first',
    text: 'Connects both devices straight across when you are both online.',
    link: '/guide/sending-and-receiving',
  },
  {
    icon: 'relay',
    title: 'Relay fallback',
    text: 'Switches through a TURN relay if a firewall blocks the direct path.',
    link: '/guide/hybrid-delivery',
  },
  {
    icon: 'lock',
    title: '7-day encrypted wait',
    text: 'Stores an encrypted copy when someone is away, then deletes it.',
    link: '/guide/privacy-and-security',
  },
  {
    icon: 'shield',
    title: 'File checks',
    text: 'Warns about or blocks disguised executables before anyone accepts.',
    link: '/guide/file-safety',
  },
  {
    icon: 'check',
    title: 'Exact usernames',
    text: 'No public directory to browse. Blocking someone hides you completely.',
    link: '/guide/accounts-and-connections',
  },
];

const cards = [
  {
    title: 'Guide',
    text: 'Install Courier, add people, and learn how the floating pill works.',
    link: '/guide/',
    action: 'Open guide',
  },
  {
    title: 'Developers',
    text: 'Read how the app, server, and transfer engine fit together.',
    link: '/dev/architecture',
    action: 'View developer docs',
  },
  {
    title: 'Download',
    text: 'Grab the latest build for Windows, macOS, Linux, or Android.',
    link: '/releases',
    action: 'See releases',
  },
];

const platforms = [
  { name: 'Windows', kind: '.exe or .msi', icon: 'windows' },
  { name: 'macOS', kind: '.dmg, universal', icon: 'apple' },
  { name: 'Linux', kind: '.deb or .AppImage', icon: 'linux' },
  { name: 'Android', kind: '.apk', icon: 'android' },
] as const;
</script>

<template>
  <div class="home">
    <header class="hero">
      <video
        ref="bgVideo"
        class="hero-video"
        :src="withBase('/assets/bg-vid.mp4')"
        autoplay
        loop
        muted
        playsinline
        preload="auto"
        aria-hidden="true"
      />
      <div class="hero-orbs" aria-hidden="true">
        <span class="orb orb-a" />
        <span class="orb orb-b" />
      </div>
      <div class="hero-dots" aria-hidden="true" />
      <div class="hero-scrim" aria-hidden="true" />

      <div class="wrap hero-inner">
        <h1 class="wordmark">
          <img class="only-light" :src="withBase('/assets/courier-day.png')" alt="Courier by Varited" />
          <img class="only-dark" :src="withBase('/assets/courier-night.png')" alt="Courier by Varited" />
        </h1>
        <p class="lead">Send files to people you know.</p>
        <p class="sub">
          Drop a file on the pill and pick someone. If you are both online, it goes straight across. If they are away, it gets encrypted and waits for up to seven days.
        </p>
        <div class="actions">
          <a class="c-btn" :href="withBase('/releases')">Download</a>
          <a class="c-btn ghost" :href="withBase('/guide/')">Read the guide</a>
        </div>
        <a
          class="contribs"
          href="https://github.com/Varited/Courier/graphs/contributors"
          target="_blank"
          rel="noopener"
          aria-label="Courier contributors on GitHub"
        >
          <img
            src="https://contrib.rocks/image?repo=Varited/Courier"
            alt="Courier contributors"
            loading="lazy"
          />
          <span>Built by contributors on GitHub</span>
        </a>
      </div>
    </header>

    <div class="sheet">
      <section id="features" class="wrap section features">
        <h2>What it does</h2>

        <div
          class="wheel-layout"
          :class="{ 'is-paused': wheelPaused }"
          @mouseenter="wheelPaused = true"
          @mouseleave="wheelPaused = false"
          @focusin="wheelPaused = true"
          @focusout="wheelPaused = false"
        >
          <div class="wheel-stage">
            <div class="wheel-ring" aria-hidden="true" />
            <div class="wheel-orbit">
              <div
                v-for="(item, i) in features"
                :key="item.link"
                class="wheel-arm"
                :style="{ '--angle': `${i * 60}deg` }"
              >
                <a
                  class="wheel-node"
                  :class="{ active: activeFeature === i }"
                  :href="withBase(item.link)"
                  @mouseenter="activeFeature = i"
                  @focus="activeFeature = i"
                  @click="activeFeature = i"
                >
                  <span class="wheel-node-inner">
                    <Icon :name="item.icon" :size="20" />
                    <span class="wheel-label">{{ item.title }}</span>
                  </span>
                </a>
              </div>
            </div>
          </div>

          <div class="wheel-detail" aria-live="polite">
            <span class="wheel-center-icon"><Icon :name="features[activeFeature].icon" :size="24" /></span>
            <h3>{{ features[activeFeature].title }}</h3>
            <p>{{ features[activeFeature].text }}</p>
            <a class="c-more" :href="withBase(features[activeFeature].link)">Read more</a>
            <div class="wheel-dots" aria-label="Select feature">
              <button
                v-for="(item, i) in features"
                :key="item.link"
                type="button"
                :class="{ active: activeFeature === i }"
                :aria-label="item.title"
                @click="activeFeature = i"
              />
            </div>
          </div>
        </div>

        <div class="wheel-mobile">
          <div class="wheel-tabs">
            <button
              v-for="(item, i) in features"
              :key="item.link"
              type="button"
              :class="{ active: activeFeature === i }"
              @click="activeFeature = i"
            >
              <Icon :name="item.icon" :size="16" />
              <span>{{ item.title }}</span>
            </button>
          </div>
          <div class="wheel-mobile-detail">
            <h3>{{ features[activeFeature].title }}</h3>
            <p>{{ features[activeFeature].text }}</p>
            <a class="c-more" :href="withBase(features[activeFeature].link)">Read more</a>
          </div>
        </div>
      </section>

      <section class="wrap section get">
        <h2>Get Courier</h2>
        <ul>
          <li v-for="p in platforms" :key="p.name">
            <a class="tilt" :href="withBase('/releases')" @mousemove="onTiltMove" @mouseleave="onTiltLeave">
              <span class="os-icon" aria-hidden="true">
                <svg v-if="p.icon === 'windows'" viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
                  <path d="M3 4.5l7.5-1.1v7.3H3V4.5zm8.7-1.2L21 2v8.7h-9.3V3.3zM3 12.3h7.5v7.3L3 18.5v-6.2zm8.7 0H21V21l-9.3-1.3v-7.4z" />
                </svg>
                <svg v-else-if="p.icon === 'apple'" viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
                  <path d="M16.365 12.695c-.022-2.222 1.816-3.293 1.9-3.346-1.036-1.515-2.646-1.722-3.217-1.745-1.367-.139-2.671.805-3.364.805-.693 0-1.763-.785-2.898-.764-1.49.022-2.866.867-3.633 2.2-1.55 2.688-.396 6.666 1.114 8.847.739 1.066 1.618 2.263 2.773 2.221 1.114-.044 1.534-.72 2.88-.72 1.345 0 1.723.72 2.898.698 1.198-.022 1.958-1.087 2.692-2.156.85-1.24 1.2-2.441 1.221-2.503-.027-.012-2.344-.899-2.366-3.537zM14.15 6.135c.613-.742 1.026-1.773.913-2.801-.883.035-1.952.588-2.585 1.33-.567.656-1.064 1.706-.93 2.714.985.076 1.989-.5 2.602-1.243z" />
                </svg>
                <svg v-else-if="p.icon === 'linux'" viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
                  <path d="M12 2.5c-2.6 0-4.2 1.8-4.2 4.3 0 1.2.2 2.2.1 3.1-.1.8-.9 1.7-1.6 2.8-.9 1.4-1.4 3.1-.8 4.4.4.9 1.3 1.4 1.3 1.8 0 .3-.8.6-1.3 1-.6.4-.8 1-.3 1.4.6.5 1.9.3 2.9-.1.7-.3 1.4-.4 1.9-.2.6.2 1.3.4 2 .4s1.4-.2 2-.4c.5-.2 1.2-.1 1.9.2 1 .4 2.3.6 2.9.1.5-.4.3-1-.3-1.4-.5-.4-1.3-.7-1.3-1 0-.4.9-.9 1.3-1.8.6-1.3.1-3-.8-4.4-.7-1.1-1.5-2-1.6-2.8-.1-.9.1-1.9.1-3.1 0-2.5-1.6-4.3-4.2-4.3zm-1.6 4.4a.85.85 0 1 1 0 1.7.85.85 0 0 1 0-1.7zm3.2 0a.85.85 0 1 1 0 1.7.85.85 0 0 1 0-1.7zM12 9.4c.9 0 2 .5 2 1s-1.1 1-2 1-2-.5-2-1 1.1-1 2-1zm0 3.2c1.9 0 3.4 1.8 3.4 3.9 0 1.8-1.2 3-3.4 3s-3.4-1.2-3.4-3c0-2.1 1.5-3.9 3.4-3.9z" />
                </svg>
                <svg v-else viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
                  <path d="M17.6 9.48l1.84-3.18a.45.45 0 0 0-.78-.45l-1.86 3.22a11.03 11.03 0 0 0-9.6 0L5.34 5.85a.45.45 0 1 0-.78.45L6.4 9.48A9.23 9.23 0 0 0 2 17h20a9.23 9.23 0 0 0-4.4-7.52zM8.5 14a1 1 0 1 1 0-2 1 1 0 0 1 0 2zm7 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2z" />
                </svg>
              </span>
              <b>{{ p.name }}</b>
              <span>{{ p.kind }}</span>
            </a>
          </li>
        </ul>
        <p class="own">
          Want to host the server yourself?
          <a :href="withBase('/dev/self-hosting')">Read the self-hosting guide</a>.
        </p>
        <TechStrip />
      </section>

      <section class="wrap section docs-links" aria-label="Documentation sections">
        <div class="cards">
          <a
            v-for="card in cards"
            :key="card.link"
            class="card tilt"
            :href="withBase(card.link)"
            @mousemove="onTiltMove"
            @mouseleave="onTiltLeave"
          >
            <h2>{{ card.title }}</h2>
            <p>{{ card.text }}</p>
            <span class="c-more">{{ card.action }}</span>
          </a>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.home {
  color: var(--c-ink);
}

.wrap {
  max-width: 1080px;
  margin: 0 auto;
  padding: 0 24px;
}

/* Sticky full-viewport hero; pins right under the navbar with zero drift */
.hero {
  position: sticky;
  top: var(--vp-nav-height);
  z-index: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  height: calc(100svh - var(--vp-nav-height));
  overflow: hidden;
  background: var(--c-page);
}

.hero-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
  opacity: 0.22;
  filter: saturate(0.75);
}

.dark .hero-video {
  opacity: 0.3;
  filter: saturate(0.85) brightness(0.9);
}

/* Slow drifting ambient light behind the hero */
.hero-orbs {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}

.orb {
  position: absolute;
  border-radius: 50%;
  filter: blur(80px);
  opacity: 0.28;
  will-change: transform;
}

.dark .orb {
  opacity: 0.22;
}

.orb-a {
  width: 44vw;
  height: 44vw;
  max-width: 560px;
  max-height: 560px;
  left: -8%;
  top: -12%;
  background: radial-gradient(circle, rgba(0, 113, 227, 0.55), transparent 68%);
  animation: driftA 20s ease-in-out infinite alternate;
}

.orb-b {
  width: 38vw;
  height: 38vw;
  max-width: 480px;
  max-height: 480px;
  right: -6%;
  bottom: -14%;
  background: radial-gradient(circle, rgba(224, 69, 59, 0.35), transparent 68%);
  animation: driftB 24s ease-in-out infinite alternate;
}

@keyframes driftA {
  0% {
    transform: translate3d(0, 0, 0) scale(1);
  }
  100% {
    transform: translate3d(16%, 12%, 0) scale(1.12);
  }
}

@keyframes driftB {
  0% {
    transform: translate3d(0, 0, 0) scale(1);
  }
  100% {
    transform: translate3d(-14%, -14%, 0) scale(1.1);
  }
}

/* Dotted grid above the video, masked with a soft radial fade toward the center */
.hero-dots {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image: radial-gradient(rgba(29, 29, 31, 0.24) 1px, transparent 1px);
  background-size: 24px 24px;
  mask-image: radial-gradient(ellipse 62% 58% at 50% 50%, rgba(0, 0, 0, 0.08) 0%, rgba(0, 0, 0, 0.55) 58%, rgba(0, 0, 0, 0.9) 100%);
  -webkit-mask-image: radial-gradient(ellipse 62% 58% at 50% 50%, rgba(0, 0, 0, 0.08) 0%, rgba(0, 0, 0, 0.55) 58%, rgba(0, 0, 0, 0.9) 100%);
}

.dark .hero-dots {
  background-image: radial-gradient(rgba(255, 255, 255, 0.26) 1px, transparent 1px);
}

.hero-scrim {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(ellipse 60% 55% at 50% 48%, color-mix(in srgb, var(--c-page) 52%, transparent), transparent 78%),
    linear-gradient(to bottom, color-mix(in srgb, var(--c-page) 24%, transparent), transparent 18%, transparent 78%, color-mix(in srgb, var(--c-page) 60%, transparent));
}

.hero-inner {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding-top: 40px;
  padding-bottom: 64px;
  animation: heroRise 0.8s var(--ease) both;
}

@keyframes heroRise {
  from {
    opacity: 0;
    transform: translateY(14px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.wordmark {
  margin: 0;
  line-height: 0;
}

.wordmark img {
  width: min(440px, 82vw);
  height: auto;
  animation: floatMark 6s ease-in-out infinite;
}

@keyframes floatMark {
  0%, 100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-5px);
  }
}

.only-dark {
  display: none;
}

.dark .only-light {
  display: none;
}

.dark .only-dark {
  display: block;
}

.lead {
  margin-top: 20px;
  font-size: clamp(26px, 3.2vw, 34px);
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.25;
}

.sub {
  max-width: 640px;
  margin: 14px auto 0;
  color: var(--c-ink-2);
  font-size: clamp(17px, 1.8vw, 20px);
  line-height: 1.55;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
  margin-top: 30px;
}

.c-btn {
  min-height: 46px;
  padding: 0 26px;
  font-size: 17px;
  font-weight: 500;
}

.ghost {
  background: color-mix(in srgb, var(--c-raised) 88%, transparent);
  color: var(--c-ink);
  border: 1px solid var(--c-line);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.ghost:hover {
  border-color: var(--vp-c-border);
  background: var(--c-tile);
}

.contribs {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  margin-top: 28px;
  color: var(--c-ink-2);
  font-size: 14px;
  transition: color 0.15s;
}

.contribs img {
  height: 36px;
  width: auto;
  border-radius: 99px;
}

.contribs:hover {
  color: var(--c-ink);
}

/* 3D pointer-tracking tilt effect */
.tilt {
  --rx: 0deg;
  --ry: 0deg;
  --mx: 50%;
  --my: 50%;
  position: relative;
  overflow: hidden;
  transform: perspective(800px) rotateX(var(--rx)) rotateY(var(--ry));
  transform-style: preserve-3d;
  will-change: transform;
}

.tilt::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0;
  background: radial-gradient(240px circle at var(--mx) var(--my), rgba(0, 113, 227, 0.12), transparent 65%);
  transition: opacity 0.25s;
}

.dark .tilt::after {
  background: radial-gradient(240px circle at var(--mx) var(--my), rgba(255, 255, 255, 0.12), transparent 65%);
}

.tilt:hover::after {
  opacity: 1;
}

/* Sliding sheet that rises over the sticky hero */
.sheet {
  position: relative;
  z-index: 1;
  background: var(--c-page);
  border-top: 1px solid var(--c-line);
  box-shadow: 0 -24px 64px rgba(0, 0, 0, 0.08);
}

.dark .sheet {
  box-shadow: 0 -24px 64px rgba(0, 0, 0, 0.55);
}

/* Rotating feature wheel */
.section {
  padding-top: 48px;
}

.features {
  padding-top: 72px;
  padding-bottom: 64px;
  scroll-margin-top: var(--vp-nav-height);
}

.features h2 {
  font-size: clamp(34px, 4vw, 42px);
  font-weight: 600;
  letter-spacing: -0.02em;
  margin-bottom: 28px;
  text-align: center;
}

.wheel-layout {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 32px 64px;
  max-width: 920px;
  margin: 0 auto;
}

.wheel-stage {
  --wheel-size: 460px;
  --radius: 175px;
  position: relative;
  width: var(--wheel-size);
  height: var(--wheel-size);
  display: grid;
  place-items: center;
}

.wheel-ring {
  position: absolute;
  width: calc(var(--radius) * 2);
  height: calc(var(--radius) * 2);
  border-radius: 50%;
  border: 1px dashed var(--c-line);
  background: radial-gradient(circle, color-mix(in srgb, var(--c-action) 8%, transparent) 0%, transparent 66%);
  pointer-events: none;
}

.wheel-orbit {
  position: absolute;
  inset: 0;
  animation: wheelSpin 40s linear infinite;
}

.wheel-layout.is-paused .wheel-orbit,
.wheel-layout.is-paused .wheel-node-inner {
  animation-play-state: paused;
}

.wheel-detail {
  text-align: left;
  max-width: 380px;
}

.wheel-detail .wheel-center-icon {
  margin-bottom: 14px;
}

.wheel-detail h3 {
  font-size: clamp(26px, 2.8vw, 32px);
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.2;
}

.wheel-detail p {
  margin-top: 12px;
  color: var(--c-ink-2);
  font-size: 18px;
  line-height: 1.55;
}

.wheel-detail .c-more {
  margin-top: 14px;
  min-height: 38px;
  font-size: 17px;
}

.wheel-dots {
  display: flex;
  justify-content: flex-start;
  gap: 7px;
  margin-top: 18px;
}

.wheel-dots button {
  width: 7px;
  height: 7px;
  padding: 0;
  border-radius: 99px;
  background: var(--c-line);
  transition: width 0.25s var(--ease), background-color 0.2s;
}

.wheel-dots button.active {
  width: 20px;
  background: var(--c-action);
}

.wheel-arm {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 0;
  height: 0;
  transform: rotate(var(--angle)) translateY(calc(var(--radius) * -1)) rotate(calc(var(--angle) * -1));
}

.wheel-node {
  position: absolute;
  transform: translate(-50%, -50%);
  display: block;
}

.wheel-node-inner {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  color: var(--c-ink);
  font-size: 15px;
  font-weight: 500;
  white-space: nowrap;
  transition: color 0.2s, transform 0.2s;
  animation: wheelCounter 40s linear infinite;
}

.wheel-node-inner svg {
  width: 52px;
  height: 52px;
  padding: 14px;
  border-radius: 50%;
  background: var(--c-page);
  border: 1px solid var(--c-line);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.09);
  transition: border-color 0.2s, background-color 0.2s, color 0.2s, box-shadow 0.2s, transform 0.2s;
  flex-shrink: 0;
}

.dark .wheel-node-inner svg {
  background: var(--c-raised);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
}

.wheel-node:hover .wheel-node-inner,
.wheel-node.active .wheel-node-inner {
  color: var(--c-blue);
}

.wheel-node:hover .wheel-node-inner svg,
.wheel-node.active .wheel-node-inner svg {
  border-color: var(--c-action);
  color: var(--c-blue);
  background: color-mix(in srgb, var(--c-action) 10%, var(--c-page));
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--c-action) 12%, transparent);
}

@keyframes wheelSpin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@keyframes wheelCounter {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(-360deg);
  }
}

.wheel-center {
  position: relative;
  z-index: 2;
  width: 240px;
  text-align: center;
  padding: 16px;
}

.wheel-center-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  margin-bottom: 12px;
  border-radius: 50%;
  background: var(--c-tile);
  border: 1px solid var(--c-line);
  color: var(--c-blue);
}

.wheel-center h3 {
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.25;
}

.wheel-center p {
  margin-top: 8px;
  color: var(--c-ink-2);
  font-size: 15px;
  line-height: 1.5;
}

.wheel-center .c-more {
  margin-top: 10px;
  min-height: 32px;
  font-size: 15px;
}

.wheel-mobile {
  display: none;
}

.wheel-tabs {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-bottom: 16px;
}

.wheel-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border-radius: 99px;
  border: 1px solid var(--c-line);
  background: var(--c-tile);
  color: var(--c-ink-2);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.wheel-tabs button.active {
  border-color: var(--c-action);
  color: var(--c-blue);
  background: var(--c-raised);
}

.wheel-mobile-detail {
  text-align: center;
  padding: 20px;
  border-radius: 16px;
  background: var(--c-tile);
  border: 1px solid var(--c-line);
}

.wheel-mobile-detail h3 {
  font-size: 19px;
  font-weight: 600;
}

.wheel-mobile-detail p {
  margin-top: 6px;
  color: var(--c-ink-2);
  font-size: 15px;
  line-height: 1.5;
}

.wheel-mobile-detail .c-more {
  margin-top: 10px;
  min-height: 32px;
  font-size: 15px;
}

/* Quick-start cards */
.cards {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
}

.card {
  display: flex;
  flex-direction: column;
  padding: 24px;
  border-radius: 16px;
  background: var(--c-tile);
  border: 1px solid var(--c-line);
  transition: transform 0.2s var(--ease), background-color 0.2s, border-color 0.2s, box-shadow 0.2s;
}

.card:hover {
  transform: perspective(800px) rotateX(var(--rx)) rotateY(var(--ry)) translateY(-3px);
  background: var(--c-raised);
  border-color: color-mix(in srgb, var(--c-action) 40%, var(--c-line));
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.08);
}

.dark .card:hover {
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.4);
}

.card h2 {
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.016em;
  line-height: 1.25;
}

.card p {
  margin-top: 10px;
  color: var(--c-ink-2);
  font-size: 17px;
  line-height: 1.55;
}

.card .c-more {
  margin-top: auto;
  padding-top: 18px;
  min-height: 0;
  font-size: 17px;
}

/* Download + Runs on */
.get {
  padding-top: 64px;
  padding-bottom: 56px;
  border-top: 1px solid var(--c-line);
  text-align: center;
}

.docs-links {
  padding-top: 40px;
  padding-bottom: 72px;
  border-top: 1px solid var(--c-line);
}

.get h2 {
  font-size: clamp(34px, 4vw, 42px);
  font-weight: 600;
  letter-spacing: -0.02em;
}

.get > ul {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-top: 26px;
}

.get > ul a {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 24px 12px;
  border-radius: 14px;
  background: var(--c-tile);
  border: 1px solid var(--c-line);
  transition: transform 0.2s var(--ease), background-color 0.2s, border-color 0.2s;
}

.os-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 10px;
  color: var(--c-ink);
  opacity: 0.85;
  transition: opacity 0.2s, color 0.2s;
}

.get > ul a:hover .os-icon {
  opacity: 1;
  color: var(--c-blue);
}

.get > ul a:hover {
  transform: perspective(800px) rotateX(var(--rx)) rotateY(var(--ry)) translateY(-3px);
  background: var(--c-raised);
  border-color: var(--vp-c-border);
}

.get b,
.get > ul span {
  display: block;
}

.get b {
  font-size: 20px;
  font-weight: 600;
}

.get > ul span {
  margin-top: 3px;
  color: var(--c-ink-2);
  font-size: 15px;
}

.own {
  margin: 26px 0 56px;
  color: var(--c-ink-2);
  font-size: 17px;
}

.own a {
  color: var(--c-blue);
}

.own a:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

@media (max-width: 860px) {
  .wheel-layout {
    display: none;
  }
  .wheel-mobile {
    display: block;
  }
}

@media (max-width: 760px) {
  .cards {
    grid-template-columns: 1fr;
  }
  .get > ul {
    grid-template-columns: 1fr 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .orb-a,
  .orb-b,
  .wordmark img,
  .hero-inner,
  .wheel-orbit,
  .wheel-node-inner {
    animation: none;
  }
}
</style>
