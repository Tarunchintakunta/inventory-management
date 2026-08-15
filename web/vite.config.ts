import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // Dev harnesses assign a port via PORT; fall back to our default otherwise
    port: Number(process.env.PORT) || 5183,
    proxy: {
      '/api': `http://localhost:${Number(process.env.HOTELOS_API_PORT) || 4310}`,
    },
  },
});
