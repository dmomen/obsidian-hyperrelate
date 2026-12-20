import {
	Notice,
	normalizePath,
	parseYaml,
	Plugin,
	stringifyYaml,
	TAbstractFile,
	TFile,
	TFolder,
} from "obsidian";
import { HrDocumentStore } from "./src/document";
import { VaultGraphStore } from "./src/graph";
import { registerMatrixCreation } from "./src/matrix-creator";
import { HrTextFileView, HYPERRELATE_VIEW_TYPE } from "./src/hr-view";
import { isUnknownArray } from "./src/model";
import type { DirectedWriteJournal, HyperRelateSettings, StoredExpansionState } from "./src/model";
import { NoteWriter } from "./src/note-writer";
import { ObsidianNoteWriteHost } from "./src/obsidian-note-writer";
import {
	DEFAULT_SETTINGS,
	normalizeExpansion,
	normalizeSettings,
	normalizeWriteJournals,
} from "./src/settings";
import { HyperRelateSettingTab } from "./src/settings-tab";

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const isPathWithin = (path: string, parent: string): boolean =>
	path === parent || path.startsWith(`${parent}/`);

export default class HyperRelatePlugin extends Plugin {
	override settings: HyperRelateSettings = normalizeSettings(DEFAULT_SETTINGS);
	readonly graph: VaultGraphStore;
	private readonly documentStore = new HrDocumentStore(parseYaml, stringifyYaml);
	private expansion: Record<string, StoredExpansionState> = {};
	private writeJournals: Array<DirectedWriteJournal> = [];
	private writer: NoteWriter | undefined;
	private readonly settingsListeners = new Set<() => void>();
	private readonly hrLinkResolutions = new Map<string, Map<string, string>>();
	private rebuildTimer: number | undefined;
	private statusBar: HTMLElement | undefined;

	constructor(app: ConstructorParameters<typeof Plugin>[0], manifest: ConstructorParameters<typeof Plugin>[1]) {
		super(app, manifest);
		this.graph = new VaultGraphStore(this.app, () => this.settings);
	}

