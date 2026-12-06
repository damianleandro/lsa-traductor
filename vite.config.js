import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    // Las 30 señas y las miniaturas se incrustan como data URI (≈550 KB) para
    // que la app no dependa de peticiones de imágenes sueltas.
    chunkSizeWarningLimit: 900,
  },
});
