import {
	App,
	ButtonComponent,
	FuzzySuggestModal,
	Menu,
	Modal,
	Notice,
	Setting,
	TFile,
} from "obsidian";
import type { NoteWriter } from "./note-writer";

interface NoteNameOptions {
	title: string;
	confirmLabel: string;
	initialName?: string;
	onSubmit: (name: string) => void;
}

const setDestructiveButton = (button: ButtonComponent): void => {
	if (typeof button.setDestructive === "function") {
		button.setDestructive();
		return;
	}
	button.buttonEl.classList.add("mod-warning");
};

class NoteNameModal extends Modal {
	private name: string;
	private submitted = false;

	constructor(app: App, private readonly options: NoteNameOptions) {
		super(app);
		this.name = options.initialName ?? "";
	}

	override onOpen(): void {
		this.setTitle(this.options.title);
		new Setting(this.contentEl).setName("Note name").addText((text) => {
			text.setValue(this.name).onChange((value) => {
				this.name = value;
			});
			text.inputEl.addEventListener("keydown", (event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					this.submit();
				}
			});
			window.setTimeout(() => {
				text.inputEl.focus();
				text.inputEl.select();
			}, 0);
		});
		new Setting(this.contentEl)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((button) => button.setButtonText(this.options.confirmLabel).setCta().onClick(() => this.submit()));
	}

	override onClose(): void {
		this.contentEl.empty();
	}

	private submit(): void {
		if (this.submitted) {
			return;
		}
		this.submitted = true;
		this.options.onSubmit(this.name);
		this.close();
	}
}

class ConfirmationModal extends Modal {
	private settled = false;

	constructor(
		app: App,
		private readonly title: string,
		private readonly message: string,
		private readonly confirmLabel: string,
		private readonly resolve: (confirmed: boolean) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		this.setTitle(this.title);
		this.contentEl.createEl("p", { text: this.message });
		new Setting(this.contentEl)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((button) => {
				button.setButtonText(this.confirmLabel);
				setDestructiveButton(button);
				button.onClick(() => {
					this.settled = true;
					this.resolve(true);
					this.close();
				});
			});
	}

	override onClose(): void {
		if (!this.settled) {
			this.resolve(false);
		}
		this.contentEl.empty();
	}
}

class NoteSuggestModal extends FuzzySuggestModal<TFile> {
	constructor(app: App, private readonly onChoose: (file: TFile) => void) {
		super(app);
		this.setPlaceholder("Choose a Markdown note");
	}

	override getItems(): Array<TFile> {
		return this.app.vault.getMarkdownFiles();
	}

	override getItemText(file: TFile): string {
		return file.path;
	}

	override onChooseItem(file: TFile): void {
		this.onChoose(file);
	}
}

export const promptForNoteName = (app: App, options: NoteNameOptions): void => {
	new NoteNameModal(app, options).open();
};

export const confirmNoteAction = (
	app: App,
	title: string,
	message: string,
	confirmLabel: string,
): Promise<boolean> => new Promise<boolean>((resolve) => {
	new ConfirmationModal(app, title, message, confirmLabel, resolve).open();
});

export type NativeOrderChoice = "cancel" | "retain" | "discard";

class NativeOrderModal extends Modal {
	private settled = false;

	constructor(app: App, private readonly resolve: (choice: NativeOrderChoice) => void) {
		super(app);
	}

	override onOpen(): void {
		this.setTitle("Use native row order");
		this.contentEl.createEl("p", {
			text: "Native order discards the active presentation order. You can retain it as inactive YAML data or remove it from this matrix.",
		});
		new Setting(this.contentEl)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((button) => {
				button.setButtonText("Discard custom order");
				setDestructiveButton(button);
				button.onClick(() => this.choose("discard"));
			})
			.addButton((button) => button.setButtonText("Retain custom order").setCta().onClick(() => this.choose("retain")));
	}

	override onClose(): void {
		if (!this.settled) {
			this.resolve("cancel");
		}
		this.contentEl.empty();
	}

	private choose(choice: NativeOrderChoice): void {
		this.settled = true;
		this.resolve(choice);
		this.close();
	}
}

export const chooseNativeOrder = (app: App): Promise<NativeOrderChoice> =>
	new Promise<NativeOrderChoice>((resolve) => new NativeOrderModal(app, resolve).open());

export const chooseNote = (app: App, onChoose: (path: string) => void): void => {
	new NoteSuggestModal(app, (file) => onChoose(file.path)).open();
};

export const showNoteActions = (
	app: App,
	writer: NoteWriter,
	path: string,
	sourcePath: string,
	event: MouseEvent,
	onUnlink?: () => void,
): void => {
	const file = app.vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile)) {
		new Notice(`The note does not exist: ${path}.`);
		return;
	}
	const menu = new Menu();
	menu.addItem((item) => item.setTitle("Open in note editor").setIcon("file-text").onClick(() => {
		void app.workspace.openLinkText(path, sourcePath, false);
	}));
	menu.addItem((item) => item.setTitle("Rename note").setIcon("pencil").onClick(() => {
		promptForNoteName(app, {
			title: "Rename note",
			confirmLabel: "Rename",
			initialName: file.basename,
			onSubmit: (name) => {
				void writer.rename(path, name).catch((error: unknown) => {
					new Notice(error instanceof Error ? error.message : String(error));
				});
			},
		});
	}));
	if (onUnlink) {
		menu.addItem((item) => item.setTitle("Unlink").setIcon("unlink").onClick(onUnlink));
	}
	menu.addItem((item) => item.setTitle("Move note to trash").setIcon("trash-2").onClick(() => {
		void (async () => {
			const confirmed = await confirmNoteAction(
				app,
				"Move note to trash",
				`${path} will be moved to Obsidian trash. Linked notes will not be deleted.`,
				"Move to trash",
			);
			if (!confirmed) {
				return;
			}
			try {
				await writer.trash(path);
			} catch (error) {
				new Notice(error instanceof Error ? error.message : String(error));
			}
		})();
	}));
	menu.showAtMouseEvent(event);
};
