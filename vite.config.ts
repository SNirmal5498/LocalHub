import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Load only Vite-prefixed public variables cleanly without exposing private server secrets
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const isDev = mode === 'development';

  const devAllowedHosts = isDev
    ? String(env.VITE_ALLOWED_HOSTS || '')
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean)
    : [];

  return {
    plugins: [react(), tailwindcss()],
    envPrefix: 'VITE_',
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      sourcemap: false,
      outDir: 'dist',
    },
    ...(isDev
      ? {
          server: {
            host: '0.0.0.0',
            ...(devAllowedHosts.length > 0 ? { allowedHosts: devAllowedHosts } : {}),
            // HMR is disabled when DISABLE_HMR=true.
            hmr: process.env.DISABLE_HMR !== 'true',
            // Disable file watching when DISABLE_HMR=true.
            watch: process.env.DISABLE_HMR === 'true' ? null : {},
          },
        }
      : {}),
  };
});
