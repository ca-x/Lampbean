import { defineConfig } from 'vite';

export default defineConfig({
  base: '/assets/app/',
  publicDir: false,
  // Shared book-model types compile without NSH's generated editor configuration.
  esbuild: { jsx: 'automatic', tsconfigRaw: '{}' },
  build: {
    target: 'es2022',
    outDir: 'assets/app',
    emptyOutDir: true,
    cssCodeSplit: false,
    // Load only the visible navigation palette on first paint. The asset
    // manifest also includes the other two palettes for offline theme changes.
    assetsInlineLimit: file => /[/\\]assets[/\\]navigation[/\\]/.test(file) ? false : undefined,
    rollupOptions: {
      input: {
        library: 'app/startup.js',
        'reader-controls': 'app/entries/reader-controls.jsx',
        'utility-controls': 'app/entries/utility-controls.jsx',
      },
      // The reader engine and Fluent loader also run in the unbundled WebView.
      external: id => id.startsWith('/assets/'),
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name].[hash].js',
        assetFileNames: info => info.names?.some(name => name.endsWith('.css')) ? 'ui.css' : 'media/[name].[hash][extname]',
        hashCharacters: 'hex',
      },
    },
  },
});
