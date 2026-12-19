import { matchesCandidate } from "../src/filters";
import type {
	CandidateFilter,
	FolderRecord,
	GraphSnapshot,
	HierarchyEntry,
	LinkedNote,
	NoteRecord,
	StoredLinkReference,
	UnresolvedLink,
} from "../src/model";

export interface NoteFixture {
	path: string;
	name?: string;
	folder?: string;
	extension?: string;
	ctime?: number;
	mtime?: number;
	size?: number;
	tags?: ReadonlyArray<string>;
	frontmatter?: Readonly<Record<string, unknown>>;
}

export interface LinkFixture {
	source: string;
	target: string;
	original?: string;
	linkpath?: string;
	frontmatterKey?: string;
	position?: number;
}

export interface UnresolvedFixture {
	source: string;
	linkpath: string;
	frontmatterKey?: string;
}

export interface GraphFixtureInput {
	revision?: number;
	notes: Array<string | NoteFixture>;
	folders?: Array<string>;
	links?: Array<LinkFixture>;
	unresolved?: Array<UnresolvedFixture>;
}

const noteFromFixture = (fixture: string | NoteFixture): NoteRecord => {
	const value = typeof fixture === "string" ? { path: fixture } : fixture;
	const filename = value.path.split("/").pop() ?? value.path;
	const folder = value.folder ?? value.path.split("/").slice(0, -1).join("/");
	return {
		path: value.path,
		name: value.name ?? filename.replace(/\.md$/, ""),
		folder,
		extension: value.extension ?? "md",
		ctime: value.ctime ?? 0,
		mtime: value.mtime ?? 0,
		size: value.size ?? 0,
		tags: value.tags ?? [],
		frontmatter: value.frontmatter ?? {},
	};
};

const reference = (
	source: string,
	linkpath: string,
	original?: string,
	frontmatterKey?: string,
	position?: number,
): StoredLinkReference => ({
	sourcePath: source,
	original: original ?? `[[${linkpath}]]`,
	linkpath,
	frontmatterKey,
	position,
});

const parentFolderPath = (path: string): string => {
	const separator = path.lastIndexOf("/");
	return separator < 0 ? "/" : path.slice(0, separator) || "/";
};

const compareHierarchyEntries = (left: HierarchyEntry, right: HierarchyEntry): number => {
	if (left.kind !== right.kind) {
		return left.kind === "folder" ? -1 : 1;
	}
	return left.name.localeCompare(right.name) || left.path.localeCompare(right.path);
};

export class GraphFixture implements GraphSnapshot {
	readonly ready = true;
	readonly revision: number;
	readonly linkCount: number;
	private readonly noteRecords = new Map<string, NoteRecord>();
	private readonly folderRecords = new Map<string, FolderRecord>();
	private readonly folderChildren = new Map<string, Array<HierarchyEntry>>();
	private readonly outgoingLinks = new Map<string, Array<LinkedNote>>();
	private readonly incomingLinks = new Map<string, Array<LinkedNote>>();
	private readonly unresolvedLinks = new Map<string, Array<UnresolvedLink>>();

	constructor(input: GraphFixtureInput) {
		this.revision = input.revision ?? 1;
		this.ensureFolder("/");
		for (const path of input.folders ?? []) {
			this.ensureFolder(path);
		}
		for (const fixture of input.notes) {
			const note = noteFromFixture(fixture);
			this.noteRecords.set(note.path, note);
			this.ensureFolder(parentFolderPath(note.path));
		}
		for (const folder of this.folderRecords.values()) {
			if (folder.path !== "/") {
				this.addChild(parentFolderPath(folder.path), { kind: "folder", ...folder });
			}
		}
		for (const note of this.noteRecords.values()) {
			this.addChild(parentFolderPath(note.path), { kind: "note", path: note.path, name: note.name });
		}
		for (const [path, children] of this.folderChildren) {
			this.folderChildren.set(path, children.sort(compareHierarchyEntries));
		}
		for (const link of input.links ?? []) {
			const linked: LinkedNote = {
				...reference(
					link.source,
					link.linkpath ?? link.target,
					link.original,
					link.frontmatterKey,
					link.position,
				),
				path: link.target,
			};
			const outgoing = this.outgoingLinks.get(link.source) ?? [];
			outgoing.push(linked);
			this.outgoingLinks.set(link.source, outgoing);
			const incoming = this.incomingLinks.get(link.target) ?? [];
			incoming.push(linked);
			this.incomingLinks.set(link.target, incoming);
		}
		this.linkCount = input.links?.length ?? 0;
		for (const unresolved of input.unresolved ?? []) {
			const entries = this.unresolvedLinks.get(unresolved.source) ?? [];
			entries.push(reference(
				unresolved.source,
				unresolved.linkpath,
				undefined,
				unresolved.frontmatterKey,
			));
			this.unresolvedLinks.set(unresolved.source, entries);
		}
	}

	get noteCount(): number {
		return this.noteRecords.size;
	}

	note(path: string): NoteRecord | undefined {
		return this.noteRecords.get(path);
	}

	notes(): ReadonlyArray<NoteRecord> {
		return [...this.noteRecords.values()];
	}

	folder(path: string): FolderRecord | undefined {
		return this.folderRecords.get(path);
	}

	children(folderPath: string): ReadonlyArray<HierarchyEntry> {
		return this.folderChildren.get(folderPath) ?? [];
	}

	outgoing(path: string): ReadonlyArray<LinkedNote> {
		return this.outgoingLinks.get(path) ?? [];
	}

	incoming(path: string): ReadonlyArray<LinkedNote> {
		return this.incomingLinks.get(path) ?? [];
	}

	unresolved(path: string): ReadonlyArray<UnresolvedLink> {
		return this.unresolvedLinks.get(path) ?? [];
	}

	select(filter?: CandidateFilter): ReadonlyArray<NoteRecord> {
		return this.notes().filter((note) => matchesCandidate(note, filter, this));
	}

	private ensureFolder(path: string): void {
		if (this.folderRecords.has(path)) {
			return;
		}
		const name = path === "/" ? "/" : path.split("/").pop() ?? path;
		this.folderRecords.set(path, { path, name });
		if (path !== "/") {
			this.ensureFolder(parentFolderPath(path));
		}
	}

	private addChild(parentPath: string, entry: HierarchyEntry): void {
		const children = this.folderChildren.get(parentPath) ?? [];
		children.push(entry);
		this.folderChildren.set(parentPath, children);
	}
}
