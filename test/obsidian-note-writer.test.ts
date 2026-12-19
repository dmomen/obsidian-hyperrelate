import { describe, expect, it, vi } from "vitest";
import { App, TAbstractFile, TFile } from "obsidian";
import { ObsidianNoteWriteHost } from "../src/obsidian-note-writer";

const makeHost = (trashResult: boolean) => {
	const file = new (TFile as unknown as new (filePath: string) => TFile)("People/Ada.md");
	const trashFile = vi.fn(async (_file: TAbstractFile): Promise<boolean> => trashResult);
	const app = {
		vault: {
			getAbstractFileByPath: (path: string) => path === file.path ? file : null,
		},
		fileManager: { trashFile },
	} as unknown as App;
	return {
		file,
		trashFile,
		host: new ObsidianNoteWriteHost(app, async () => undefined),
	};
};

describe("ObsidianNoteWriteHost trash", () => {
	it("uses the file manager deletion preference", async () => {
		const { file, host, trashFile } = makeHost(true);
		await host.trashNote(file.path);
		expect(trashFile).toHaveBeenCalledWith(file);
	});

	it("reports a failed trash operation", async () => {
		const { file, host, trashFile } = makeHost(false);
		await expect(host.trashNote(file.path)).rejects.toThrow(`The note could not be moved to trash: ${file.path}.`);
		expect(trashFile).toHaveBeenCalledWith(file);
	});
});
