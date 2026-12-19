(() => {
	const key = "__hyperrelatePerformanceAcceptance";
	if (globalThis[key]) {
		throw new Error("Performance acceptance is already installed. Run its cleanup first.");
	}
	const state = {
		datasetRoot: "",
		leaves: new Set(),
		observers: new Set(),
		markdownReads: new Set(),
		rootOpens: 0,
		rootCloses: 0,
		maxActiveObservers: 0,
		countReads: false,
	};
	const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
	const waitFor = async (predicate, message, timeout = 30000) => {
		const started = performance.now();
		while (!predicate()) {
			if (performance.now() - started > timeout) {
				throw new Error(`Timed out: ${message}`);
			}
			await sleep(20);
		}
	};
	const percentile95 = (values) => {
		const sorted = [...values].sort((left, right) => left - right);
		return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? 0;
	};
	const performanceText = () => document.querySelector(".hyperrelate-performance")?.textContent ?? "";
	const numberFrom = (pattern, source) => {
		const match = pattern.exec(source);
		if (!match) {
			throw new Error(`Could not read measurement from: ${source}`);
		}
		return Number(match[1]);
	};
	const datasetPath = (path) => `${state.datasetRoot}${path}`;
	const getPlugin = async () => {
		if (!app.plugins.getPlugin("hyperrelate")) {
			await app.plugins.enablePlugin("hyperrelate");
		}
		const plugin = app.plugins.getPlugin("hyperrelate");
		if (!plugin) {
			throw new Error("HyperRelate is not enabled in this vault.");
		}
		return plugin;
	};
	const openMatrix = async (path) => {
		const file = app.vault.getAbstractFileByPath(path);
		if (!file) {
			throw new Error(`Missing matrix: ${path}`);
		}
		const leaf = app.workspace.getLeaf("tab");
		state.leaves.add(leaf);
		await leaf.openFile(file);
		await waitFor(() => leaf.view.getViewType() === "hyperrelate-matrix", `open ${path}`);
		return leaf;
	};
	const closeMatrix = async (leaf) => {
		const view = leaf.view;
		leaf.detach();
		state.leaves.delete(leaf);
		await waitFor(() => view.root === undefined, "unmount matrix React root");
	};
	const resetReadCount = () => {
		state.markdownReads.clear();
		state.countReads = true;
	};
	const readCount = () => {
		state.countReads = false;
		return state.markdownReads.size;
	};
	const updateSettings = (plugin, patch) => {
		plugin.updateSettings(patch, false);
	};
	const runCycle = async (cycleNumber) => {
		const plugin = state.plugin;
		updateSettings(plugin, {
			deferredCellRendering: cycleNumber % 2 === 1,
			compactMarkdownPreviews: false,
			defaultResultDisplay: "property-only",
			maxInitialResultsPerCell: 1,
			showPerformanceDiagnostics: true,
		});
		const leaf = await openMatrix(datasetPath("Lifecycle Matrix.hr"));
		await waitFor(() => leaf.view.contentEl.querySelectorAll("tbody tr").length === 5, "render lifecycle rows");
		if (cycleNumber % 2 === 1) {
			await waitFor(() => state.observers.size > 0, "create deferred observers");
		} else {
			await waitFor(() => leaf.view.contentEl.querySelector(".hyperrelate-result-card"), "populate relation results");
		}
		state.maxActiveObservers = Math.max(state.maxActiveObservers, state.observers.size);
		await closeMatrix(leaf);
		return retention();
	};
	const retention = () => ({
		rootOpens: state.rootOpens,
		rootCloses: state.rootCloses,
		activeObservers: state.observers.size,
		maxActiveObservers: state.maxActiveObservers,
		graphListenerDelta: state.plugin.graph.listeners.size - state.baselineGraphListeners,
		settingsListenerDelta: state.plugin.settingsListeners.size - state.baselineSettingsListeners,
		openHarnessLeaves: state.leaves.size,
	});
	const setup = async (datasetRoot = "") => {
		const plugin = await getPlugin();
		state.plugin = plugin;
		state.datasetRoot = datasetRoot ? `${datasetRoot.replace(/\/+$/, "")}/` : "";
		state.originalSettings = { ...plugin.settings };
		if (state.datasetRoot) {
			updateSettings(plugin, { includedFolders: [datasetPath("notes"), datasetPath("structure")], excludedFolders: [] });
		}
		app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view.getViewType() === "hyperrelate-matrix") {
				leaf.detach();
			}
		});
		await sleep(50);
		const vault = app.vault;
		state.originalRead = vault.read;
		state.originalCachedRead = vault.cachedRead;
		vault.read = async function (file, ...args) {
			if (state.countReads && file.extension === "md") {
				state.markdownReads.add(file.path);
			}
			return state.originalRead.call(this, file, ...args);
		};
		vault.cachedRead = async function (file, ...args) {
			if (state.countReads && file.extension === "md") {
				state.markdownReads.add(file.path);
			}
			return state.originalCachedRead.call(this, file, ...args);
		};
		await waitFor(() => {
			const files = vault.getMarkdownFiles().filter((file) => file.path.startsWith(datasetPath("notes/")));
			return files.length === 10000 && files.every((file) => app.metadataCache.getFileCache(file) !== null);
		}, "Obsidian metadata readiness for 10,000 notes", 180000);
		resetReadCount();
		const indexStarted = performance.now();
		await plugin.graph.rebuild();
		const indexWallDuration = performance.now() - indexStarted;
		const index = {
			duration: plugin.graph.lastIndexDuration,
			wallDuration: indexWallDuration,
			noteCount: plugin.graph.read().noteCount,
			linkCount: plugin.graph.read().linkCount,
			markdownBodiesRead: readCount(),
			folderCount: app.vault.getAllLoadedFiles().filter((file) => file.children).length,
		};
		if (index.noteCount !== 10000 || plugin.graph.read().error) {
			throw new Error(`Reference index is incomplete: ${JSON.stringify(index)} ${plugin.graph.read().error ?? ""}`);
		}
		updateSettings(plugin, { indexUpdateBatchWindow: 0 });
		const updateFile = vault.getAbstractFileByPath(datasetPath("notes/Group 001/Note 00020.md"));
		if (!updateFile) {
			throw new Error("Missing incremental-update note.");
		}
		state.incrementalFile = updateFile;
		state.incrementalSource = await vault.read(updateFile);
		const updateDurations = [];
		try {
			for (let sample = 0; sample < 20; sample += 1) {
				const previousRevision = plugin.graph.read().revision;
				let duration;
				const reference = app.metadataCache.on("changed", (file) => {
					if (file.path === updateFile.path) {
						duration = plugin.graph.lastUpdateDuration;
					}
				});
				try {
					await app.fileManager.processFrontMatter(updateFile, (frontmatter) => {
						frontmatter.performanceSample = sample;
					});
					await waitFor(() => duration !== undefined && plugin.graph.read().revision > previousRevision, `publish incremental update ${sample}`, 15000);
					updateDurations.push(duration);
				} finally {
					app.metadataCache.offref(reference);
				}
			}
		} finally {
			await vault.process(updateFile, () => state.incrementalSource);
			state.incrementalSource = undefined;
			state.incrementalFile = undefined;
		}
		const incremental = {
			samples: updateDurations,
			p95: percentile95(updateDurations),
			max: Math.max(...updateDurations),
		};
		updateSettings(plugin, {
			deferredCellRendering: true,
			compactMarkdownPreviews: false,
			defaultResultDisplay: "property-only",
			maxInitialResultsPerCell: 1,
			showPerformanceDiagnostics: true,
		});
		resetReadCount();
		let leaf = await openMatrix(datasetPath("Performance Matrix.hr"));
		await waitFor(() => leaf.view.contentEl.querySelectorAll("tbody tr").length === 100, "render deferred reference rows", 60000);
		const offscreen = {
			rows: leaf.view.contentEl.querySelectorAll("tbody tr").length,
			leafColumns: leaf.view.contentEl.querySelectorAll("colgroup col").length,
			deferredCells: leaf.view.contentEl.querySelectorAll(".hyperrelate-deferred-cell").length,
			loadedResults: numberFrom(/(\d+) loaded results/, performanceText()),
			markdownBodiesRead: readCount(),
		};
		await closeMatrix(leaf);
		updateSettings(plugin, { deferredCellRendering: false });
		resetReadCount();
		const projectionStarted = performance.now();
		leaf = await openMatrix(datasetPath("Performance Matrix.hr"));
		await waitFor(() => leaf.view.contentEl.querySelectorAll("tbody tr").length === 100 &&
			leaf.view.contentEl.querySelectorAll("colgroup col").length === 20 &&
			leaf.view.contentEl.querySelector(".hyperrelate-result-card"), "render full reference projection", 60000);
		const projectionWallDuration = performance.now() - projectionStarted;
		const projection = {
			duration: numberFrom(/projection ([\d.]+) ms/, performanceText()),
			wallDuration: projectionWallDuration,
			rows: leaf.view.contentEl.querySelectorAll("tbody tr").length,
			leafColumns: leaf.view.contentEl.querySelectorAll("colgroup col").length,
			loadedResults: numberFrom(/(\d+) loaded results/, performanceText()),
			markdownBodiesRead: readCount(),
		};
		await closeMatrix(leaf);
		const snapshot = plugin.graph.read();
		state.instrumentedSnapshot = snapshot;
		state.originalSnapshotNotes = snapshot.notes;
		state.originalSnapshotSelect = snapshot.select;
		let notesCalls = 0;
		let selectCalls = 0;
		snapshot.notes = function (...args) {
			notesCalls += 1;
			return state.originalSnapshotNotes.apply(this, args);
		};
		snapshot.select = function (...args) {
			selectCalls += 1;
			return state.originalSnapshotSelect.apply(this, args);
		};
		leaf = await openMatrix(datasetPath("High Degree Matrix.hr"));
		await waitFor(() => leaf.view.contentEl.querySelector(".hyperrelate-result-card") && performanceText().includes("loaded results"), "evaluate high-degree relation", 60000);
		const highDegree = {
			duration: numberFrom(/projection ([\d.]+) ms/, performanceText()),
			incomingCandidates: snapshot.incoming(datasetPath("notes/Group 000/Note 00000.md")).length,
			loadedResults: numberFrom(/(\d+) loaded results/, performanceText()),
			selectCalls,
			notesCalls,
		};
		snapshot.notes = state.originalSnapshotNotes;
		snapshot.select = state.originalSnapshotSelect;
		await closeMatrix(leaf);
		leaf = await openMatrix(datasetPath("Lifecycle Matrix.hr"));
		const viewPrototype = Object.getPrototypeOf(leaf.view);
		await closeMatrix(leaf);
		state.viewPrototype = viewPrototype;
		state.originalViewOpen = viewPrototype.onOpen;
		state.originalViewClose = viewPrototype.onClose;
		viewPrototype.onOpen = async function (...args) {
			await state.originalViewOpen.apply(this, args);
			state.rootOpens += 1;
		};
		viewPrototype.onClose = async function (...args) {
			const hadRoot = this.root !== undefined;
			await state.originalViewClose.apply(this, args);
			if (hadRoot) {
				state.rootCloses += 1;
			}
		};
		state.originalIntersectionObserver = window.IntersectionObserver;
		window.IntersectionObserver = class extends state.originalIntersectionObserver {
			observe(element) {
				if (element.closest(".hyperrelate-content")) {
					state.observers.add(this);
				}
				super.observe(element);
			}
			disconnect() {
				state.observers.delete(this);
				super.disconnect();
			}
		};
		for (let cycle = 0; cycle < 3; cycle += 1) {
			await runCycle(cycle);
		}
		state.rootOpens = 0;
		state.rootCloses = 0;
		state.maxActiveObservers = state.observers.size;
		state.baselineGraphListeners = plugin.graph.listeners.size;
		state.baselineSettingsListeners = plugin.settingsListeners.size;
		return {
			index,
			incremental,
			offscreen,
			projection,
			highDegree,
			warmup: retention(),
		};
	};
	const cleanup = async () => {
		for (const leaf of [...state.leaves]) {
			try {
				await closeMatrix(leaf);
			} catch {
				leaf.detach();
			}
		}
		if (state.incrementalFile && state.incrementalSource !== undefined) {
			await app.vault.process(state.incrementalFile, () => state.incrementalSource);
		}
		if (state.plugin && state.originalSettings) {
			state.plugin.updateSettings(state.originalSettings, false);
			if (state.datasetRoot) {
				await state.plugin.graph.rebuild();
			}
		}
		if (state.viewPrototype) {
			state.viewPrototype.onOpen = state.originalViewOpen;
			state.viewPrototype.onClose = state.originalViewClose;
		}
		if (state.originalIntersectionObserver) {
			window.IntersectionObserver = state.originalIntersectionObserver;
		}
		if (state.instrumentedSnapshot) {
			state.instrumentedSnapshot.notes = state.originalSnapshotNotes;
			state.instrumentedSnapshot.select = state.originalSnapshotSelect;
		}
		if (state.originalRead) {
			app.vault.read = state.originalRead;
		}
		if (state.originalCachedRead) {
			app.vault.cachedRead = state.originalCachedRead;
		}
		delete globalThis[key];
		return true;
	};
	globalThis[key] = { setup, runCycle, retention, cleanup };
	return true;
})()
