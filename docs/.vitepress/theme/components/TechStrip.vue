<script setup lang="ts">
import { withBase } from 'vitepress';

const logos = [
  ['Hack Club', 'https://hackclub.com', 'hackclub.svg'],
  ['Resend', 'https://resend.com', 'resend.svg'],
  ['Google STUN', 'https://webrtc.org', 'google.svg'],
  ['Metered', 'https://www.metered.ca', 'metered.png'],
  ['Neon', 'https://neon.tech', 'neon.svg'],
  ['Backblaze', 'https://www.backblaze.com', 'backblaze.svg'],
  ['Upstash', 'https://upstash.com', 'upstash.svg'],
  ['Render', 'https://render.com', 'render.svg'],
  ['GitHub Pages', 'https://pages.github.com', 'github.svg'],
];
</script>

<template>
  <section class="strip" aria-label="Services Courier runs on">
    <p>Runs on</p>
    <ul>
      <li v-for="[name, href, file] in logos" :key="name">
        <a :href="href" target="_blank" rel="noopener" :title="name"><img :src="withBase(`/logos/${file}`)" :alt="name" width="38" height="38" /></a>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.strip {
  text-align: center;
}
p {
  color: var(--c-ink-2);
  font-size: 14px;
}
ul {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px clamp(12px, 3vw, 40px);
  margin-top: 16px;
}
a {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
}
img {
  width: 38px;
  height: 38px;
  object-fit: contain;
  filter: grayscale(1) brightness(0);
  opacity: 0.55;
  transition: opacity 0.2s;
}
.dark img {
  filter: grayscale(1) brightness(0) invert(1);
}
/* These two are solid tiles: flattening them would leave a blank square. */
img[src*='metered'],
img[src*='hackclub'] {
  filter: grayscale(1);
}
a:hover img {
  opacity: 1;
}
</style>
