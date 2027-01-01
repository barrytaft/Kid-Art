import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  optimizeDeps: {
    exclude: ['scanic'],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
