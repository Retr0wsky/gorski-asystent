import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' -> działa zarówno w aplikacji Android (Capacitor), jak i na GitHub Pages w podkatalogu
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
  },
});
