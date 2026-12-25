import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { signalPlugin } from './signal-plugin.js';

// Headsets only allow VR and the microphone over HTTPS, so `npm run headset` serves HTTPS on your network.
export default defineConfig(({ mode }) => {
  const headset = mode === 'headset';
  const net = { host: headset ? true : 'localhost', port: headset ? 5443 : 5173 };
  return { base: './', plugins: [signalPlugin(), ...(headset ? [basicSsl()] : [])], server: net, preview: net, build: { target: 'es2022', chunkSizeWarningLimit: 1200 } };
});
