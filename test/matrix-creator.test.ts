// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { TFolder } from "obsidian";
import type { App, Menu, TAbstractFile, TFile } from "obsidian";
import { createMatrix, registerMatrixCreation } from "../src/matrix-creator";
import type { MatrixCreationPlugin } from "../src/matrix-creator";
import { makeFile, makeFolder } from "./view-fixture";

interface CreatedMatrix {
	path: string;
	source: string;
	file: TFile;
}

type FileMenuCallback = (menu: Menu, file: TAbstractFile, source: string) => void;

const createHarness = () => {
	const root = makeFolder("/");
	const files = new Map<string, TAbstractFile>([["/", root]]);
	const created: Array<CreatedMatrix> = [];
	const openFile = vi.fn(async (_file: TFile): Promise<void> => undefined);
	const getLeaf = vi.fn(() => ({ openFile }));
	let fileMenuCallback: FileMenuCallback | undefined;
	const on = vi.fn((name: string, callback: FileMenuCallback): void => {
		if (name === "file-menu") {
			fileMenuCallback = callback;
		}
	});
	const app = {
		vault: {
			getRoot: () => root,
			getAbstractFileByPath: (path: string) => files.get(path) ?? null,
			create: vi.fn(async (path: string, source: string): Promise<TFile> => {
				const file = makeFile(path);
				const separator = path.lastIndexOf("/");
				const parent = files.get(separator < 0 ? "/" : path.slice(0, separator));
				file.parent = parent instanceof TFolder ? parent : root;
				files.set(path, file);
				created.push({ path, source, file });
				return file;
			}),
		},
		workspace: { getLeaf, on },
	} as unknown as App;
	const addFile = (path: string): TFile => {
		const file = makeFile(path);
		files.set(path, file);
		return file;
	};
	const addFolder = (path: string): TFolder => {
		const folder = makeFolder(path);
		folder.parent = root;
		files.set(path, folder);
		return folder;
	};
	const triggerFileMenu = (menu: Menu, file: TAbstractFile): void => {
		if (!fileMenuCallback) {
			throw new Error("The file-menu event was not registered.");
		}
		fileMenuCallback(menu, file, "file-explorer");
	};
	return { addFile, addFolder, app, created, getLeaf, openFile, root, triggerFileMenu };
};

interface MenuEntry {
	title: string;
	icon: string;
	handler?: () => void;
}

interface MenuItemControls {
	setTitle: (title: string) => MenuItemControls;
	setIcon: (icon: string) => MenuItemControls;
	onClick: (handler: () => void) => MenuItemControls;
}

const createMenu = () => {
	const entries: Array<MenuEntry> = [];
	const menu = {
		addItem: (callback: (item: MenuItemControls) => void): void => {
			const entry: MenuEntry = { title: "", icon: "" };
			const controls: MenuItemControls = {
				setTitle: (title) => {
					entry.title = title;
					return controls;
				},
				setIcon: (icon) => {
					entry.icon = icon;
					return controls;
				},
				onClick: (handler) => {
					entry.handler = handler;
					return controls;
				},
			};
			callback(controls);
			entries.push(entry);
		},
	};
	const activate = (index: number): void => {
		const handler = entries[index]?.handler;
		if (!handler) {
			throw new Error("The menu item has no click handler.");
		}
		handler();
	};
	return { activate, entries, menu: menu as unknown as Menu };
};

const submitMatrixName = (name: string): void => {
	const modal = document.body.querySelector<HTMLElement>("[aria-label='New matrix']");
	const input = modal?.querySelector<HTMLInputElement>("input");
	const createButton = [...(modal?.querySelectorAll<HTMLButtonElement>("button") ?? [])]
		.find((button) => button.textContent === "Create");
	if (!input || !createButton) {
		throw new Error("The New matrix modal did not render.");
	}
	input.value = name;
	input.dispatchEvent(new Event("input", { bubbles: true }));
	createButton.click();
};

