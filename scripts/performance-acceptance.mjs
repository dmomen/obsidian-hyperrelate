import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { cpus, totalmem, platform, release } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MIB = 1024 * 1024;
const args = process.argv.slice(2);
if (args.length > 2 || args[0] === "--help") {
	console.log("Usage: npm run performance:acceptance -- [vault-directory] [dataset-prefix]\n\nDefault vault: .tmp/test-vault. Open the generated disposable vault in Obsidian first.");
	process.exit(args.length > 2 ? 1 : 0);
}
const vaultPath = resolve(args[0] ?? ".tmp/test-vault");
if (!existsSync(vaultPath)) {
	throw new Error(`Vault does not exist: ${vaultPath}. Generate it first with npm run generate:test-vault -- ${args[0] ?? ".tmp/test-vault"}`);
}
const vaultName = basename(vaultPath);
const datasetPrefix = args[1] ?? "";
const command = async (commandArgs) => {
	const { stdout, stderr } = await execute("obsidian", [`vault=${vaultName}`, ...commandArgs], {
		cwd: PROJECT_ROOT,
		maxBuffer: 32 * MIB,
	});
	return `${stdout}${stderr}`.trim();
};
const evaluate = async (code) => {
	const output = await command(["eval", `code=${code}`]);
	const separator = output.lastIndexOf("=>");
	if (separator < 0) {
		throw new Error(`Obsidian eval failed: ${output}`);
	}
	const result = output.slice(separator + 2).trim();
	try {
		return JSON.parse(result);
	} catch {
		throw new Error(`Obsidian eval returned a non-JSON result: ${output}`);
	}
};
const heap = async () => {
	await command(["dev:cdp", "method=HeapProfiler.collectGarbage"]);
	return evaluate("({used: performance.memory?.usedJSHeapSize ?? null, total: performance.memory?.totalJSHeapSize ?? null})");
};
const slopePerCycle = (samples) => {
	if (samples.length < 2 || samples.some((sample) => sample.used === null)) {
		return null;
	}
	const meanX = samples.reduce((sum, sample) => sum + sample.cycle, 0) / samples.length;
	const meanY = samples.reduce((sum, sample) => sum + sample.used, 0) / samples.length;
	let numerator = 0;
	let denominator = 0;
	for (const sample of samples) {
		numerator += (sample.cycle - meanX) * (sample.used - meanY);
		denominator += (sample.cycle - meanX) ** 2;
	}
	return denominator ? numerator / denominator : 0;
};

const source = await readFile(new URL("./performance-acceptance.obsidian.js", import.meta.url), "utf8");
const mainSource = await readFile(new URL("../main.js", import.meta.url));
let setup;
let finalRetention;
const memorySamples = [];
let runError;
try {
	await command(["dev:debug", "on"]);
	const activeVault = await evaluate("JSON.stringify(app.vault.getName())");
	if (activeVault !== vaultName) {
		throw new Error(`Obsidian opened ${activeVault}, expected ${vaultName}.`);
	}
	await command(["plugin:reload", "id=hyperrelate"]);
	await evaluate(source);
	setup = await evaluate(`await globalThis.__hyperrelatePerformanceAcceptance.setup(${JSON.stringify(datasetPrefix)})`);
	const baselineHeap = await heap();
	memorySamples.push({ cycle: 0, ...baselineHeap });
	for (let cycle = 1; cycle <= 20; cycle += 1) {
		finalRetention = await evaluate(`await globalThis.__hyperrelatePerformanceAcceptance.runCycle(${cycle})`);
		if (cycle % 5 === 0) {
			memorySamples.push({ cycle, ...await heap() });
		}
	}
} catch (error) {
	runError = error;
}
let cleanupError;
try {
	await evaluate("await globalThis.__hyperrelatePerformanceAcceptance.cleanup()");
} catch (error) {
	cleanupError = error;
}
try {
	await command(["dev:debug", "off"]);
} catch {
}
if (runError) {
	throw runError;
}
if (cleanupError) {
	throw cleanupError;
}
if (!setup || !finalRetention) {
	throw new Error("Performance acceptance did not complete.");
}
const finalHeap = memorySamples[memorySamples.length - 1];
const baselineHeap = memorySamples[0];
const retainedGrowth = finalHeap.used !== null && baselineHeap.used !== null
	? finalHeap.used - baselineHeap.used
	: null;
const heapSlope = slopePerCycle(memorySamples);
const checks = {
	indexWithin3000ms: setup.index.duration <= 3000 && setup.index.markdownBodiesRead === 0,
	incrementalP95Below75ms: setup.incremental.samples.length === 20 && setup.incremental.p95 < 75,
	projection100Rows20ColumnsBelow200ms: setup.projection.rows >= 100 && setup.projection.leafColumns >= 20 && setup.projection.duration < 200,
	deferredCellsAvoidEagerWork: setup.offscreen.deferredCells > 0 && setup.offscreen.loadedResults === 0 && setup.offscreen.markdownBodiesRead === 0,
	highDegreeUsesIndexedCandidates: setup.highDegree.incomingCandidates >= 9000 && setup.highDegree.loadedResults >= 9000 && setup.highDegree.selectCalls === 1 && setup.highDegree.notesCalls === 1,
	viewResourcesReleased: finalRetention.rootOpens === 20 && finalRetention.rootCloses === 20 && finalRetention.activeObservers === 0 && finalRetention.graphListenerDelta === 0 && finalRetention.settingsListenerDelta === 0 && finalRetention.openHarnessLeaves === 0,
	memoryBounded: retainedGrowth !== null && heapSlope !== null && retainedGrowth <= 32 * MIB && heapSlope <= MIB / 2,
};
const report = {
	status: Object.values(checks).every(Boolean) ? "passed" : "failed",
	date: new Date().toISOString(),
	hardware: {
		cpu: cpus()[0]?.model ?? "Unknown",
		logicalCores: cpus().length,
		totalMemoryBytes: totalmem(),
		platform: platform(),
		release: release(),
	},
	obsidianVersion: await command(["version"]),
	pluginBuild: createHash("sha256").update(mainSource).digest("hex"),
	dataset: {
		vaultPath,
		datasetPrefix,
		notes: 10000,
		resolvedLinkOccurrences: 100000,
		projectionRows: 100,
		projectionLeafColumns: 20,
		deepFolderLevels: 12,
		lifecycleCycles: 20,
	},
	settings: {
		indexUpdateBatchWindow: 0,
		compactMarkdownPreviews: false,
		defaultResultDisplay: "property-only",
		maxInitialResultsPerCell: 1,
	},
	checks,
	measurements: {
		...setup,
		lifecycle: finalRetention,
		memory: {
			samples: memorySamples,
			retainedGrowthBytes: retainedGrowth,
			heapSlopeBytesPerCycle: heapSlope,
			budgets: {
				maxRetainedGrowthBytes: 32 * MIB,
				maxHeapSlopeBytesPerCycle: MIB / 2,
			},
		},
	},
};
console.log(JSON.stringify(report, null, 2));
if (report.status !== "passed") {
	process.exitCode = 1;
}
