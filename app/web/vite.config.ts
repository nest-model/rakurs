import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    // Для GitHub Pages база = /<имя-репозитория>/ (задаётся VITE_BASE в workflow)
    base: env.VITE_BASE || '/',
    plugins: [react()],
    resolve: { alias: { '@shared': fileURLToPath(new URL('../shared/src', import.meta.url)) } },
    server: { port: 5173, host: true },
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 1600,
      rollupOptions: { output: { manualChunks: { three: ['three', '@react-three/fiber', '@react-three/drei'] } } },
    },
  };
});