const registerCreation = (harness: ReturnType<typeof createHarness>) => {
	let ribbonCallback: ((event: MouseEvent) => void) | undefined;
	const addRibbonIcon = vi.fn((_icon: string, _title: string, callback: (event: MouseEvent) => void) => {
		ribbonCallback = callback;
		return document.createElement("div");
	});
	const registerEvent = vi.fn();
	registerMatrixCreation({
		app: harness.app,
		addRibbonIcon,
		registerEvent,
	} as unknown as MatrixCreationPlugin);
	const clickRibbon = (): void => {
		if (!ribbonCallback) {
			throw new Error("The ribbon action was not registered.");
		}
		ribbonCallback(new MouseEvent("click"));
	};
	return { addRibbonIcon, clickRibbon, registerEvent };
};

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

describe("matrix creation", () => {
	it("creates a valid starter document in the selected folder and opens it", async () => {
		const harness = createHarness();
		const folder = harness.addFolder("Matrices");
		const file = await createMatrix(harness.app, folder, "Research.hr");
		expect(file.path).toBe("Matrices/Research.hr");
		expect(harness.created).toHaveLength(1);
		const creation = harness.created[0];
		if (!creation) {
			throw new Error("No matrix was created.");
		}
		expect(JSON.parse(creation.source)).toEqual({
			version: 2,
			type: "matrix",
			name: "Research",
			rows: { root: "/" },
			columns: [{ key: "name", type: "file", property: "name" }],
		});
		expect(harness.getLeaf).toHaveBeenCalledWith(false);
		expect(harness.openFile).toHaveBeenCalledWith(file);
	});

	it("uses a unique filename and keeps the document name in sync", async () => {
		const harness = createHarness();
		harness.addFile("Research.hr");
		harness.addFile("Research 1.hr");
		const file = await createMatrix(harness.app, harness.root, " Research ");
		expect(file.path).toBe("Research 2.hr");
		const source = harness.created[0]?.source;
		expect(source).toBeDefined();
		expect(JSON.parse(source ?? "{}").name).toBe("Research 2");
	});

	it.each(["", ".hr", ".", "..", "Bad/Name", "Bad\\Name"])(
		"rejects the invalid matrix name %j without creating a file",
		async (name) => {
			const harness = createHarness();
			await expect(createMatrix(harness.app, harness.root, name)).rejects.toThrow(
				"Enter a matrix name without path separators.",
			);
			expect(harness.created).toHaveLength(0);
		},
	);
});

describe("matrix creation entry points", () => {
	it("creates at the vault root from the ribbon action", async () => {
		const harness = createHarness();
		const { addRibbonIcon, clickRibbon, registerEvent } = registerCreation(harness);
		expect(addRibbonIcon).toHaveBeenCalledWith("network", "New matrix", expect.any(Function));
		expect(registerEvent).toHaveBeenCalledTimes(1);
		clickRibbon();
		submitMatrixName("Root atlas");
		await vi.waitFor(() => expect(harness.created).toHaveLength(1));
		expect(harness.created[0]?.path).toBe("Root atlas.hr");
		expect(harness.openFile).toHaveBeenCalledWith(harness.created[0]?.file);
	});

	it("adds New matrix for folders and files in the files tree", async () => {
		const harness = createHarness();
		registerCreation(harness);
		const folder = harness.addFolder("Research");
		const folderMenu = createMenu();
		harness.triggerFileMenu(folderMenu.menu, folder);
		expect(folderMenu.entries).toHaveLength(1);
		expect(folderMenu.entries[0]).toMatchObject({ title: "New matrix", icon: "network" });
		folderMenu.activate(0);
		submitMatrixName("Folder atlas");
		await vi.waitFor(() => expect(harness.created).toHaveLength(1));
		expect(harness.created[0]?.path).toBe("Research/Folder atlas.hr");

		const note = harness.addFile("Research/Ada.md");
		note.parent = folder;
		const fileMenu = createMenu();
		harness.triggerFileMenu(fileMenu.menu, note);
		expect(fileMenu.entries[0]).toMatchObject({ title: "New matrix", icon: "network" });
		fileMenu.activate(0);
		submitMatrixName("Adjacent atlas");
		await vi.waitFor(() => expect(harness.created).toHaveLength(2));
		expect(harness.created[1]?.path).toBe("Research/Adjacent atlas.hr");
	});
});
