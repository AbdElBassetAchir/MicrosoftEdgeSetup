import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const backend = 'http://127.0.0.1:8787';

export default defineConfig({
	plugins: [react()],
	server: {
		proxy: {
			'/events': { target: backend },
			'/frame.jpg': { target: backend },
			'/control': { target: backend }
		}
	},
	build: {
		outDir: 'dist'
	}
});
