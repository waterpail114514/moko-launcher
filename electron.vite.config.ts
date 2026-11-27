import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
export default defineConfig({
  main: { plugins: [externalizeDepsPlugin()] },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: {
    build: { minify: 'esbuild' },
    resolve: { alias: { '@assets': path.resolve('assets') } },
    plugins: [react()]
  }
})
