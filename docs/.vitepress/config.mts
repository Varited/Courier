import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Courier',
  description: 'A quiet, fast desktop app for sending files to people you know — straight from a floating pill.',
  base: '/Courier/',
  cleanUrls: true,
  lastUpdated: true,

  head: [
    ['link', { rel: 'icon', type: 'image/png', href: '/Courier/logo.png' }],
    ['meta', { name: 'theme-color', content: '#1c55d6' }],
  ],

  themeConfig: {
    logo: {
      src: '/assets/plane.png',
      alt: 'Courier',
    },
    siteTitle: 'Courier',

    search: {
      provider: 'local',
    },

    nav: [
      { text: 'User Guide', link: '/guide/getting-started', activeMatch: '/guide/' },
      { text: 'Floating Pill', link: '/guide/floating-pill' },
      { text: 'Developers', link: '/dev/architecture', activeMatch: '/dev/' },
      { text: 'Releases', link: '/releases' },
    ],

    sidebar: {
      '/guide/': [
        {
          text: 'Getting Started',
          items: [
            { text: 'Quick Start', link: '/guide/getting-started' },
            { text: 'Accounts & Connections', link: '/guide/accounts-and-connections' },
          ],
        },
        {
          text: 'Using Courier',
          items: [
            { text: 'The Floating Pill', link: '/guide/floating-pill' },
            { text: 'Sending & Receiving Files', link: '/guide/sending-and-receiving' },
            { text: 'Hybrid & Offline Delivery', link: '/guide/hybrid-delivery' },
            { text: 'Full App & Settings', link: '/guide/app-and-settings' },
          ],
        },
        {
          text: 'Trust & Safety',
          items: [
            { text: 'Privacy & Security', link: '/guide/privacy-and-security' },
          ],
        },
      ],
      '/dev/': [
        {
          text: 'Architecture',
          items: [
            { text: 'Overview', link: '/dev/architecture' },
            { text: 'Shared Contracts', link: '/dev/contracts' },
          ],
        },
        {
          text: 'Layers',
          items: [
            { text: 'Desktop Shell (Tauri)', link: '/dev/desktop-shell' },
            { text: 'Frontend & Pill UI', link: '/dev/frontend' },
            { text: 'Backend & Signaling', link: '/dev/backend' },
            { text: 'Transfer Engine', link: '/dev/transfer-engine' },
          ],
        },
        {
          text: 'Operations',
          items: [
            { text: 'Self-Hosting & Code Signing', link: '/dev/self-hosting' },
          ],
        },
      ],
    },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/Varited/Courier' },
    ],

    editLink: {
      pattern: 'https://github.com/Varited/Courier/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },

    footer: {
      message: 'Built by Motocite, Tanaymetry, and UnaverageDeveloper.',
      copyright: 'Courier · Open Source on GitHub',
    },
  },
});
