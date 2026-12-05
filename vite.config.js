export default {
  base: './',
  build: { outDir: 'dist', emptyOutDir: true },
  // don't watch build output (it locks files while the installer is being made)
  server: { watch: { ignored: ['**/release/**', '**/dist/**'] } },
};
