import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createApiHandler } from './server/handler.mjs';

// One API handler shared by the dev server and the preview server.
const apiHandler = createApiHandler();

const kitchenApi = {
  name: 'kitchenmrp-api',
  configureServer(server: { middlewares: { use: (path: string, handler: unknown) => void } }) {
    server.middlewares.use('/api', apiHandler);
  },
  configurePreviewServer(server: { middlewares: { use: (path: string, handler: unknown) => void } }) {
    server.middlewares.use('/api', apiHandler);
  },
};

export default defineConfig(({ mode }) => ({
  base: mode === 'pages' ? '/kitchenmrp/' : '/',
  plugins: [react(), tailwindcss(), kitchenApi],
  server: { host: '127.0.0.1', port: 5173, strictPort: true, cors: { origin: true } },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true, allowedHosts: true, cors: { origin: true } },
}));
