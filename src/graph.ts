import {
	App,
	CachedMetadata,
	EventRef,
	FrontmatterLinkCache,
	getAllTags,
	LinkCache,
	normalizePath,
	TAbstractFile,
	TFile,
	TFolder,
} from "obsidian";
import { matchesCandidate } from "./filters";
import type {
	CandidateFilter,
	FolderRecord,
	GraphChange,
	GraphSnapshot,
	HierarchyEntry,
	HyperRelateSettings,
	LinkedNote,
	NoteRecord,
	StoredLinkReference,
	UnresolvedLink,
} from "./model";

const EMPTY_LINKS: ReadonlyArray<LinkedNote> = Object.freeze([]);
const EMPTY_CHILDREN: ReadonlyArray<HierarchyEntry> = Object.freeze([]);
const EMPTY_UNRESOLVED: ReadonlyArray<UnresolvedLink> = Object.freeze([]);
const EMPTY_NOTES: ReadonlyArray<NoteRecord> = Object.freeze([]);

type Adjacency = Map<string, ReadonlyArray<LinkedNote>>;
type UnresolvedIndex = Map<string, ReadonlyArray<UnresolvedLink>>;
type FolderChildrenIndex = Map<string, ReadonlyArray<HierarchyEntry>>;

class ImmutableGraphSnapshot implements GraphSnapshot {
	constructor(
		readonly revision: number,
		readonly ready: boolean,
		private readonly noteRecords: ReadonlyMap<string, NoteRecord>,
		private readonly outgoingLinks: ReadonlyMap<string, ReadonlyArray<LinkedNote>>,
		private readonly incomingLinks: ReadonlyMap<string, ReadonlyArray<LinkedNote>>,
		private readonly folderRecords: ReadonlyMap<string, FolderRecord>,
		private readonly folderChildren: FolderChildrenIndex,
		private readonly unresolvedLinks: ReadonlyMap<string, ReadonlyArray<UnresolvedLink>>,
		readonly linkCount: number,
		readonly error?: string,
	) {}

	get noteCount(): number {
		return this.noteRecords.size;
	}

	note(path: string): NoteRecord | undefined {
		return this.noteRecords.get(path);
	}

	notes(): ReadonlyArray<NoteRecord> {
		return this.noteRecords.size ? [...this.noteRecords.values()] : EMPTY_NOTES;
	}

	folder(path: string): FolderRecord | undefined {
		return this.folderRecords.get(path);
	}

	children(folderPath: string): ReadonlyArray<HierarchyEntry> {
		return this.folderChildren.get(folderPath) ?? EMPTY_CHILDREN;
	}

	outgoing(path: string): ReadonlyArray<LinkedNote> {
		return this.outgoingLinks.get(path) ?? EMPTY_LINKS;
	}

	incoming(path: string): ReadonlyArray<LinkedNote> {
		return this.incomingLinks.get(path) ?? EMPTY_LINKS;
	}

	unresolved(path: string): ReadonlyArray<UnresolvedLink> {
		return this.unresolvedLinks.get(path) ?? EMPTY_UNRESOLVED;
	}

	select(filter?: CandidateFilter): ReadonlyArray<NoteRecord> {
		if (!filter) {
			return this.notes();
		}
		return this.notes().filter((note) => matchesCandidate(note, filter, this));
	}
}

const emptySnapshot = (): GraphSnapshot =>
	new ImmutableGraphSnapshot(0, false, new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), 0);

const isMarkdownFile = (file: TAbstractFile | null | undefined): file is TFile =>
	file instanceof TFile && file.extension === "md";

const copyFrontmatter = (cache: CachedMetadata): Readonly<Record<string, unknown>> => {
	if (!cache.frontmatter) {
		return Object.freeze({});
	}
	return Object.freeze({ ...cache.frontmatter });
};

const noteRecord = (file: TFile, cache: CachedMetadata): NoteRecord => ({
	path: file.path,
	name: file.basename,
	folder: file.parent?.path === "/" ? "" : file.parent?.path ?? "",
	extension: file.extension,
	ctime: file.stat.ctime,
	mtime: file.stat.mtime,
	size: file.stat.size,
	tags: Object.freeze([...(getAllTags(cache) ?? [])]),
	frontmatter: copyFrontmatter(cache),
});

