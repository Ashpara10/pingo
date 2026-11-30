import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { include: ['mediabunny', 'libheif-js/libheif-wasm/libheif-bundle.mjs'] },
  server: { port: Number(process.env.VITE_PORT ?? 5173), strictPort: true, proxy: { '/signal': { target: `ws://127.0.0.1:${process.env.PORT ?? 3001}`, ws: true }, '/health': `http://127.0.0.1:${process.env.PORT ?? 3001}` } },
});
