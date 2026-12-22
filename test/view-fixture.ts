import { createElement } from "react";
import { vi } from "vitest";
import type { App, TFile, TFolder } from "obsidian";
import { Component, TFile as ObsidianTFile, TFolder as ObsidianTFolder } from "obsidian";
import type { MatrixViewProps } from "../src/matrix-view";
import type { GraphSnapshot } from "../src/model";
import { DEFAULT_SETTINGS } from "../src/settings";
import { GraphFixture } from "./graph-fixture";
import type { GraphFixtureInput } from "./graph-fixture";
import { NoteWriter } from "../src/note-writer";
import type { NoteWriteHost } from "../src/note-writer";
import type { VaultGraphStore } from "../src/graph";

export const makeFile = (path: string): TFile =>
	new (ObsidianTFile as unknown as new (filePath: string) => TFile)(path);

export const makeFolder = (path: string): TFolder =>
	new (ObsidianTFolder as unknown as new (folderPath: string) => TFolder)(path);

export class TestGraphStore {
	private snapshot: GraphSnapshot;
	private readonly listeners = new Set<() => void>();

	constructor(private input: GraphFixtureInput) {
		this.snapshot = new GraphFixture(input);
	}

	read = (): GraphSnapshot => this.snapshot;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	update(patch: Partial<GraphFixtureInput> = {}): void {
		this.input = { ...this.input, ...patch, revision: this.snapshot.revision + 1 };
		this.snapshot = new GraphFixture(this.input);
		for (const listener of this.listeners) {
			listener();
		}
	}

	listenerCount(): number {
		return this.listeners.size;
	}
}

export const createViewFixture = (input: GraphFixtureInput = { notes: [] }) => {
	const graph = new TestGraphStore(input);
	const trashNote = vi.fn(async (_path: string): Promise<void> => undefined);
	const host: NoteWriteHost = {
		noteExists: () => false,
		newNoteFolder: () => "",
		createNote: vi.fn(async () => undefined),
		hasAllLinks: vi.fn(async () => true),
		processFrontMatter: vi.fn(async () => undefined),
		addLinks: vi.fn(async () => undefined),
		removeLinks: vi.fn(async () => undefined),
		renameNote: vi.fn(async () => undefined),
		trashNote,
		reconcile: vi.fn(async () => undefined),
	};
	const writer = new NoteWriter(host, [], async () => undefined);
	const openLinkText = vi.fn(async () => undefined);
	const trigger = vi.fn();
	const read = vi.fn(async () => "");
	const app = {
		workspace: { openLinkText, trigger },
		metadataCache: {
			getFirstLinkpathDest: () => null,
			fileToLinktext: (file: TFile) => file.path.replace(/\.md$/, ""),
		},
		vault: {
			getName: () => "view-fixture",
			getRoot: () => makeFolder("/"),
			getAbstractFileByPath: (path: string) => {
				if (graph.read().folder(path)) {
					return makeFolder(path);
				}
				return graph.read().note(path) ? makeFile(path) : null;
			},
			getMarkdownFiles: () => graph.read().notes().map((note) => makeFile(note.path)),
			read,
			cachedRead: vi.fn(async () => ""),
			create: vi.fn(async (path: string) => makeFile(path)),
		},
	} as unknown as App;
	return { app, graph, host, openLinkText, read, trashNote, trigger, writer };
};

export const matrixProps = (
	fixture: ReturnType<typeof createViewFixture>,
	overrides: Partial<MatrixViewProps> = {},
): MatrixViewProps => ({
	documentControls: createElement("span", null, "Document controls"),
	app: fixture.app,
	hoverParent: new Component(),
	document: {
		version: 2,
		type: "matrix",
		name: "View fixture",
		rows: { query: {} },
		columns: [{ key: "name", type: "file", property: "name" }],
	},
	documentPath: "Matrix.hr",
	graph: fixture.graph as unknown as VaultGraphStore,
	writer: fixture.writer,
	settings: {
		...DEFAULT_SETTINGS,
		deferredCellRendering: false,
		compactMarkdownPreviews: false,
		propertyChangeDebounce: 5000,
	},
	expansion: { rows: [], columns: [] },
	onExpansionChange: vi.fn(),
	onColumnWidthChange: vi.fn(),
	canEditDocument: true,
	onDocumentChange: vi.fn(),
	onRowsChange: vi.fn(),
	...overrides,
});
