/**
 * Build for Lurad's window: main (ESM), preload (one CommonJS file, as a sandboxed preload must
 * be) and the renderer (React, two pages: the workspace and the component gallery).
 *
 * The renderer gets its Content-Security-Policy as a meta tag: strict in builds, with what
 * Vite's dev server needs (inline refresh preamble, its own socket) only under `dev`.
 */
import { resolve } from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

import { DEVELOPMENT_CSP, PRODUCTION_CSP } from './src/shared/csp';

function contentSecurityPolicy(): Plugin {
  let csp = PRODUCTION_CSP;
  return {
    name: 'lurad-csp',
    configResolved(config) {
      csp = config.command === 'serve' ? DEVELOPMENT_CSP : PRODUCTION_CSP;
    },
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: csp },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

export default defineConfig({
  main: {
    build: {
      rolldownOptions: {
        input: { index: resolve(import.meta.dirname, 'src/main/index.ts') },
      },
    },
  },
  preload: {
    build: {
      // Sandboxed preloads cannot load other files: bundle everything into one CommonJS file.
      externalizeDeps: false,
      rolldownOptions: {
        input: { index: resolve(import.meta.dirname, 'src/preload/index.ts') },
        external: ['electron'],
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [react(), contentSecurityPolicy()],
    build: {
      // Never inline assets as data: URLs: the CSP loads fonts and images from the bundle only.
      assetsInlineLimit: 0,
      // electron-vite leaves output unminified; the renderer is minified (main and preload stay
      // readable for stack traces).
      minify: true,
      rolldownOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/renderer/index.html'),
          gallery: resolve(import.meta.dirname, 'src/renderer/gallery.html'),
        },
      },
    },
  },
});
