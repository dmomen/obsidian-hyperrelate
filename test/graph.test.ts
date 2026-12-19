import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { App, CachedMetadata, LinkCache, TAbstractFile } from "obsidian";
import { TFile, TFolder } from "obsidian";
import { VaultGraphStore } from "../src/graph";
import type { GraphChange, HyperRelateSettings } from "../src/model";
import { DEFAULT_SETTINGS } from "../src/settings";

type EventCallback = (...args: never[]) => void;
interface FakeEventRef {
	dispose: () => void;
}

class FakeEventHub {
	private readonly callbacks = new Map<string, Set<EventCallback>>();

	on(name: string, callback: EventCallback): FakeEventRef {
		const callbacks = this.callbacks.get(name) ?? new Set<EventCallback>();
		callbacks.add(callback);
		this.callbacks.set(name, callbacks);
		return { dispose: () => callbacks.delete(callback) };
	}

	offref(reference: FakeEventRef): void {
		reference.dispose();
	}

	trigger(name: string, ...args: Array<unknown>): void {
		for (const callback of this.callbacks.get(name) ?? []) {
			(callback as (...values: Array<unknown>) => void)(...args);
		}
	}

	listenerCount(): number {
		return [...this.callbacks.values()].reduce((count, callbacks) => count + callbacks.size, 0);
	}

	clear(): void {
		this.callbacks.clear();
	}
}

const parentPath = (path: string): string => {
	const separator = path.lastIndexOf("/");
	return separator < 0 ? "/" : path.slice(0, separator) || "/";
};

const makeFolder = (path: string): TFolder =>
	new (TFolder as unknown as new (folderPath: string) => TFolder)(path);

const makeFile = (path: string): TFile =>
	new (TFile as unknown as new (filePath: string) => TFile)(path);

const retargetLinks = <TReference extends { link: string; original: string }>(
	references: Array<TReference> | undefined,
	oldLinkpaths: ReadonlySet<string>,
	newPath: string,
): Array<TReference> | undefined => references?.map((reference) => oldLinkpaths.has(reference.link)
	? { ...reference, link: newPath, original: `[[${newPath}]]` }
	: reference);

class FakeVault {
	readonly events = new FakeEventHub();
	readonly loaded = new Map<string, TAbstractFile>();
	loadedCalls = 0;

	constructor() {
		this.addFolder("/");
	}

	on(name: string, callback: EventCallback): FakeEventRef {
		return this.events.on(name, callback);
	}

	offref(reference: FakeEventRef): void {
		this.events.offref(reference);
	}

	getAllLoadedFiles(): Array<TAbstractFile> {
		this.loadedCalls += 1;
		return [...this.loaded.values()];
	}

	getMarkdownFiles(): Array<TFile> {
		return [...this.loaded.values()].filter((file): file is TFile => file instanceof TFile && file.extension === "md");
	}

	getAbstractFileByPath(path: string): TAbstractFile | null {
		return this.loaded.get(path) ?? null;
	}

	getRoot(): TFolder {
		const root = this.loaded.get("/");
		if (!(root instanceof TFolder)) {
			throw new Error("Missing fixture root.");
		}
		return root;
	}

	addFolder(path: string): TFolder {
		const existing = this.loaded.get(path);
		if (existing instanceof TFolder) {
			return existing;
		}
		const folder = makeFolder(path);
		this.loaded.set(path, folder);
		if (path !== "/") {
			const parent = this.addFolder(parentPath(path));
			folder.parent = parent;
			parent.children.push(folder);
		}
		return folder;
	}

	addFile(path: string): TFile {
		const file = makeFile(path);
		const parent = this.addFolder(parentPath(path));
		file.parent = parent;
		parent.children.push(file);
		this.loaded.set(path, file);
		return file;
	}

	createFolder(path: string): TFolder {
		const folder = this.addFolder(path);
		this.events.trigger("create", folder);
		return folder;
	}

	createNote(path: string, cache: CachedMetadata = {}): TFile {
		const file = this.addFile(path);
		metadata.caches.set(path, cache);
		this.events.trigger("create", file);
		return file;
	}

	deleteNote(path: string): void {
		const file = this.loaded.get(path);
		if (!(file instanceof TFile)) {
			throw new Error(`Missing fixture note: ${path}`);
		}
		this.detach(file);
		this.loaded.delete(path);
		this.events.trigger("delete", file);
	}

	deleteFolder(path: string): void {
		const folder = this.loaded.get(path);
		if (!(folder instanceof TFolder)) {
			throw new Error(`Missing fixture folder: ${path}`);
		}
		for (const [loadedPath] of this.loaded) {
			if (loadedPath === path || loadedPath.startsWith(`${path}/`)) {
				this.loaded.delete(loadedPath);
			}
		}
		this.detach(folder);
		this.events.trigger("delete", folder);
	}

