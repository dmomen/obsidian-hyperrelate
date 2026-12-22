export class TAbstractFile {
	path: string;
	name: string;
	parent: TFolder | null = null;

	constructor(path: string) {
		this.path = path;
		this.name = path.split("/").pop() ?? path;
	}
}

export class TFolder extends TAbstractFile {
	children: Array<TAbstractFile> = [];
}

export class TFile extends TAbstractFile {
	readonly extension: string;
	readonly basename: string;
	readonly stat = { ctime: 1, mtime: 1, size: 1 };

	constructor(path: string) {
		super(path);
		const filename = path.split("/").pop() ?? path;
		const separator = filename.lastIndexOf(".");
		this.extension = separator < 0 ? "" : filename.slice(separator + 1);
		this.basename = separator < 0 ? filename : filename.slice(0, separator);
	}
}

export class Component {
	load(): void {}
	unload(): void {}
}

export class App {}
export class PluginSettingTab {
	constructor(readonly app: App, readonly plugin: unknown) {}
}
export class EventRef {}
export class WorkspaceLeaf {}

const obsidianElement = <TElement extends HTMLElement>(element: TElement): TElement => Object.assign(element, {
	createEl: (tag: string, options?: { text?: string }) => {
		const child = obsidianElement(document.createElement(tag));
		child.textContent = options?.text ?? "";
		element.append(child);
		return child;
	},
	empty: () => element.replaceChildren(),
	addClass: (...classes: Array<string>) => element.classList.add(...classes),
});

export class TextFileView extends Component {
	readonly app: App;
	readonly contentEl: HTMLElement;
	data = "";
	file: TFile | null = null;

	constructor(leaf: { app: App; file?: TFile }) {
		super();
		this.app = leaf.app;
		this.contentEl = obsidianElement(document.createElement("div"));
		this.file = leaf.file ?? null;
	}

	getViewData(): string {
		return this.data;
	}

	setViewData(_data: string, _clear: boolean): void {}
	clear(): void {}
	requestSave(): void {}
	async save(_clear?: boolean): Promise<void> {}
}

export class Modal extends Component {
	readonly contentEl: HTMLElement;

	constructor(readonly app: App) {
		super();
		this.contentEl = obsidianElement(document.createElement("div"));
	}

	setTitle(title: string): void {
		this.contentEl.setAttribute("aria-label", title);
	}

	open(): void {
		document.body.append(this.contentEl);
		this.onOpen();
	}

	close(): void {
		this.onClose();
		this.contentEl.remove();
	}

	onOpen(): void {}
	onClose(): void {}
}

export class FuzzySuggestModal<TItem> extends Modal {
	setPlaceholder(_placeholder: string): void {}
	getItems(): Array<TItem> {
		return [];
	}
	getItemText(_item: TItem): string {
		return "";
	}
	onChooseItem(_item: TItem): void {}
}

export class Setting {
	constructor(private readonly element: HTMLElement) {}
	setName(_name: string): this {
		return this;
	}
	setHeading(): this {
		return this;
	}
	setDesc(_description: string): this {
		return this;
	}
	addText(callback: (text: {
		inputEl: HTMLInputElement;
		setValue: (value: string) => unknown;
		onChange: (handler: (value: string) => void) => unknown;
	}) => void): this {
		const inputEl = document.createElement("input");
		let onChange: (value: string) => void = () => undefined;
		inputEl.addEventListener("input", () => onChange(inputEl.value));
		this.element.append(inputEl);
		const control = {
			inputEl,
			setValue: (value: string) => {
				inputEl.value = value;
				return control;
			},
			onChange: (handler: (value: string) => void) => {
				onChange = handler;
				return control;
			},
		};
		callback(control);
		return this;
	}
	addButton(callback: (button: {
		buttonEl: HTMLButtonElement;
		setButtonText: (text: string) => unknown;
		setCta: () => unknown;
		setDestructive: () => unknown;
		onClick: (handler: () => void) => unknown;
	}) => void): this {
		const buttonEl = document.createElement("button");
		this.element.append(buttonEl);
		const control = {
			buttonEl,
			setButtonText: (text: string) => {
				buttonEl.textContent = text;
				return control;
			},
			setCta: () => control,
			setDestructive: () => control,
			onClick: (handler: () => void) => {
				buttonEl.addEventListener("click", handler);
				return control;
			},
		};
		callback(control);
		return this;
	}
}

interface MenuItemFixture {
	title: string;
	icon: string;
	onClick: () => void;
}

interface MenuItemControl {
	setTitle: (title: string) => MenuItemControl;
	setIcon: (icon: string) => MenuItemControl;
	onClick: (handler: () => void) => MenuItemControl;
}

export class Menu {
	static readonly instances: Array<Menu> = [];
	readonly items: Array<MenuItemFixture> = [];

	constructor() {
		Menu.instances.push(this);
	}

	addItem(callback: (item: MenuItemControl) => void): this {
		const item: MenuItemFixture = { title: "", icon: "", onClick: () => undefined };
		const control: MenuItemControl = {
			setTitle: (title) => {
				item.title = title;
				return control;
			},
			setIcon: (icon) => {
				item.icon = icon;
				return control;
			},
			onClick: (handler) => {
				item.onClick = handler;
				return control;
			},
		};
		callback(control);
		this.items.push(item);
		return this;
	}

	showAtMouseEvent(_event: MouseEvent): void {}
}

export class Notice {
	constructor(_message: string) {}
}

export const Keymap = {
	isModEvent: (event: MouseEvent): boolean => event.ctrlKey || event.metaKey,
};

export const MarkdownRenderer = {
	render: async (_app: App, source: string, element: HTMLElement): Promise<void> => {
		element.textContent = source;
	},
};

export const setIcon = (element: HTMLElement, icon: string): void => {
	element.dataset.icon = icon;
};

export const setTooltip = (element: HTMLElement, tooltip: string): void => {
	element.dataset.tooltip = tooltip;
};

export const normalizePath = (path: string): string => {
	const normalized = path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
	return normalized || "/";
};

export const getAllTags = (cache: {
	tags?: Array<{ tag: string }>;
	frontmatter?: { tags?: unknown };
}): Array<string> => {
	const tags = new Set((cache.tags ?? []).map((tag) => tag.tag));
	const frontmatterTags = cache.frontmatter?.tags;
	const values = Array.isArray(frontmatterTags) ? frontmatterTags : [frontmatterTags];
	for (const value of values) {
		if (typeof value === "string") {
			tags.add(value.startsWith("#") ? value : `#${value}`);
		}
	}
	return [...tags];
};

export const parseYaml = (source: string): unknown => JSON.parse(source);
export const stringifyYaml = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
