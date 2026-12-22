// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { Menu } from "./obsidian-mock";
import { MatrixView } from "../src/matrix-view";
import type { MatrixViewProps } from "../src/matrix-view";
import type { GraphFixtureInput, NoteFixture } from "./graph-fixture";
import { createViewFixture, matrixProps } from "./view-fixture";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

class IntersectionObserverFixture {
	static readonly instances: Array<IntersectionObserverFixture> = [];
	readonly observed: Array<Element> = [];
	active = true;

	constructor(private readonly callback: IntersectionObserverCallback) {
		IntersectionObserverFixture.instances.push(this);
	}

	observe(element: Element): void {
		this.observed.push(element);
	}

	disconnect(): void {
		this.active = false;
	}

	trigger(): void {
		const entries = this.observed.map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry);
		this.callback(entries, this as unknown as IntersectionObserver);
	}
}

const roots = new Set<Root>();
const containers = new Set<HTMLElement>();

const render = async (props: MatrixViewProps): Promise<{ container: HTMLElement; root: Root }> => {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	roots.add(root);
	containers.add(container);
	await act(async () => {
		root.render(createElement(MatrixView, props));
	});
	return { container, root };
};

const rerender = async (root: Root, props: MatrixViewProps): Promise<void> => {
	await act(async () => {
		root.render(createElement(MatrixView, props));
	});
};

