import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

const proxy = {
  '/api/control': process.env.CONTROL_URL ?? 'http://localhost:3001',
  '/api': process.env.CATALOG_URL ?? 'http://localhost:3000',
  '/auth': process.env.KEYCLOAK_URL ?? 'http://localhost:8080',
};

export default defineConfig({
  plugins: [react()],
  resolve: { conditions: ['source', ...defaultClientConditions] },
  // Aucune ressource en ligne : la CSP n'autorise que les fichiers servis par le site.
  build: { assetsInlineLimit: 0 },
  server: { proxy },
  preview: { proxy },
});
