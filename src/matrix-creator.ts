import {
	App,
	Notice,
	normalizePath,
	stringifyYaml,
	TFile,
	TFolder,
} from "obsidian";
import type { Plugin } from "obsidian";
import type { MatrixDocument } from "./model";
import { promptForName } from "./note-actions";

export type MatrixCreationPlugin = Pick<Plugin, "app" | "addRibbonIcon" | "registerEvent">;

interface AvailableMatrixPath {
	path: string;
	name: string;
}

const cleanMatrixName = (name: string): string => {
	const cleaned = name.trim().replace(/\.hr$/i, "");
	if (!cleaned || cleaned === "." || cleaned === ".." || /[/\\\0]/.test(cleaned)) {
		throw new Error("Enter a matrix name without path separators.");
	}
	return cleaned;
};

const availableMatrixPath = (app: App, folder: TFolder, name: string): AvailableMatrixPath => {
	const folderPath = normalizePath(folder.path).replace(/^\/+|\/+$/g, "");
	const candidatePath = (stem: string): string => {
		const filename = `${stem}.hr`;
		return folderPath ? `${folderPath}/${filename}` : filename;
	};
	if (app.vault.getAbstractFileByPath(candidatePath(name)) === null) {
		return { path: candidatePath(name), name };
	}
	for (let suffix = 1; ; suffix += 1) {
		const stem = `${name} ${suffix}`;
		if (app.vault.getAbstractFileByPath(candidatePath(stem)) === null) {
			return { path: candidatePath(stem), name: stem };
		}
	}
};

export const createMatrix = async (app: App, folder: TFolder, name: string): Promise<TFile> => {
	const available = availableMatrixPath(app, folder, cleanMatrixName(name));
	const document: MatrixDocument = {
		version: 2,
		type: "matrix",
		name: available.name,
		rows: { root: "/" },
		columns: [{ key: "name", type: "file", property: "name" }],
	};
	const file = await app.vault.create(available.path, stringifyYaml(document));
	await app.workspace.getLeaf(false).openFile(file);
	return file;
};

export const promptForNewMatrix = (app: App, folder: TFolder): void => {
	promptForName(app, {
		title: "New matrix",
		nameLabel: "Matrix name",
		confirmLabel: "Create",
		initialName: "Untitled matrix",
		onSubmit: (name) => {
			void createMatrix(app, folder, name).catch((error: unknown) => {
				new Notice(error instanceof Error ? error.message : String(error));
			});
		},
	});
};

export const registerMatrixCreation = (plugin: MatrixCreationPlugin): void => {
	plugin.addRibbonIcon("network", "New matrix", () => {
		promptForNewMatrix(plugin.app, plugin.app.vault.getRoot());
	});
	plugin.registerEvent(plugin.app.workspace.on("file-menu", (menu, file) => {
		const folder = file instanceof TFolder ? file : file.parent;
		if (!folder) {
			return;
		}
		menu.addItem((item) => item.setTitle("New matrix").setIcon("network").onClick(() => {
			promptForNewMatrix(plugin.app, folder);
		}));
	}));
};
