import { build } from 'vite'

await build({
  configFile: false,
  build: {
    target: 'safari16.4',
    emptyOutDir: false,
    lib: {
      entry: 'src/ios-trip-check.js',
      name: 'BahnTripCheck',
      formats: ['iife'],
      fileName: () => 'trip-check-ios.js',
    },
  },
})
