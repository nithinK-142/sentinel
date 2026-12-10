import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    devtools: {
      apply: 'serve',
    },
    plugins: [react()],
    server: {
      proxy: {
        '/api': {
          target: env.API_PROXY,
          changeOrigin: true,
        },
      },
    },
  }
})