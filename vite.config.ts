import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Community asset library lives in a Gitea repo whose raw endpoint has no CORS
// headers, so dev/preview servers proxy `/asset-library/*` to it (mirrors the
// production nginx rule). Set CHIBI_LIBRARY_TARGET to test against a local
// static server that serves `/asset-library/<path>` directly.
const customLibraryTarget = process.env.CHIBI_LIBRARY_TARGET;
const libraryProxy = {
	"/asset-library": {
		target: customLibraryTarget || "https://git.prototype-tata.dev",
		changeOrigin: true,
		secure: true,
		rewrite: customLibraryTarget
			? undefined
			: (path: string) =>
					path.replace(
						/^\/asset-library/,
						"/Wolfkid200444/chibi-studio-assets/raw/branch/main",
					),
	},
};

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
	server: {
		proxy: libraryProxy,
	},
	preview: {
		allowedHosts: true,
		proxy: libraryProxy,
	},
});
