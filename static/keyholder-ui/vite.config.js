import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Forge serves the page from a folder, so asset paths must be relative ('./').
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'build',
    emptyOutDir: true,
    sourcemap: false,
  },
});
