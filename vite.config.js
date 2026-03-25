import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import cesium from 'vite-plugin-cesium';
import { resolve } from 'path';
export default defineConfig({
    plugins: [
        vue(),
        cesium()
    ],
    resolve: {
        alias: {
            '@': resolve(__dirname, 'src')
        }
    },
    server: {
        host: '0.0.0.0',
        port: 3000,
        allowedHosts: true,
        proxy: {
            '/api': {
                target: 'http://192.168.1.135:8081',
                changeOrigin: true
            },
            '^/simulation/info(?:\\?.*)?$': {
                target: 'http://192.168.1.135:8081',
                changeOrigin: true,
            },
            '^/simulation/[^/]+/[^/]+/(?:websocket|xhr|xhr_streaming|eventsource|jsonp|jsonp_send|htmlfile)(?:\\?.*)?$': {
                target: 'http://192.168.1.135:8081',
                changeOrigin: true,
                ws: true
            },
            '^/simulation/iframe(?:\\?.*)?$': {
                target: 'http://192.168.1.135:8081',
                changeOrigin: true,
            }
        }
    }
});
