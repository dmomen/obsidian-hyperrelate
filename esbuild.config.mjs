import esbuild from "esbuild";
import { readFile } from "node:fs/promises";
import { builtinModules } from "node:module";

const disableReactScriptResources = {
	name: "disable-react-script-resources",
	setup(build) {
		build.onLoad({ filter: /react-dom-client\.(?:development|production)\.js$/ }, async ({ path }) => {
			const source = await readFile(path, "utf8");
			const matches = source.match(/\.createElement\("script"\)/g) ?? [];
			if (matches.length === 0) {
				throw new Error("ReactDOM script-resource creation was not found. Review the bundler safeguard.");
			}
			return {
				contents: `function unsupportedReactScriptResource() { throw new Error("React script resources are disabled in this build."); }\n${source.replaceAll(/\.createElement\("script"\)/g, "unsupportedReactScriptResource()")}`,
				loader: "js",
			};
		});
	},
};

const production = process.argv[2] === "production";
const external = [
	"obsidian",
	"electron",
	...builtinModules,
	...builtinModules.map((moduleName) => `node:${moduleName}`),
];

const options = {
	entryPoints: ["main.ts"],
	bundle: true,
	external,
	format: "cjs",
	target: "es2018",
	logLevel: "info",
	sourcemap: production ? false : "inline",
	treeShaking: true,
	minify: production,
	plugins: [disableReactScriptResources],
	outfile: "main.js",
};

if (production) {
	await esbuild.build(options);
} else {
	const context = await esbuild.context(options);
	await context.watch();
}
