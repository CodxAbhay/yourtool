// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
export default defineConfig({
  site: 'https://yourtool.in',
  output: 'server',
  adapter: cloudflare(),
  trailingSlash: 'never',

  vite: {
    plugins: [tailwindcss()],
  },
});