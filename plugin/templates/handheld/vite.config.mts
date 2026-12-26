import { defaults, guide } from './src/objects.mts';

// Emit the exact initial registry the game uses. Keep private state out of public/.
export default {
  base: './',
  envDir: false,
  envPrefix: [],
  build: {
    target: 'es2022', modulePreload: false, sourcemap: false, cssCodeSplit: false,
    rolldownOptions: { output: { codeSplitting: false } },
  },
  plugins: [{
    name: 'player-registry',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'objects.json', source: JSON.stringify(defaults) });
    },
    // Tools that never run the game read the guide here, such as pixelriver feed verify.
    transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'pixelriver-guide', content: JSON.stringify(guide) }, injectTo: 'head' }],
  }],
} satisfies import('vite').UserConfig;
