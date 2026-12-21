import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' -> działa zarówno w aplikacji Android (Capacitor), jak i na GitHub Pages w podkatalogu
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        // osobne paczki bibliotek – przeglądarka trzyma je w pamięci między aktualizacjami aplikacji
        manualChunks(id: string) {
          if (id.includes('node_modules/leaflet') || id.includes('react-leaflet')) return 'mapa';
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react';
          if (id.includes('node_modules/dexie')) return 'baza';
        },
      },
    },
  },
});