	override async onload(): Promise<void> {
		await this.loadStoredData();
		const host = new ObsidianNoteWriteHost(this.app, async (paths) => this.graph.reconcile(paths));
		this.writer = new NoteWriter(host, this.writeJournals, async (journals) => {
			this.writeJournals = journals;
			await this.saveStoredData();
			this.notifySettings();
		});
		if (this.writeJournals.length) {
			const operation = this.writeJournals.length === 1 ? "operation needs" : "operations need";
			new Notice(`${this.writeJournals.length} HyperRelate write ${operation} recovery. Open its matrix to retry or inspect it.`);
		}
		this.graph.start();
		this.registerView(HYPERRELATE_VIEW_TYPE, (leaf) => new HrTextFileView(leaf, this));
		try {
			this.registerExtensions(["hr"], HYPERRELATE_VIEW_TYPE);
		} catch (error) {
			console.error("HyperRelate could not register .hr files", error);
			new Notice("HyperRelate could not register .hr files. Another plugin may already own the extension.");
		}
		this.registerHoverLinkSource(HYPERRELATE_VIEW_TYPE, {
			display: "HyperRelate matrix",
			defaultMod: true,
		});
		this.addSettingTab(new HyperRelateSettingTab(this.app, this));
		registerMatrixCreation(this);
		this.statusBar = this.addStatusBarItem();
		this.graph.subscribe(() => this.updateStatusBar());
		this.registerEvent(this.app.vault.on("create", (file) => {
			if (this.isHrFile(file)) {
				void this.refreshHrLinkCache(file);
			}
		}));
		this.registerEvent(this.app.vault.on("modify", (file) => {
			if (this.isHrFile(file)) {
				void this.refreshHrLinkCache(file);
			}
		}));
		this.registerEvent(this.app.vault.on("delete", (file) => {
			if (this.isHrFile(file)) {
				this.hrLinkResolutions.delete(file.path);
			}
		}));
		this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
			void this.onRename(file, oldPath);
		}));
		this.app.workspace.onLayoutReady(() => {
			void this.refreshAllHrLinkCaches();
			if (this.settings.indexOnWorkspaceReady) {
				void this.graph.rebuild();
			}
		});
		if (!this.settings.indexOnWorkspaceReady) {
			void this.graph.rebuild();
		}
		this.updateStatusBar();
	}

	override onunload(): void {
		if (this.rebuildTimer !== undefined) {
			window.clearTimeout(this.rebuildTimer);
		}
		this.graph.stop();
		this.settingsListeners.clear();
		this.hrLinkResolutions.clear();
	}

	override async onExternalSettingsChange(): Promise<void> {
		await this.loadStoredData(false);
		this.notifySettings();
		await this.graph.rebuild();
	}

	get noteWriter(): NoteWriter {
		if (!this.writer) {
			throw new Error("HyperRelate note writes are not ready.");
		}
		return this.writer;
	}

	updateSettings(patch: Partial<HyperRelateSettings>, rebuild = false): void {
		this.settings = { ...this.settings, ...patch };
		this.notifySettings();
		void this.persistData();
		if (rebuild) {
			if (this.rebuildTimer !== undefined) {
				window.clearTimeout(this.rebuildTimer);
			}
			this.rebuildTimer = window.setTimeout(() => {
				this.rebuildTimer = undefined;
				void this.graph.rebuild();
			}, 300);
		}
	}

	subscribeSettings = (listener: () => void): (() => void) => {
		this.settingsListeners.add(listener);
		return () => this.settingsListeners.delete(listener);
	};

	getExpansion(path: string): StoredExpansionState {
		const state = this.expansion[path];
		return {
			rows: [...(state?.rows ?? [])],
			columns: [...(state?.columns ?? [])],
		};
	}

	setExpansion(path: string, state: StoredExpansionState): void {
		if (!this.settings.saveExpansionLocally) {
			return;
		}
		this.expansion[path] = { rows: [...state.rows], columns: [...state.columns] };
		void this.persistData();
	}

	private async loadStoredData(includeJournals = true): Promise<void> {
		const stored: unknown = await this.loadData();
		const settingsValue = isRecord(stored) && "settings" in stored ? stored.settings : stored;
		this.settings = normalizeSettings(settingsValue);
		this.expansion = isRecord(stored) ? normalizeExpansion(stored.expansion) : {};
		if (includeJournals) {
			this.writeJournals = isRecord(stored) ? normalizeWriteJournals(stored.writeJournals) : [];
		}
	}

	private async saveStoredData(): Promise<void> {
		await this.saveData({
			settings: this.settings,
			expansion: this.expansion,
			writeJournals: this.writeJournals,
		});
	}

	private async persistData(): Promise<void> {
		try {
			await this.saveStoredData();
		} catch (error) {
			console.error("HyperRelate could not save settings", error);
			new Notice("HyperRelate could not save its local settings.");
		}
	}

	private notifySettings(): void {
		this.updateStatusBar();
		for (const listener of this.settingsListeners) {
			listener();
		}
	}

	private updateStatusBar(): void {
		if (!this.statusBar) {
			return;
		}
		if (!this.settings.showIndexDiagnostics) {
			this.statusBar.setText("");
			return;
		}
		const snapshot = this.graph.read();
		const timing = snapshot.ready
			? `${this.graph.lastIndexDuration.toFixed(0)} ms index`
			: "indexing";
		this.statusBar.setText(`HyperRelate: ${snapshot.noteCount} notes, ${snapshot.linkCount} links, ${timing}`);
	}

	private isHrFile(file: TAbstractFile): file is TFile {
		return file instanceof TFile && file.extension === "hr";
	}

	private async refreshAllHrLinkCaches(): Promise<void> {
		await Promise.all(
			this.app.vault.getFiles()
				.filter((file) => this.isHrFile(file))
				.map((file) => this.refreshHrLinkCache(file)),
		);
	}

	private async refreshHrLinkCache(file: TFile): Promise<void> {
		try {
			const source = await this.app.vault.cachedRead(file);
			const resolutions = new Map<string, string>();
			for (const linkpath of this.documentStore.linkpaths(source)) {
				const destination = this.app.metadataCache.getFirstLinkpathDest(linkpath, file.path);
				if (destination instanceof TFile) {
					resolutions.set(linkpath, destination.path);
				}
			}
			this.hrLinkResolutions.set(file.path, resolutions);
		} catch (error) {
			console.error(`HyperRelate could not index links in ${file.path}`, error);
		}
	}

	private async onRename(file: TAbstractFile, oldPath: string): Promise<void> {
		try {
			await this.noteWriter.remapPath(oldPath, file.path);
		} catch (error) {
			console.error("HyperRelate could not update write journals after rename", error);
			new Notice("A pending HyperRelate write journal could not be updated after the rename.");
		}
		if (this.isHrFile(file)) {
			const cached = this.hrLinkResolutions.get(oldPath);
			this.hrLinkResolutions.delete(oldPath);
			if (cached) {
				this.hrLinkResolutions.set(file.path, cached);
			}
			if (this.expansion[oldPath]) {
				this.expansion[file.path] = this.expansion[oldPath];
				delete this.expansion[oldPath];
				void this.persistData();
			}
			this.notifySettings();
			await this.refreshHrLinkCache(file);
			return;
		}
		if (!(file instanceof TFile) && !(file instanceof TFolder)) {
			return;
		}
		this.remapNoteExpansion(oldPath, file.path);
		this.notifySettings();
		try {
			await this.updateHrReferences(file, oldPath);
		} catch (error) {
			console.error("HyperRelate could not update .hr links after rename", error);
			new Notice("Some .hr links could not be updated after the rename. Check source diagnostics.");
		}
	}

	private async updateHrReferences(file: TFile | TFolder, oldPath: string): Promise<void> {
		const documents = this.app.vault.getFiles().filter((candidate) => this.isHrFile(candidate));
		for (const document of documents) {
			if (this.hasDirtyDocument(document.path)) {
				new Notice(`${document.path} has unsaved source. Its links were not rewritten after the rename.`);
				continue;
			}
			const cached = this.hrLinkResolutions.get(document.path);
			await this.app.vault.process(document, (source) =>
				this.documentStore.rewriteReferences(source, {
					note: (linkpath) => {
						const resolved = this.app.metadataCache.getFirstLinkpathDest(linkpath, document.path);
						const previousTarget = cached?.get(linkpath) ?? resolved?.path;
						let target: TFile | null = null;
						if (file instanceof TFile && (previousTarget === oldPath || resolved?.path === file.path)) {
							target = file;
						} else if (file instanceof TFolder && previousTarget && isPathWithin(previousTarget, oldPath)) {
							const newTargetPath = `${file.path}${previousTarget.slice(oldPath.length)}`;
							const candidate = this.app.vault.getAbstractFileByPath(newTargetPath);
							if (candidate instanceof TFile) {
								target = candidate;
							}
						}
						if (!target && file instanceof TFile) {
							const oldLinkpath = oldPath.replace(/\.md$/, "");
							if (linkpath === oldPath || linkpath === oldLinkpath) {
								target = file;
							}
						}
						return target ? this.app.metadataCache.fileToLinktext(target, document.path) : undefined;
					},
					folder: (folderPath) => {
						if (!(file instanceof TFolder)) {
							return undefined;
						}
						const normalized = normalizePath(folderPath);
						return isPathWithin(normalized, oldPath)
							? `${file.path}${normalized.slice(oldPath.length)}`
							: undefined;
					},
					occurrence: (_kind, path) => isPathWithin(path, oldPath)
						? `${file.path}${path.slice(oldPath.length)}`
						: undefined,
				}) ?? source,
			);
			await this.refreshHrLinkCache(document);
		}
	}

	private hasDirtyDocument(path: string): boolean {
		let dirty = false;
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view instanceof HrTextFileView && leaf.view.file?.path === path) {
				dirty = dirty || leaf.view.hasUnsavedChanges();
			}
		});
		return dirty;
	}

	private remapNoteExpansion(oldPath: string, newPath: string): void {
		const remapKey = (key: string): string => {
			const rowKey = key.startsWith("[");
			const jsonStart = rowKey ? 0 : key.indexOf(":[") + 1;
			if (!rowKey && jsonStart <= 0) {
				return key;
			}
			try {
				const parsed: unknown = JSON.parse(key.slice(jsonStart));
				if (!isUnknownArray(parsed)) {
					return key;
				}
				const segments = parsed.map((segment) => {
					if (
						typeof segment !== "string" ||
						(!segment.startsWith("n:") && !segment.startsWith("f:"))
					) {
						return segment;
					}
					const path = segment.slice(2);
					return isPathWithin(path, oldPath)
						? `${segment.slice(0, 2)}${newPath}${path.slice(oldPath.length)}`
						: segment;
				});
				return `${key.slice(0, jsonStart)}${JSON.stringify(segments)}`;
			} catch {
				return key;
			}
		};
		for (const state of Object.values(this.expansion)) {
			state.rows = state.rows.map(remapKey);
			state.columns = state.columns.map(remapKey);
		}
		void this.persistData();
	}
}