const bodyReference = (file: TFile, reference: LinkCache): StoredLinkReference => ({
	sourcePath: file.path,
	original: reference.original,
	linkpath: reference.link,
	position: reference.position.start.offset,
});

const frontmatterProperty = (key: string): string =>
	key.split(".").filter((segment) => !/^\d+$/.test(segment)).join(".");

const frontmatterReference = (
	file: TFile,
	reference: FrontmatterLinkCache,
): StoredLinkReference => ({
	sourcePath: file.path,
	original: reference.original,
	linkpath: reference.link,
	frontmatterKey: frontmatterProperty(reference.key),
});

const removeSource = (links: ReadonlyArray<LinkedNote>, sourcePath: string): ReadonlyArray<LinkedNote> =>
	links.filter((link) => link.sourcePath !== sourcePath);

const parentFolderPath = (path: string): string => {
	const separator = path.lastIndexOf("/");
	return separator < 0 ? "/" : path.slice(0, separator) || "/";
};

const folderRecord = (folder: TFolder): FolderRecord => ({
	path: folder.path,
	name: folder.path === "/" ? "/" : folder.name,
});

const compareHierarchyEntries = (left: HierarchyEntry, right: HierarchyEntry): number => {
	if (left.kind !== right.kind) {
		return left.kind === "folder" ? -1 : 1;
	}
	return left.name.localeCompare(right.name) || left.path.localeCompare(right.path);
};

export class VaultGraphStore {
	private snapshot: GraphSnapshot = emptySnapshot();
	private readonly listeners = new Set<(change: GraphChange) => void>();
	private readonly disposers: Array<() => void> = [];
	private notes = new Map<string, NoteRecord>();
	private folders = new Map<string, FolderRecord>();
	private folderChildren: FolderChildrenIndex = new Map();
	private outgoingLinks: Adjacency = new Map();
	private incomingLinks: Adjacency = new Map();
	private unresolvedLinks: UnresolvedIndex = new Map();
	private changedPaths = new Set<string>();
	private publishTimer: number | undefined;
	private rebuildGeneration = 0;
	private rebuilding = false;
	private pendingDuringRebuild = new Set<string>();
	private pendingRenames = new Set<string>();
	private linkTotal = 0;
	private started = false;
	lastIndexDuration = 0;
	lastUpdateDuration = 0;

	constructor(
		private readonly app: App,
		private readonly getSettings: () => HyperRelateSettings,
	) {}

	read = (): GraphSnapshot => this.snapshot;

