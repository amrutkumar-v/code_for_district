import { defineConfig } from 'vite';

// Builds the central service. It shares the store's business rules, compiled in BACKEND mode.
export default defineConfig({
  define: { 'import.meta.env.VITE_DATA_MODE': JSON.stringify('backend') },
  publicDir: false,
  build: {
    ssr: true,
    outDir: 'server/dist',
    target: 'node22',
    rollupOptions: { input: { main: 'server/src/main.ts', seed: 'server/scripts/seed.ts', 'bootstrap-admin': 'server/scripts/bootstrap-admin.ts' } },
  },
});
