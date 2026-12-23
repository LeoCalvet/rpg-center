import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte()],
  server: {
    proxy: {
      '/api': {
        target: process.env.MESA_API_URL ?? 'http://127.0.0.1:8081',
        ws: true,
      },
    },
  },
})
