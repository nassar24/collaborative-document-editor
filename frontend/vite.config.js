export default {
  esbuild: { jsx: 'automatic' },
  server: { proxy: { '/health': 'http://localhost:8000', '/api': 'http://localhost:8000' } },
};
