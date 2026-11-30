// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
import { defineConfig } from 'vite';

// The project port is fixed (picked once in 5200-5899): several games may run on one machine, and
// strictPort makes a taken port an error instead of silently serving on another one.
export default defineConfig({
  base: './',
  // Havok's ESM glue finds its .wasm next to itself (import.meta.url); keep Vite's dependency
  // pre-bundler away from it (the official Babylon Lite config).
  optimizeDeps: { exclude: ['@babylonjs/havok'] },
  // .pixelriver/ holds captures, drafts and bake-off files the CLI writes and moves: watching it reloads the page and
  // can hold files open mid-rename on Windows (EPERM). Vite adds this to its own ignores (.git, node_modules).
  server: { port: __PORT__, strictPort: true, watch: { ignored: ['**/.pixelriver/**'] } },
  preview: { port: __PORT__, strictPort: true },
  build: { chunkSizeWarningLimit: 2500 },
});
