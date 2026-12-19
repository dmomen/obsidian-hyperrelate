import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: {
			obsidian: fileURLToPath(new URL("./test/obsidian-mock.ts", import.meta.url)),
		},
	},
	test: {
		include: ["test/*.test.ts"],
		coverage: {
			provider: "v8",
			include: [
				"src/document.ts",
				"src/export.ts",
				"src/filters.ts",
				"src/graph.ts",
				"src/matrix.ts",
				"src/note-writer.ts",
				"src/settings.ts",
			],
			reporter: ["text"],
			reportsDirectory: ".tmp/coverage",
			thresholds: {
				branches: 80,
				functions: 80,
				lines: 80,
				statements: 80,
			},
		},
	},
});