	renameNote(oldPath: string, newPath: string, cache?: CachedMetadata): TFile {
		const previous = this.loaded.get(oldPath);
		if (!(previous instanceof TFile)) {
			throw new Error(`Missing fixture note: ${oldPath}`);
		}
		this.detach(previous);
		this.loaded.delete(oldPath);
		const previousCache = metadata.caches.get(oldPath) ?? {};
		const file = this.addFile(newPath);
		metadata.caches.delete(oldPath);
		metadata.caches.set(newPath, cache ?? previousCache);
		const oldLinkpaths = new Set([oldPath, oldPath.replace(/\.md$/, "")]);
		for (const cached of metadata.caches.values()) {
			cached.links = retargetLinks(cached.links, oldLinkpaths, newPath);
			cached.embeds = retargetLinks(cached.embeds, oldLinkpaths, newPath);
			cached.frontmatterLinks = retargetLinks(cached.frontmatterLinks, oldLinkpaths, newPath);
		}
		this.events.trigger("rename", file, oldPath);
		return file;
	}

	renameFolder(oldPath: string, newPath: string): TFolder {
		const previous = this.loaded.get(oldPath);
		if (!(previous instanceof TFolder)) {
			throw new Error(`Missing fixture folder: ${oldPath}`);
		}
		const moved = [...this.loaded.entries()].filter(([path]) => path === oldPath || path.startsWith(`${oldPath}/`));
		for (const [path] of moved) {
			this.loaded.delete(path);
		}
		for (const [path, item] of moved) {
			const nextPath = `${newPath}${path.slice(oldPath.length)}`;
			if (item instanceof TFolder) {
				this.addFolder(nextPath);
			} else if (item instanceof TFile) {
				this.addFile(nextPath);
				metadata.caches.set(nextPath, metadata.caches.get(path) ?? {});
				metadata.caches.delete(path);
			}
		}
		const folder = this.getAbstractFileByPath(newPath);
		if (!(folder instanceof TFolder)) {
			throw new Error(`Missing renamed folder: ${newPath}`);
		}
		this.events.trigger("rename", folder, oldPath);
		return folder;
	}

	private detach(file: TAbstractFile): void {
		if (file.parent) {
			file.parent.children = file.parent.children.filter((child) => child !== file);
		}
	}
}

class FakeMetadataCache {
	readonly events = new FakeEventHub();
	readonly caches = new Map<string, CachedMetadata>();
	readonly failures = new Set<string>();

	on(name: string, callback: EventCallback): FakeEventRef {
		return this.events.on(name, callback);
	}

	offref(reference: FakeEventRef): void {
		this.events.offref(reference);
	}

	getFileCache(file: TFile): CachedMetadata | null {
		if (this.failures.has(file.path)) {
			throw new Error(`Metadata unavailable for ${file.path}.`);
		}
		return this.caches.get(file.path) ?? null;
	}

