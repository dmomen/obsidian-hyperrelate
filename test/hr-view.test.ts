// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import type { WorkspaceLeaf } from "obsidian";
import { HrTextFileView } from "../src/hr-view";
import type { HyperRelateSettings, MatrixDocument, StoredExpansionState } from "../src/model";
import { DEFAULT_SETTINGS } from "../src/settings";
import type HyperRelatePlugin from "../main";
import { createViewFixture, makeFile } from "./view-fixture";
import type { GraphFixtureInput } from "./graph-fixture";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

class IntersectionObserverFixture {
	static readonly instances: Array<IntersectionObserverFixture> = [];
	active = true;

	constructor(private readonly callback: IntersectionObserverCallback) {
		IntersectionObserverFixture.instances.push(this);
	}

	observe(element: Element): void {
		this.element = element;
	}

	private element: Element | undefined;

	disconnect(): void {
		this.active = false;
	}

	trigger(): void {
		if (this.element) {
			this.callback([{ target: this.element, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
		}
	}
}

const matrixDocument = (name: string): MatrixDocument => ({
	version: 2,
	type: "matrix",
	name,
	rows: { query: {} },
	columns: [
		{ key: "name", type: "file", property: "name" },
		{ key: "linked", type: "linked-notes", direction: "outgoing" },
	],
});

const setInput = async (input: HTMLInputElement, value: string): Promise<void> => {
	const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
	await act(async () => {
		setter?.call(input, value);
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await Promise.resolve();
	});
};

const nameInput = (view: HrTextFileView): HTMLInputElement => {
	const input = view.contentEl.querySelector(".hyperrelate-editor-section input");
	if (!(input instanceof HTMLInputElement)) {
		throw new Error("Missing visual matrix name input.");
	}
	return input;
};

const views = new Set<HrTextFileView>();

const createView = (options: {
	documentPath?: string;
	settings?: HyperRelateSettings;
	expansion?: Record<string, StoredExpansionState>;
	graphInput?: GraphFixtureInput;
} = {}) => {
	const fixture = createViewFixture(options.graphInput ?? {
		notes: ["A.md", "B.md"],
		links: [{ source: "A.md", target: "B.md" }],
	});
	const settings = options.settings ?? {
		...DEFAULT_SETTINGS,
		deferredCellRendering: true,
		compactMarkdownPreviews: false,
	};
	const settingsListeners = new Set<() => void>();
	const expansion = options.expansion ?? {};
	const getExpansion = vi.fn((path: string): StoredExpansionState => ({
		rows: [...(expansion[path]?.rows ?? [])],
		columns: [...(expansion[path]?.columns ?? [])],
	}));
	const setExpansion = vi.fn();
	const plugin = {
		settings,
		graph: fixture.graph,
		noteWriter: fixture.writer,
		subscribeSettings: (listener: () => void) => {
			settingsListeners.add(listener);
			return () => settingsListeners.delete(listener);
		},
		getExpansion,
		setExpansion,
	} as unknown as HyperRelatePlugin;
	const documentPath = options.documentPath ?? "Matrix.hr";
	const leaf = { app: fixture.app, file: makeFile(documentPath) } as unknown as WorkspaceLeaf;
	const view = new HrTextFileView(leaf, plugin);
	views.add(view);
	document.body.append(view.contentEl);
	return { ...fixture, getExpansion, plugin, settingsListeners, setExpansion, view };
};

beforeEach(() => {
	IntersectionObserverFixture.instances.length = 0;
	vi.stubGlobal("IntersectionObserver", IntersectionObserverFixture);
});

afterEach(async () => {
	for (const view of views) {
		await act(async () => view.onClose());
		view.contentEl.remove();
	}
	views.clear();
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("HrTextFileView lifecycle", () => {
	it("unmounts React and cleans observers, subscriptions, and listeners on close", async () => {
		const { view, graph, settingsListeners } = createView();
		await act(async () => view.onOpen());
		await act(async () => view.setViewData(JSON.stringify(matrixDocument("Lifecycle")), true));
		expect(graph.listenerCount()).toBe(1);
		expect(settingsListeners.size).toBe(1);
		expect(IntersectionObserverFixture.instances.length).toBeGreaterThan(0);
		const listener = vi.fn();
		view.subscribe(listener);
		await act(async () => view.onClose());
		expect(graph.listenerCount()).toBe(0);
		expect(settingsListeners.size).toBe(0);
		expect(IntersectionObserverFixture.instances.every((observer) => !observer.active)).toBe(true);
		expect(view.contentEl.childNodes).toHaveLength(0);
		await act(async () => view.setMode("source"));
		expect(listener).not.toHaveBeenCalled();
	});

	it("restores expansion separately for each document path", async () => {
		const folderKey = JSON.stringify(["f:People", "f:People/Team"]);
		const { view, getExpansion } = createView({
			graphInput: { notes: ["People/Team/Ada.md"], folders: ["People/Team"] },
			expansion: {
				"Matrix.hr": { rows: [folderKey], columns: [] },
				"Other.hr": { rows: [], columns: [] },
			},
		});
		const fixtureDocument: MatrixDocument = {
			...matrixDocument("Expansion"),
			rows: { root: "People" },
			columns: [{ key: "name", type: "file", property: "name" }],
		};
		await act(async () => view.onOpen());
		await act(async () => view.setViewData(JSON.stringify(fixtureDocument), true));
		expect(view.contentEl.querySelector("a[data-href='People/Team/Ada.md']")).not.toBeNull();
		expect(getExpansion).toHaveBeenCalledWith("Matrix.hr");
		view.file = makeFile("Other.hr");
		await act(async () => view.setViewData(JSON.stringify(fixtureDocument), true));
		expect(view.contentEl.querySelector("a[data-href='People/Team/Ada.md']")).toBeNull();
		expect(getExpansion).toHaveBeenCalledWith("Other.hr");
	});
});

describe("HrTextFileView shared document state", () => {
	it("keeps local drafts through conflicts and supports both external and local choices", async () => {
		const local = JSON.stringify(matrixDocument("Local"));
		const external = JSON.stringify(matrixDocument("External"));
		const nextExternal = JSON.stringify(matrixDocument("Next external"));
		const { view, read } = createView();
		view.requestSave = vi.fn();
		read.mockResolvedValue(external);
		await act(async () => view.onOpen());
		await act(async () => view.setViewData(JSON.stringify(matrixDocument("Initial")), true));
		expect(view.getSnapshot().mode).toBe("matrix");
		await act(async () => view.setMode("source"));
		await act(async () => view.changeSource(local));
		await act(async () => view.setViewData(external, false));
		expect(view.getSnapshot().data).toBe(local);
		expect(view.getSnapshot().externalData).toBe(external);
		expect(view.getSnapshot().dirty).toBe(true);
		expect(view.getSnapshot().mode).toBe("source");
		await act(async () => view.reloadExternal());
		expect(view.getSnapshot().data).toBe(external);
		expect(view.getSnapshot().externalData).toBeUndefined();
		expect(view.getSnapshot().dirty).toBe(false);
		expect(view.getSnapshot().mode).toBe("source");
		await act(async () => view.setMode("matrix"));
		await act(async () => view.setViewData(nextExternal, false));
		expect(view.getSnapshot().data).toBe(nextExternal);
		expect(view.getSnapshot().mode).toBe("matrix");
		await act(async () => view.setMode("source"));
		await act(async () => view.changeSource(local));
		await act(async () => view.setViewData(external, false));
		await act(async () => view.keepLocalChanges());
		expect(view.getSnapshot().data).toBe(local);
		expect(view.getSnapshot().externalData).toBeUndefined();
		expect(view.getSnapshot().dirty).toBe(false);
	});

	it("shares visual edits with YAML and retains Editor mode across external updates and reloads", async () => {
		const initial = JSON.stringify(matrixDocument("Initial"));
		const external = JSON.stringify(matrixDocument("External"));
		const nextExternal = JSON.stringify(matrixDocument("Next external"));
		const { view, read } = createView();
		view.requestSave = vi.fn();
		read.mockResolvedValue(nextExternal);
		await act(async () => view.onOpen());
		await act(async () => view.setViewData(initial, true));
		await act(async () => view.setMode("editor"));
		expect(view.contentEl.querySelector(".hyperrelate-editor")).not.toBeNull();
		const editorMode = [...view.contentEl.querySelectorAll("button")].find((button) => button.textContent === "Editor");
		const matrixMode = [...view.contentEl.querySelectorAll("button")].find((button) => button.textContent === "Matrix");
		expect(editorMode?.getAttribute("aria-pressed")).toBe("true");
		expect(matrixMode?.getAttribute("aria-pressed")).toBe("false");
		await setInput(nameInput(view), "Visual draft");
		expect(JSON.parse(view.getSnapshot().data).name).toBe("Visual draft");
		expect(view.getSnapshot().mode).toBe("editor");
		expect(view.getSnapshot().dirty).toBe(true);
		expect(view.requestSave).toHaveBeenCalled();
		await act(async () => view.setMode("source"));
		expect(view.contentEl.querySelector("textarea")?.value).toContain("Visual draft");
		await act(async () => view.setMode("editor"));
		await act(async () => view.save());
		await act(async () => view.setViewData(external, false));
		expect(view.getSnapshot().mode).toBe("editor");
		expect(nameInput(view).value).toBe("External");
		await setInput(nameInput(view), "Local visual draft");
		await act(async () => view.setViewData(nextExternal, false));
		expect(view.getSnapshot().externalData).toBe(nextExternal);
		expect(view.contentEl.querySelector("fieldset")?.disabled).toBe(true);
		expect(JSON.parse(view.getSnapshot().data).name).toBe("Local visual draft");
		await act(async () => view.reloadExternal());
		expect(view.getSnapshot().mode).toBe("editor");
		expect(view.getSnapshot().externalData).toBeUndefined();
		expect(nameInput(view).value).toBe("Next external");
		expect(read).toHaveBeenCalled();
	});

	it("keeps invalid YAML in source mode without opening the visual editor", async () => {
		const { view } = createView();
		await act(async () => view.onOpen());
		await act(async () => view.setViewData(JSON.stringify(matrixDocument("Initial")), true));
		await act(async () => view.setMode("source"));
		await act(async () => view.changeSource("{"));
		await act(async () => view.setMode("editor"));
		expect(view.getSnapshot().mode).toBe("source");
		expect(view.getSnapshot().data).toBe("{");
		const editorButton = [...view.contentEl.querySelectorAll("button")].find((button) => button.textContent === "Editor");
		expect(editorButton?.disabled).toBe(true);
		expect(view.contentEl.querySelector(".hyperrelate-editor")).toBeNull();
	});
});
