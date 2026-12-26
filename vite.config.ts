import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [react(), tailwindcss()],
	worker: {
		format: "es",
	},
	build: {
		rollupOptions: {
			output: {
				manualChunks: {
					react: ["react", "react-dom"],
					"three-core": ["three"],
				},
			},
		},
	},
	preview: {
		allowedHosts: true,
	},
});
