<script setup lang="ts">
import { withBase } from 'vitepress';

const logos = [
  { name: 'Hack Club', href: 'https://hackclub.com', src: withBase('/logos/hackclub.svg') },
  { name: 'Resend', href: 'https://resend.com', src: withBase('/logos/resend.svg') },
  { name: 'Google STUN', href: 'https://webrtc.org', src: withBase('/logos/google.svg') },
  { name: 'metered.ca', href: 'https://www.metered.ca', src: withBase('/logos/metered.png') },
  { name: 'Neon', href: 'https://neon.tech', src: withBase('/logos/neon.svg') },
  { name: 'Backblaze', href: 'https://www.backblaze.com', src: withBase('/logos/backblaze.svg') },
  { name: 'Upstash', href: 'https://upstash.com', src: withBase('/logos/upstash.svg') },
  { name: 'Render', href: 'https://render.com', src: withBase('/logos/render.svg') },
  { name: 'GitHub Pages', href: 'https://pages.github.com', src: withBase('/logos/github.svg') },
];
</script>

<template>
  <section class="tech-strip-wrap" aria-label="Technologies used">
    <div class="tech-strip-label">Technologies used</div>
    <div class="tech-strip">
      <a
        v-for="logo in logos"
        :key="logo.name"
        class="tech-link"
        :href="logo.href"
        target="_blank"
        rel="noopener"
        :title="logo.name"
        :aria-label="logo.name"
      >
        <img :src="logo.src" :alt="logo.name" class="tech-img" loading="lazy" />
      </a>
    </div>
  </section>
</template>

<style scoped>
.tech-strip-wrap {
  max-width: 1152px;
  margin: 12px auto 32px;
  padding: 0 24px;
}

.tech-strip-label {
  text-align: center;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--courier-ink-2);
  margin-bottom: 14px;
}

.tech-strip {
  display: flex;
  flex-wrap: nowrap;
  justify-content: space-between;
  align-items: center;
  gap: 24px;
  padding: 18px 28px;
  border-top: 1px solid var(--courier-line);
  border-bottom: 1px solid var(--courier-line);
  overflow-x: auto;
  scrollbar-width: none;
}

.tech-strip::-webkit-scrollbar {
  display: none;
}

.tech-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  padding: 6px;
  border-radius: 8px;
  transition: transform 0.2s ease;
}

.tech-link:hover {
  transform: translateY(-2px);
}

.tech-img {
  height: 30px;
  width: 30px;
  object-fit: contain;
  filter: grayscale(1) opacity(0.65);
  transition: filter 0.2s ease;
}

.dark .tech-img {
  filter: grayscale(1) invert(1) opacity(0.72);
}

.tech-link:hover .tech-img {
  filter: none;
}

.dark .tech-link:hover .tech-img {
  filter: brightness(1.08);
}

@media (max-width: 768px) {
  .tech-strip {
    justify-content: flex-start;
    padding: 14px 16px;
    gap: 20px;
  }
  .tech-img {
    height: 26px;
    width: 26px;
  }
}
</style>