	getFirstLinkpathDest(linkpath: string, sourcePath: string): TFile | null {
		const clean = linkpath.split("#")[0] ?? linkpath;
		const candidates = [
			clean,
			`${clean}.md`,
			`${parentPath(sourcePath)}/${clean}`.replace(/^\//, ""),
			`${parentPath(sourcePath)}/${clean}.md`.replace(/^\//, ""),
		];
		for (const candidate of candidates) {
			const file = vault.loaded.get(candidate);
			if (file instanceof TFile) {
				return file;
			}
		}
		const matches = vault.getMarkdownFiles().filter((file) => file.basename === clean || file.path === `${clean}.md`);
		return matches[0] ?? null;
	}

	changed(file: TFile, cache: CachedMetadata): void {
		this.caches.set(file.path, cache);
		this.events.trigger("changed", file, "", cache);
	}

	resolve(file: TFile): void {
		this.events.trigger("resolve", file);
	}

	resolved(): void {
		this.events.trigger("resolved");
	}
}

const vault = new FakeVault();
const metadata = new FakeMetadataCache();
let store: VaultGraphStore;
let settings: HyperRelateSettings;

const link = (target: string, offset = 0): LinkCache => ({
	link: target,
	original: `[[${target}]]`,
	position: {
		start: { line: 0, col: offset, offset },
		end: { line: 0, col: offset + target.length + 4, offset: offset + target.length + 4 },
	},
});

const frontmatterLinks = (targets: Array<string>): CachedMetadata["frontmatterLinks"] =>
	targets.map((target, index) => ({
		key: `related.${index}`,
		link: target,
		original: `[[${target}]]`,
	}));

const resetFixtures = (): void => {
	vault.loaded.clear();
	vault.loadedCalls = 0;
	vault.events.clear();
	metadata.caches.clear();
	metadata.events.clear();
	metadata.failures.clear();
	vault.addFolder("/");
};

const rebuild = async (): Promise<void> => {
	const pending = store.rebuild();
	await vi.runAllTimersAsync();
	await pending;
};

const publish = async (): Promise<void> => {
	await vi.advanceTimersByTimeAsync(1);
};

beforeEach(() => {
	vi.stubGlobal("window", globalThis);
	vi.useFakeTimers();
	resetFixtures();
	settings = { ...DEFAULT_SETTINGS, indexUpdateBatchWindow: 0 };
	store = new VaultGraphStore({ vault, metadataCache: metadata } as unknown as App, () => settings);
	store.start();
});

afterEach(() => {
	store.stop();
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("VaultGraphStore initial indexing", () => {
	it("builds notes, folders, native values, links, and unresolved references from cached metadata", async () => {
		vault.addFolder("People/Researchers");
		vault.addFile("People/Researchers/Ada.md");
		vault.addFile("Projects/Engine.md");
		vault.addFile("People/Researchers/image.png");
		metadata.caches.set("People/Researchers/Ada.md", {
			frontmatter: { status: "active", tags: ["person"] },
			frontmatterLinks: frontmatterLinks(["Projects/Engine.md", "Missing"]),
			links: [link("Projects/Engine.md", 20)],
		});
		await rebuild();
		const snapshot = store.read();
		expect(snapshot.ready).toBe(true);
		expect(snapshot.noteCount).toBe(2);
		expect(snapshot.linkCount).toBe(1);
		expect(snapshot.note("People/Researchers/Ada.md")?.frontmatter.status).toBe("active");
		expect(snapshot.note("People/Researchers/Ada.md")?.tags).toEqual(["#person"]);
		expect(snapshot.folder("People/Researchers")?.name).toBe("Researchers");
		expect(snapshot.outgoing("People/Researchers/Ada.md").map((item) => item.path)).toEqual(["Projects/Engine.md"]);
		expect(snapshot.incoming("Projects/Engine.md").map((item) => item.sourcePath)).toEqual(["People/Researchers/Ada.md"]);
		expect(snapshot.unresolved("People/Researchers/Ada.md").map((item) => item.linkpath)).toEqual(["Missing"]);
	});
});

describe("VaultGraphStore incremental events", () => {
	it("updates one note and both adjacency directions without a full rebuild", async () => {
		vault.addFile("A.md");
		vault.addFile("B.md");
		vault.addFile("C.md");
		metadata.caches.set("A.md", { links: [link("B.md")] });
		await rebuild();
		const changes: Array<GraphChange> = [];
		store.subscribe((change) => changes.push(change));
		const loadedCalls = vault.loadedCalls;
		const file = vault.getAbstractFileByPath("A.md");
		if (!(file instanceof TFile)) {
			throw new Error("Missing A.md");
		}
		metadata.changed(file, { links: [link("C.md")] });
		await publish();
		expect(store.read().outgoing("A.md").map((item) => item.path)).toEqual(["C.md"]);
		expect(store.read().incoming("B.md")).toEqual([]);
		expect(store.read().incoming("C.md").map((item) => item.sourcePath)).toEqual(["A.md"]);
		expect(vault.loadedCalls).toBe(loadedCalls);
		expect(changes[changes.length - 1]?.rebuild).toBe(false);
	});

	it("reconciles a renamed note and refreshes its cache when metadata resolves", async () => {
		vault.addFile("People/Ada.md");
		vault.addFile("Source.md");
		vault.addFile("Target.md");
		metadata.caches.set("People/Ada.md", { links: [link("Target.md")] });
		metadata.caches.set("Source.md", { links: [link("People/Ada.md")] });
		await rebuild();
		const moved = vault.renameNote("People/Ada.md", "Team/Grace.md", {});
		await publish();
		expect(store.read().note("People/Ada.md")).toBeUndefined();
		expect(store.read().note("Team/Grace.md")?.name).toBe("Grace");
		expect(store.read().outgoing("Source.md").map((item) => item.path)).toEqual(["Team/Grace.md"]);
		metadata.caches.set("Team/Grace.md", { links: [link("Target.md")] });
		metadata.resolve(moved);
		await publish();
		expect(store.read().outgoing("Team/Grace.md").map((item) => item.path)).toEqual(["Target.md"]);
	});

	it("reconciles pending renames on the batch resolved event", async () => {
		vault.addFile("Old.md");
		metadata.caches.set("Old.md", {});
		await rebuild();
		const moved = vault.renameNote("Old.md", "New.md", {});
		metadata.caches.set("New.md", { links: [link("Other.md")] });
		vault.addFile("Other.md");
		metadata.resolved();
		await publish();
		expect(moved.path).toBe("New.md");
		expect(store.read().outgoing("New.md").map((item) => item.path)).toEqual(["Other.md"]);
	});

	it("adds an empty folder incrementally", async () => {
		await rebuild();
		const loadedCalls = vault.loadedCalls;
		vault.createFolder("Empty/Nested");
		await publish();
		expect(store.read().folder("Empty/Nested")?.path).toBe("Empty/Nested");
		expect(store.read().children("Empty").map((entry) => entry.path)).toEqual(["Empty/Nested"]);
		expect(vault.loadedCalls).toBe(loadedCalls);
	});

	it("uses previous incoming metadata when a destination is deleted", async () => {
		vault.addFile("A.md");
		vault.addFile("B.md");
		metadata.caches.set("A.md", { links: [link("B.md")] });
		metadata.caches.set("B.md", { frontmatter: { retained: "previous cache" } });
		await rebuild();
		vault.deleteNote("B.md");
		await publish();
		expect(store.read().note("B.md")).toBeUndefined();
		expect(store.read().incoming("B.md")).toEqual([]);
		expect(store.read().unresolved("A.md").map((item) => item.linkpath)).toEqual(["B.md"]);
	});

	it("rebuilds coherently after folder rename and deletion", async () => {
		vault.addFile("Tree/Branch/A.md");
		metadata.caches.set("Tree/Branch/A.md", {});
		await rebuild();
		vault.renameFolder("Tree", "Moved");
		await vi.runAllTimersAsync();
		expect(store.read().note("Moved/Branch/A.md")?.path).toBe("Moved/Branch/A.md");
		expect(store.read().note("Tree/Branch/A.md")).toBeUndefined();
		vault.deleteFolder("Moved");
		await vi.runAllTimersAsync();
		expect(store.read().noteCount).toBe(0);
		expect(store.read().folder("Moved")).toBeUndefined();
		expect(store.read().children("/").some((entry) => entry.path === "Moved")).toBe(false);
	});
});

describe("VaultGraphStore unresolved transitions", () => {
	it("resolves a missing destination on create and restores the diagnostic on delete", async () => {
		vault.addFile("A.md");
		metadata.caches.set("A.md", { links: [link("Missing.md")] });
		await rebuild();
		expect(store.read().unresolved("A.md")).toHaveLength(1);
		vault.createNote("Missing.md");
		await publish();
		expect(store.read().unresolved("A.md")).toEqual([]);
		expect(store.read().outgoing("A.md").map((item) => item.path)).toEqual(["Missing.md"]);
		vault.deleteNote("Missing.md");
		await publish();
		expect(store.read().unresolved("A.md").map((item) => item.linkpath)).toEqual(["Missing.md"]);
	});

	it("retargets unresolved sources after a destination move", async () => {
		vault.addFile("A.md");
		vault.addFile("Old.md");
		metadata.caches.set("A.md", { links: [link("Old.md")] });
		metadata.caches.set("Old.md", {});
		await rebuild();
		vault.renameNote("Old.md", "New.md", {});
		await publish();
		expect(store.read().outgoing("A.md").map((item) => item.path)).toEqual(["New.md"]);
		expect(store.read().unresolved("A.md")).toEqual([]);
	});
});

describe("VaultGraphStore scale, ordering, and failures", () => {
	it("indexes a high-degree note and keeps deterministic folder-first children", async () => {
		vault.addFile("Hub.md");
		vault.addFile("Root/Z.md");
		vault.addFile("Root/A.md");
		vault.addFolder("Root/Folder");
		for (let index = 0; index < 300; index += 1) {
			const path = `Sources/Note ${String(index).padStart(3, "0")}.md`;
			vault.addFile(path);
			metadata.caches.set(path, { links: [link("Hub.md")] });
		}
		await rebuild();
		expect(store.read().incoming("Hub.md")).toHaveLength(300);
		expect(store.read().children("Root").map((entry) => `${entry.kind}:${entry.name}`)).toEqual([
			"folder:Folder",
			"note:A",
			"note:Z",
		]);
	});

	it("publishes an index failure and retries coherently after a later file event", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		vault.addFile("A.md");
		metadata.failures.add("A.md");
		await rebuild();
		expect(store.read().ready).toBe(false);
		expect(store.read().error).toContain("Metadata unavailable");
		metadata.failures.clear();
		metadata.caches.set("A.md", {});
		vault.createNote("B.md");
		await vi.runAllTimersAsync();
		expect(store.read().ready).toBe(true);
		expect(store.read().error).toBeUndefined();
		expect(store.read().noteCount).toBe(2);
	});

	it("unsubscribes listeners and Obsidian events on stop", () => {
		const vaultListeners = vault.events.listenerCount();
		const metadataListeners = metadata.events.listenerCount();
		store.stop();
		expect(vault.events.listenerCount()).toBe(vaultListeners - 3);
		expect(metadata.events.listenerCount()).toBe(metadataListeners - 3);
	});
});
