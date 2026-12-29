import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import cesium from 'vite-plugin-cesium'

// 使用相对路径，构建产物可直接用于 https://<user>.github.io/<repo>/ 或自定义域名
export default defineConfig({
  base: './',
  plugins: [react(), cesium()],
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 5000,
  },
})
