import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  // Relative URLs, so the build works from any path (GitHub Pages included).
  base: './',
  plugins: [react()],
  build: { chunkSizeWarningLimit: 1_500 },
})