	subscribe = (listener: (change: GraphChange) => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	start(): void {
		if (this.started) {
			return;
		}
		this.started = true;
		const vaultRefs: Array<EventRef> = [
			this.app.vault.on("create", (file) => this.onCreate(file)),
			this.app.vault.on("delete", (file) => this.onDelete(file)),
			this.app.vault.on("rename", (file, oldPath) => this.onRename(file, oldPath)),
		];
		this.disposers.push(...vaultRefs.map((ref) => () => this.app.vault.offref(ref)));
		const metadataRef = this.app.metadataCache.on("changed", (file, _data, cache) => {
			if (!isMarkdownFile(file) || !this.inScope(file.path) || this.rebuilding) {
				if (this.rebuilding && isMarkdownFile(file)) {
					this.pendingDuringRebuild.add(file.path);
				}
				return;
			}
			const started = performance.now();
			this.applyFile(file, cache, this.changedPaths);
			this.lastUpdateDuration = performance.now() - started;
			this.schedulePublish(false);
		});
		this.disposers.push(() => this.app.metadataCache.offref(metadataRef));
		const resolveRef = this.app.metadataCache.on("resolve", (file) => {
			if (!this.pendingRenames.delete(file.path) || this.rebuilding || !isMarkdownFile(file) || !this.inScope(file.path)) {
				return;
			}
			this.reprocessFiles([file.path]);
			this.schedulePublish(false);
		});
		const resolvedRef = this.app.metadataCache.on("resolved", () => {
			if (!this.pendingRenames.size || this.rebuilding) {
				return;
			}
			const paths = [...this.pendingRenames];
			this.pendingRenames.clear();
			this.reprocessFiles(paths);
			this.schedulePublish(false);
		});
		this.disposers.push(
			() => this.app.metadataCache.offref(resolveRef),
			() => this.app.metadataCache.offref(resolvedRef),
		);
	}

	stop(): void {
		this.started = false;
		this.rebuildGeneration += 1;
		this.pendingRenames.clear();
		if (this.publishTimer !== undefined) {
			window.clearTimeout(this.publishTimer);
		}
		for (const dispose of this.disposers.splice(0)) {
			dispose();
		}
		this.listeners.clear();
	}

	async reconcile(paths: Array<string>): Promise<void> {
		if (this.rebuilding) {
			await this.rebuild();
		}
		if (this.snapshot.error) {
			throw new Error(`Cannot reconcile note writes: ${this.snapshot.error}.`);
		}
		this.reprocessFiles(new Set(paths));
		this.reprocessUnresolved();
		this.publish(false);
	}

	async rebuild(): Promise<void> {
		const generation = ++this.rebuildGeneration;
		this.rebuilding = true;
		this.pendingDuringRebuild.clear();
		this.resetIndexes();
		this.snapshot = this.makeSnapshot(false);
		this.emit(true);
		const started = performance.now();
		try {
			for (const file of this.app.vault.getAllLoadedFiles()) {
				if (file instanceof TFolder && this.inScope(file.path)) {
					this.addFolder(file, this.changedPaths);
				}
			}
			const files = this.app.vault.getMarkdownFiles().filter((file) => this.inScope(file.path));
			for (let index = 0; index < files.length; index += 1) {
				if (generation !== this.rebuildGeneration) {
					return;
				}
				const file = files[index];
				if (file && this.app.vault.getAbstractFileByPath(file.path) === file) {
					this.applyFile(file, this.app.metadataCache.getFileCache(file) ?? {}, this.changedPaths);
				}
				if (index > 0 && index % 250 === 0) {
					await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
				}
			}
			for (const path of this.pendingDuringRebuild) {
				const file = this.app.vault.getAbstractFileByPath(path);
				if (file instanceof TFolder && this.inScope(path)) {
					this.addFolder(file, this.changedPaths);
				} else if (isMarkdownFile(file) && this.inScope(path)) {
					this.applyFile(file, this.app.metadataCache.getFileCache(file) ?? {}, this.changedPaths);
				}
			}
			if (generation !== this.rebuildGeneration) {
				return;
			}
			this.rebuilding = false;
			this.pendingRenames.clear();
			this.lastIndexDuration = performance.now() - started;
			this.publish(true);
		} catch (error) {
			if (generation !== this.rebuildGeneration) {
				return;
			}
			this.rebuilding = false;
			const message = error instanceof Error ? error.message : String(error);
			console.error("HyperRelate index build failed", error);
			this.snapshot = this.makeSnapshot(false, message);
			this.emit(true);
		}
	}

	private resetIndexes(): void {
		this.notes = new Map();
		this.folders = new Map();
		this.folderChildren = new Map();
		this.outgoingLinks = new Map();
		this.incomingLinks = new Map();
		this.unresolvedLinks = new Map();
		this.linkTotal = 0;
		this.changedPaths.clear();
	}

	private inScope(path: string): boolean {
		const settings = this.getSettings();
		const matchesFolder = (folder: string): boolean => {
			const normalized = normalizePath(folder.trim()).replace(/^\/+|\/+$/g, "");
			return normalized.length === 0 || path === normalized || path.startsWith(`${normalized}/`);
		};
		const included = settings.includedFolders.length === 0 || settings.includedFolders.some(matchesFolder);
		return included && !settings.excludedFolders.some(matchesFolder);
	}

	private addFolder(folder: TFolder, affected: Set<string>): void {
		const record = folderRecord(folder);
		this.folders.set(record.path, record);
		if (record.path !== "/") {
			this.addHierarchyChild(parentFolderPath(record.path), { kind: "folder", ...record });
		}
		affected.add(record.path);
		affected.add(parentFolderPath(record.path));
	}

	private addHierarchyChild(parentPath: string, entry: HierarchyEntry): void {
		if (!this.inScope(parentPath)) {
			return;
		}
		const children = [
			...(this.folderChildren.get(parentPath) ?? [])
				.filter((child) => child.kind !== entry.kind || child.path !== entry.path),
			entry,
		].sort(compareHierarchyEntries);
		this.folderChildren.set(parentPath, Object.freeze(children));
	}

	private removeHierarchyChild(parentPath: string, kind: HierarchyEntry["kind"], path: string): void {
		const children = (this.folderChildren.get(parentPath) ?? [])
			.filter((entry) => entry.kind !== kind || entry.path !== path);
		if (children.length) {
			this.folderChildren.set(parentPath, Object.freeze(children));
		} else {
			this.folderChildren.delete(parentPath);
		}
	}

	private applyFile(file: TFile, cache: CachedMetadata, affected: Set<string>): void {
		this.removeSource(file.path, affected);
		const note = noteRecord(file, cache);
		this.notes.set(file.path, note);
		this.addHierarchyChild(parentFolderPath(file.path), { kind: "note", path: note.path, name: note.name });
		affected.add(file.path);
		affected.add(parentFolderPath(file.path));

		const settings = this.getSettings();
		const body = [
			...(settings.includeBodyLinks ? (cache.links ?? []).map((link) => bodyReference(file, link)) : []),
			...(settings.includeEmbeds ? (cache.embeds ?? []).map((link) => bodyReference(file, link)) : []),
		].sort((left, right) => (left.position ?? 0) - (right.position ?? 0));
		const frontmatter = settings.includeFrontmatterLinks
			? (cache.frontmatterLinks ?? [])
					.filter((link) => this.frontmatterPropertySelected(frontmatterProperty(link.key)))
					.map((link) => frontmatterReference(file, link))
			: [];
		const references = settings.frontmatterBeforeBody
			? [...frontmatter, ...body]
			: [...body, ...frontmatter];
		const outgoing: Array<LinkedNote> = [];
		const unresolved: Array<UnresolvedLink> = [];
		const destinations = new Set<string>();
		const missing = new Set<string>();
		for (const reference of references) {
			const destination = this.resolveReference(reference);
			if (destination === undefined) {
				if (!missing.has(reference.linkpath)) {
					missing.add(reference.linkpath);
					unresolved.push(reference);
				}
				continue;
			}
			if (destination === null || destinations.has(destination.path)) {
				continue;
			}
			if (!settings.includeDirectSelfLinks && destination.path === file.path) {
				continue;
			}
			destinations.add(destination.path);
			outgoing.push({ ...reference, path: destination.path });
		}
		if (outgoing.length) {
			this.outgoingLinks.set(file.path, Object.freeze(outgoing));
			this.linkTotal += outgoing.length;
		}
		if (unresolved.length) {
			this.unresolvedLinks.set(file.path, Object.freeze(unresolved));
		}
		for (const link of outgoing) {
			this.incomingLinks.set(link.path, Object.freeze([...this.incomingLinks.get(link.path) ?? [], link]));
			affected.add(link.path);
		}

	}

	private frontmatterPropertySelected(property: string): boolean {
		const settings = this.getSettings();
		const topLevelProperty = property.split(".")[0] ?? property;
		if (
			settings.excludedFrontmatterProperties.includes(property) ||
			settings.excludedFrontmatterProperties.includes(topLevelProperty)
		) {
			return false;
		}
		return (
			settings.includedFrontmatterProperties.length === 0 ||
			settings.includedFrontmatterProperties.includes(property) ||
			settings.includedFrontmatterProperties.includes(topLevelProperty)
		);
	}

	private resolveReference(reference: StoredLinkReference): TFile | null | undefined {
		const destination = this.app.metadataCache.getFirstLinkpathDest(
			reference.linkpath,
			reference.sourcePath,
		);
		if (destination === null) {
			return undefined;
		}
		if (!isMarkdownFile(destination) || !this.inScope(destination.path)) {
			return null;
		}
		return destination;
	}

	private removeSource(path: string, affected: Set<string>): void {
		const oldNote = this.notes.get(path);
		if (oldNote) {
			this.removeHierarchyChild(parentFolderPath(oldNote.path), "note", oldNote.path);
			affected.add(parentFolderPath(oldNote.path));
		}
		const oldOutgoing = this.outgoingLinks.get(path) ?? [];
		for (const link of oldOutgoing) {
			const incoming = this.incomingLinks.get(link.path);
			if (incoming) {
				const next = removeSource(incoming, path);
				if (next.length) {
					this.incomingLinks.set(link.path, Object.freeze(next));
				} else {
					this.incomingLinks.delete(link.path);
				}
				affected.add(link.path);
			}
		}
		this.linkTotal -= oldOutgoing.length;
		this.outgoingLinks.delete(path);
		this.unresolvedLinks.delete(path);
		this.notes.delete(path);
		affected.add(path);
	}

	private onCreate(file: TAbstractFile): void {
		if (!(file instanceof TFolder) && !isMarkdownFile(file)) {
			return;
		}
		if (!this.inScope(file.path)) {
			return;
		}
		if (this.rebuilding) {
			this.pendingDuringRebuild.add(file.path);
			return;
		}
		if (file instanceof TFolder) {
			this.addFolder(file, this.changedPaths);
			this.schedulePublish(false);
			return;
		}
		this.applyFile(file, this.app.metadataCache.getFileCache(file) ?? {}, this.changedPaths);
		this.reprocessUnresolved();
		this.schedulePublish(false);
	}

	private onDelete(file: TAbstractFile): void {
		if (file instanceof TFolder) {
			void this.rebuild();
			return;
		}
		if (!(file instanceof TFile) || !this.notes.has(file.path)) {
			return;
		}
		if (this.rebuilding) {
			this.pendingDuringRebuild.add(file.path);
			return;
		}
		const sources = (this.incomingLinks.get(file.path) ?? []).map((link) => link.sourcePath);
		this.removeSource(file.path, this.changedPaths);
		this.incomingLinks.delete(file.path);
		this.reprocessFiles([...sources, ...this.unresolvedLinks.keys()]);
		this.schedulePublish(false);
	}

	private onRename(file: TAbstractFile, oldPath: string): void {
		if (file instanceof TFolder) {
			void this.rebuild();
			return;
		}
		if (!(file instanceof TFile) || (!this.notes.has(oldPath) && !this.inScope(file.path))) {
			return;
		}
		this.pendingRenames.add(file.path);
		if (this.rebuilding) {
			this.pendingDuringRebuild.add(oldPath);
			this.pendingDuringRebuild.add(file.path);
			return;
		}
		const sources = (this.incomingLinks.get(oldPath) ?? []).map((link) => link.sourcePath);
		this.removeSource(oldPath, this.changedPaths);
		this.incomingLinks.delete(oldPath);
		if (isMarkdownFile(file) && this.inScope(file.path)) {
			this.applyFile(file, this.app.metadataCache.getFileCache(file) ?? {}, this.changedPaths);
		}
		this.reprocessFiles([...sources.filter((source) => source !== oldPath), ...this.unresolvedLinks.keys()]);
		this.schedulePublish(false);
	}

	private reprocessUnresolved(): void {
		this.reprocessFiles([...this.unresolvedLinks.keys()]);
	}

	private reprocessFiles(paths: Iterable<string>): void {
		for (const path of new Set(paths)) {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (isMarkdownFile(file) && this.inScope(path)) {
				this.applyFile(file, this.app.metadataCache.getFileCache(file) ?? {}, this.changedPaths);
			}
		}
	}

	private schedulePublish(rebuild: boolean): void {
		if (this.snapshot.error) {
			void this.rebuild();
			return;
		}
		if (this.publishTimer !== undefined) {
			window.clearTimeout(this.publishTimer);
		}
		this.publishTimer = window.setTimeout(() => {
			this.publishTimer = undefined;
			this.publish(rebuild);
		}, this.getSettings().indexUpdateBatchWindow);
	}

	private makeSnapshot(ready: boolean, error?: string): GraphSnapshot {
		return new ImmutableGraphSnapshot(
			this.snapshot.revision + 1,
			ready,
			new Map(this.notes),
			new Map(this.outgoingLinks),
			new Map(this.incomingLinks),
			new Map(this.folders),
			new Map(this.folderChildren),
			new Map(this.unresolvedLinks),
			this.linkTotal,
			error,
		);
	}

	private publish(rebuild: boolean): void {
		this.snapshot = this.makeSnapshot(true);
		this.emit(rebuild);
	}

	private emit(rebuild: boolean): void {
		const affectedPaths = new Set(this.changedPaths);
		this.changedPaths.clear();
		for (const listener of this.listeners) {
			listener({ revision: this.snapshot.revision, affectedPaths, rebuild });
		}
	}
}