const button = (label: string): HTMLButtonElement => {
	const element = [...document.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
	if (!(element instanceof HTMLButtonElement)) {
		throw new Error(`Missing button: ${label}`);
	}
	return element;
};

const click = async (element: HTMLElement): Promise<void> => {
	await act(async () => {
		element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
		await Promise.resolve();
	});
};

beforeEach(() => {
	IntersectionObserverFixture.instances.length = 0;
	Menu.instances.length = 0;
	vi.stubGlobal("IntersectionObserver", IntersectionObserverFixture);
});

afterEach(async () => {
	for (const root of roots) {
		await act(async () => root.unmount());
	}
	for (const container of containers) {
		container.remove();
	}
	roots.clear();
	containers.clear();
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("MatrixView projection identity and expansion", () => {
	it("keeps row, column, and active editor identity across graph updates", async () => {
		const firstNote: NoteFixture = { path: "A.md", frontmatter: { status: "active", sequence: 1 } };
		const secondNote: NoteFixture = { path: "B.md", frontmatter: { status: "active", sequence: 2 } };
		const notes = [firstNote, secondNote];
		const fixture = createViewFixture({ notes });
		const props = matrixProps(fixture, {
			document: {
				version: 2,
				type: "matrix",
				rows: { query: {} },
				columns: [
					{ key: "name", type: "file", property: "name" },
					{ key: "status", type: "property", property: "status" },
				],
			},
		});
		const { container } = await render(props);
		const editor = container.querySelector("input[aria-label='Edit status']");
		if (!(editor instanceof HTMLInputElement)) {
			throw new Error("Missing property editor");
		}
		editor.focus();
		const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
		await act(async () => {
			valueSetter?.call(editor, "draft");
			editor.dispatchEvent(new Event("input", { bubbles: true }));
		});
		const rowKeys = [...container.querySelectorAll("tbody tr")].map((row) => row.getAttribute("data-hyperrelate-row"));
		const columnKeys = [...container.querySelectorAll("thead th")].map((header) => header.textContent);
		await act(async () => {
			fixture.graph.update({ notes: [{ ...firstNote, frontmatter: { status: "active", sequence: 3 } }, secondNote] });
		});
		const currentEditor = container.querySelector("input[aria-label='Edit status']");
		expect(currentEditor).toBe(editor);
		expect(currentEditor).toHaveProperty("value", "draft");
		expect(document.activeElement).toBe(editor);
		expect([...container.querySelectorAll("tbody tr")].map((row) => row.getAttribute("data-hyperrelate-row"))).toEqual(rowKeys);
		expect([...container.querySelectorAll("thead th")].map((header) => header.textContent)).toEqual(columnKeys);
	});

	it("restores expansion by occurrence key and reports collapse state", async () => {
		const folderKey = JSON.stringify(["f:People", "f:People/Team"]);
		const fixture = createViewFixture({ notes: ["People/Team/Ada.md"], folders: ["People/Team"] });
		const onExpansionChange = vi.fn();
		const props = matrixProps(fixture, {
			document: {
				version: 2,
				type: "matrix",
				rows: { root: "People" },
				columns: [{ key: "name", type: "file", property: "name" }],
			},
			expansion: { rows: [folderKey], columns: [] },
			onExpansionChange,
		});
		const { container } = await render(props);
		expect(container.querySelector("a[data-href='People/Team/Ada.md']")).not.toBeNull();
		const collapse = container.querySelector("button[aria-label='Collapse Team']");
		if (!(collapse instanceof HTMLButtonElement)) {
			throw new Error("Missing folder collapse button");
		}
		await click(collapse);
		expect(onExpansionChange).toHaveBeenCalledWith({ rows: [], columns: [] });
	});

	it("reorders rows by keyboard and preserves handle focus", async () => {
		const keys = ["A.md", "B.md", "C.md"].map((path) => JSON.stringify([`n:${path}`]));
		const fixture = createViewFixture({ notes: ["A.md", "B.md", "C.md"] });
		const props = matrixProps(fixture, {
			document: {
				version: 2,
				type: "matrix",
				rows: { query: {}, orderMode: "custom", customOrder: keys },
				columns: [{ key: "name", type: "file", property: "name" }],
			},
		});
		const { container, root } = await render(props);
		const handle = container.querySelector("button[aria-label='Reorder A']");
		if (!(handle instanceof HTMLButtonElement)) {
			throw new Error("Missing row reorder handle");
		}
		handle.focus();
		await act(async () => {
			handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
		});
		expect(props.onRowsChange).toHaveBeenCalledWith({
			query: {},
			orderMode: "custom",
			customOrder: [keys[1], keys[0], keys[2]],
		});
		const nextRows = vi.mocked(props.onRowsChange).mock.calls[0]?.[0];
		if (!nextRows) {
			throw new Error("Missing reordered rows");
		}
		await rerender(root, { ...props, document: { ...props.document, rows: nextRows } });
		expect(document.activeElement).toBe(handle);
		expect([...container.querySelectorAll("tbody tr a.internal-link")].map((link) => link.textContent)).toEqual(["B", "A", "C"]);
	});
});

describe("MatrixView activation and native integration", () => {
	it("uses empty date inputs when populated cells establish the property as a calendar date", async () => {
		const fixture = createViewFixture({
			notes: [
				{ path: "A.md", frontmatter: { due: null, note: null } },
				{ path: "B.md", frontmatter: { due: "2026-12-20", note: "text" } },
				{ path: "C.md" },
			],
		});
		const editProperty = vi.spyOn(fixture.writer, "editProperty");
		const props = matrixProps(fixture, {
			document: {
				version: 2,
				type: "matrix",
				rows: { query: {} },
				columns: [
					{ key: "name", type: "file", property: "name" },
					{ key: "due", type: "property", property: "due" },
					{ key: "note", type: "property", property: "note" },
				],
			},
		});
		const { container } = await render(props);
		const dates = [...container.querySelectorAll<HTMLInputElement>("input[aria-label='Edit due']")];
		expect(dates).toHaveLength(3);
		expect(dates.map((input) => input.type)).toEqual(["date", "date", "date"]);
		expect(dates.map((input) => input.value)).toEqual(["", "2026-12-20", ""]);
		expect(container.querySelectorAll("input[aria-label='Edit note'][type='text']")).toHaveLength(1);
		expect(container.querySelectorAll(".hyperrelate-property-fallback")).toHaveLength(2);

		const emptyDate = dates[0];
		if (!emptyDate) {
			throw new Error("Missing empty date input");
		}
		const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
		await act(async () => {
			valueSetter?.call(emptyDate, "2027-01-02");
			emptyDate.dispatchEvent(new Event("input", { bubbles: true }));
			emptyDate.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
			await Promise.resolve();
		});
		expect(editProperty).toHaveBeenCalledWith({ path: "A.md", property: "due", expected: null, value: "2027-01-02" });
	});

	it("activates a deferred cell on intersection and disconnects its observer", async () => {
		const fixture = createViewFixture({
			notes: ["A.md", "B.md"],
			links: [{ source: "A.md", target: "B.md" }],
		});
		const props = matrixProps(fixture, {
			document: {
				version: 2,
				type: "matrix",
				rows: { query: { nameContains: "A" } },
				columns: [
					{ key: "name", type: "file", property: "name" },
					{ key: "linked", type: "linked-notes", direction: "outgoing" },
				],
			},
			settings: { ...matrixProps(fixture).settings, deferredCellRendering: true },
		});
		const { container } = await render(props);
		expect(container.querySelector("[aria-label='Cell content is deferred until visible']")).not.toBeNull();
		expect(container.querySelector("a[data-href='B.md']")).toBeNull();
		const observer = IntersectionObserverFixture.instances[0];
		if (!observer) {
			throw new Error("Missing deferred observer");
		}
		await act(async () => observer.trigger());
		expect(container.querySelector("a[data-href='B.md']")).not.toBeNull();
		expect(observer.active).toBe(false);
	});

	it("opens native note navigation and emits registered hover previews", async () => {
		const fixture = createViewFixture({ notes: ["A.md"] });
		const { container } = await render(matrixProps(fixture));
		const link = container.querySelector("a[data-href='A.md']");
		if (!(link instanceof HTMLAnchorElement)) {
			throw new Error("Missing native note link");
		}
		await act(async () => {
			link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
		});
		expect(fixture.openLinkText).toHaveBeenCalledWith("A.md", "Matrix.hr", true);
		await act(async () => {
			link.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		});
		expect(fixture.trigger).toHaveBeenCalledWith("hover-link", expect.objectContaining({
			source: "hyperrelate-matrix",
			linktext: "A.md",
			sourcePath: "Matrix.hr",
			targetEl: link,
		}));
	});
});

describe("MatrixView fixed-note columns", () => {
	it("adds the row note as a directed relation column from Name-cell actions", async () => {
		const fixture = createViewFixture({ notes: ["People/Ada.md", "People/Grace.md"] });
		const onDocumentChange = vi.fn();
		const props = matrixProps(fixture, { onDocumentChange });
		const { container } = await render(props);
		const actions = container.querySelector("button[aria-label='Actions for People/Ada.md']");
		if (!(actions instanceof HTMLButtonElement)) {
			throw new Error("Missing row-note actions");
		}
		await click(actions);
		const menu = Menu.instances[Menu.instances.length - 1];
		if (!menu) {
			throw new Error("Missing note-actions menu");
		}
		expect(menu.items.map((item) => item.title)).toEqual([
			"Open in note editor",
			"Add as column",
			"Rename note",
			"Move note to trash",
		]);
		const addColumn = menu.items.find((item) => item.title === "Add as column");
		if (!addColumn) {
			throw new Error("Missing Add as column action");
		}
		await act(async () => addColumn.onClick());
		expect(onDocumentChange).toHaveBeenCalledWith({
			...props.document,
			columns: [...props.document.columns, {
				key: "relation",
				type: "relation",
				name: "Ada",
				direction: "directed",
				requiredTargets: ["[[People/Ada]]"],
			}],
		});
	});

	it("omits Add as column while document changes are blocked", async () => {
		const fixture = createViewFixture({ notes: ["A.md"] });
		const onDocumentChange = vi.fn();
		const { container } = await render(matrixProps(fixture, { canEditDocument: false, onDocumentChange }));
		const actions = container.querySelector("button[aria-label='Actions for A.md']");
		if (!(actions instanceof HTMLButtonElement)) {
			throw new Error("Missing row-note actions");
		}
		await click(actions);
		const menu = Menu.instances[Menu.instances.length - 1];
		expect(menu?.items.some((item) => item.title === "Add as column")).toBe(false);
		expect(onDocumentChange).not.toHaveBeenCalled();
	});
});

describe("MatrixView bulk note deletion", () => {
	it("deduplicates selected notes, requires confirmation, and reports native trash results", async () => {
		const input: GraphFixtureInput = {
			notes: ["Row.md", "Result.md"],
			links: [{ source: "Row.md", target: "Result.md" }],
		};
		const fixture = createViewFixture(input);
		const props = matrixProps(fixture, {
			document: {
				version: 2,
				type: "matrix",
				rows: { query: { nameContains: "Row" } },
				columns: [
					{ key: "name", type: "file", property: "name" },
					{ key: "first", type: "linked-notes", direction: "outgoing" },
					{ key: "second", type: "linked-notes", direction: "outgoing" },
				],
			},
		});
		const { container } = await render(props);
		await click(button("Multi-select"));
		const selected = [...container.querySelectorAll("input[aria-label='Select result Result']")];
		expect(selected).toHaveLength(2);
		for (const checkbox of selected) {
			if (!(checkbox instanceof HTMLInputElement)) {
				throw new Error("Missing result checkbox");
			}
			await click(checkbox);
		}
		await click(button("Move selected results to trash"));
		expect(document.body.textContent).toContain("Move 1 selected note to Obsidian trash?");
		await click(button("Cancel"));
		expect(fixture.trashNote).not.toHaveBeenCalled();
		await click(button("Move selected results to trash"));
		await click(button("Move all to trash"));
		expect(fixture.trashNote).toHaveBeenCalledTimes(1);
		expect(fixture.trashNote).toHaveBeenCalledWith("Result.md");
		expect(container.textContent).toContain("1 complete, 0 partial, 0 failed.");
	});
});
