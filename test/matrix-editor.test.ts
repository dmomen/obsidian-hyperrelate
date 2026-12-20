// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { MatrixEditor } from "../src/matrix-editor";
import type { MatrixEditorProps } from "../src/matrix-editor";
import type { VaultGraphStore } from "../src/graph";
import type { MatrixDocument, RelationColumn } from "../src/model";
import { DEFAULT_SETTINGS } from "../src/settings";
import { createViewFixture } from "./view-fixture";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const roots = new Set<Root>();
const containers = new Set<HTMLElement>();

const editorDocument = (): MatrixDocument => ({
	version: 2,
	type: "matrix",
	name: "Research",
	futureTopLevel: { retain: true },
	rows: { root: "People", futureRows: { retain: true } },
	columns: [
		{ key: "name", type: "file", property: "name", futureFile: true },
		{
			key: "relation",
			type: "relation",
			root: "Projects",
			futureRelation: { retain: true },
		},
	],
	settings: {
		columnWidths: { name: 200, relation: 240 },
		futureSetting: "retain",
	},
});

const renderEditor = async (initial: MatrixDocument = editorDocument(), canEdit = true) => {
	const fixture = createViewFixture({
		notes: [
			{ path: "People/Ada.md", frontmatter: { status: "active", priority: 3 } },
			{ path: "Projects/Engine.md", frontmatter: { status: "open" } },
		],
		folders: ["People", "Projects", "Results"],
	});
	const container = document.createElement("div");
	document.body.append(container);
	containers.add(container);
	const root = createRoot(container);
	roots.add(root);
	let currentDocument = initial;
	let editing = canEdit;
	const onChange = vi.fn((next: MatrixDocument): void => {
		currentDocument = next;
		render();
	});
	const render = (): void => {
		const props: MatrixEditorProps = {
			document: currentDocument,
			graph: fixture.graph as unknown as VaultGraphStore,
			settings: DEFAULT_SETTINGS,
			canEdit: editing,
			onChange,
		};
		root.render(createElement(MatrixEditor, props));
	};
	await act(async () => render());
	return {
		container,
		fixture,
		onChange,
		document: () => currentDocument,
		setCanEdit: async (value: boolean) => {
			editing = value;
			await act(async () => render());
		},
	};
};

const accessibleName = (element: Element | null): string | undefined => {
	if (!element) {
		return undefined;
	}
	const ariaLabel = element.getAttribute("aria-label");
	if (ariaLabel !== null) {
		return ariaLabel;
	}
	const ids = element.getAttribute("aria-labelledby")?.split(/\s+/) ?? [];
	if (!ids.length) {
		return undefined;
	}
	return ids.map((id) => element.ownerDocument.getElementById(id)?.textContent ?? "").join(" ");
};

const labeled = (container: HTMLElement, label: string): HTMLElement => {
	const element = [...container.querySelectorAll<HTMLElement>("[aria-label], [aria-labelledby]")].find((candidate) =>
		accessibleName(candidate) === label,
	);
	if (!element) {
		throw new Error(`Missing control: ${label}`);
	}
	return element;
};

const button = (container: HTMLElement, label: string, index = 0): HTMLButtonElement => {
	const matches = [...container.querySelectorAll("button")].filter((candidate) => candidate.textContent === label);
	const element = matches[index];
	if (!(element instanceof HTMLButtonElement)) {
		throw new Error(`Missing button: ${label} at ${index}`);
	}
	return element;
};

const click = async (element: HTMLElement): Promise<void> => {
	await act(async () => {
		element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
};

const dispatch = async (element: HTMLElement, event: Event): Promise<void> => {
	await act(async () => {
		element.dispatchEvent(event);
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
};

const setValue = async (element: HTMLElement, value: string): Promise<void> => {
	if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement)) {
		throw new Error("Control does not have a value.");
	}
	const prototype = element instanceof HTMLTextAreaElement
		? HTMLTextAreaElement.prototype
		: element instanceof HTMLSelectElement
			? HTMLSelectElement.prototype
			: HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
	await act(async () => {
		setter?.call(element, value);
		element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
		await Promise.resolve();
	});
};

const relation = (document: MatrixDocument): RelationColumn => {
	const column = document.columns.find((candidate) => candidate.key === "relation" || candidate.key === "contributions");
	if (!column || column.type !== "relation") {
		throw new Error("Missing relation column.");
	}
	return column;
};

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
	vi.restoreAllMocks();
});

describe("MatrixEditor document and row controls", () => {
	it("edits names, query sources, sorting, and display overrides while preserving unknown fields", async () => {
		const editor = await renderEditor();
		await setValue(labeled(editor.container, "Matrix name"), "Research atlas");
		await setValue(labeled(editor.container, "Row selection"), "placed-query");
		await click(button(editor.container, "Add top-level row filter"));
		await click(button(editor.container, "Add sort"));
		await setValue(labeled(editor.container, "Sort direction 1"), "desc");
		await setValue(labeled(editor.container, "Sort missing values 1"), "first");
		await setValue(labeled(editor.container, "Sort property type 1"), "file");
		await setValue(labeled(editor.container, "Freeze first column"), "true");
		await setValue(labeled(editor.container, "Show context notes"), "false");
		const document = editor.document();
		expect(document.name).toBe("Research atlas");
		expect(document.futureTopLevel).toEqual({ retain: true });
		expect(document.rows).toMatchObject({
			root: "People",
			query: {},
			filters: {},
			futureRows: { retain: true },
			sort: [{ property: "name", type: "file", direction: "desc", missing: "first" }],
		});
		expect(document.settings).toMatchObject({
			freezeFirstColumn: true,
			showContextNotes: false,
			futureSetting: "retain",
		});
	});

	it("keeps invalid required input local until a valid value is available", async () => {
		const editor = await renderEditor();
		const input = labeled(editor.container, "name column key");
		const calls = editor.onChange.mock.calls.length;
		await setValue(input, "relation");
		expect(editor.document().columns[0]?.key).toBe("name");
		expect(editor.onChange.mock.calls.length).toBe(calls);
		expect(input.getAttribute("aria-invalid")).toBe("true");
		await setValue(input, "note");
		expect(editor.document().columns[0]?.key).toBe("note");
		expect(editor.document().settings?.columnWidths).toMatchObject({ note: 200 });
	});
});

describe("MatrixEditor columns and filters", () => {
	it("adds and changes columns through valid document operations", async () => {
		const initial = editorDocument();
		initial.columns = initial.columns.slice(0, 1);
		const editor = await renderEditor(initial);
		await setValue(labeled(editor.container, "New column type"), "relation");
		await click(button(editor.container, "Add column"));
		expect(relation(editor.document()).key).toBe("relation");
		await setValue(labeled(editor.container, "Relation column key"), "contributions");
		expect(editor.document().columns[1]?.key).toBe("contributions");
		await setValue(labeled(editor.container, "Relation column type"), "property");
		expect(editor.document().columns[1]).toMatchObject({
			key: "contributions",
			type: "property",
			property: "status",
		});
	});

	it("edits typed conditions, lists, and nested boolean filters", async () => {
		const initial = editorDocument();
		initial.columns = [{ ...relation(initial), filters: {} }];
		const editor = await renderEditor(initial);
		const filter = () => labeled(editor.container, "Relation candidate filter");
		await click(button(filter(), "Add condition", 0));
		await setValue(labeled(editor.container, "Relation candidate filter frontmatter conditions property 1"), "priority");
		await setValue(labeled(editor.container, "Relation candidate filter frontmatter conditions operator 1"), "gte");
		await setValue(labeled(editor.container, "Relation candidate filter frontmatter conditions value 1"), "3");
		expect(relation(editor.document()).filters?.properties?.[0]).toEqual({ property: "priority", operator: "gte", value: 3 });
		await setValue(labeled(editor.container, "Relation candidate filter frontmatter conditions value 1"), "[");
		expect(relation(editor.document()).filters?.properties?.[0]?.value).toBe(3);
		await setValue(labeled(editor.container, "Relation candidate filter frontmatter conditions value 1"), "true");
		expect(relation(editor.document()).filters?.properties?.[0]?.value).toBe(true);
		const advanced = [...filter().querySelectorAll("details")].find((details) =>
			details.querySelector("summary")?.textContent === "Folder, tag, and property lists",
		);
		if (!advanced) {
			throw new Error("Missing filter lists.");
		}
		await click(button(advanced as HTMLElement, "Add folder", 0));
		await setValue(labeled(editor.container, "Relation candidate filter included folder 1"), "Results");
		expect(relation(editor.document()).filters?.includedFolders).toEqual(["Results"]);
		const groups = [...filter().querySelectorAll("details")].find((details) =>
			details.querySelector("summary")?.textContent === "Boolean groups",
		);
		if (!groups) {
			throw new Error("Missing boolean groups.");
		}
		await click(button(groups as HTMLElement, "Add group", 0));
		expect(relation(editor.document()).filters?.and).toEqual([{}]);
	});
});

describe("MatrixEditor presentation refinements", () => {
	it("moves descriptions into native info tooltips and accents add actions", async () => {
		const editor = await renderEditor();
		const root = editor.container.querySelector(".hyperrelate-editor");
		if (!(root instanceof HTMLElement)) {
			throw new Error("Missing editor root.");
		}
		const unintendedLabels = [...root.querySelectorAll("[aria-label]")].filter((element) => !element.classList.contains("hyperrelate-editor-info"));
		expect(unintendedLabels).toEqual([]);
		expect(root.querySelectorAll("[title]")).toHaveLength(0);
		const matrixName = labeled(editor.container, "Matrix name");
		expect(matrixName.getAttribute("aria-label")).toBeNull();
		expect(matrixName.getAttribute("aria-labelledby")).not.toBeNull();
		expect(labeled(editor.container, "Row selection").classList.contains("dropdown")).toBe(true);
		const columnKeyInfo = labeled(editor.container, "Column key: Stable identifier used by saved widths and expansion.");
		expect(columnKeyInfo.getAttribute("data-tooltip")).toBe("Stable identifier used by saved widths and expansion.");
		expect(columnKeyInfo.querySelector("[data-icon='info']")).not.toBeNull();
		expect(columnKeyInfo.closest(".hyperrelate-editor-field")?.querySelector(".hyperrelate-editor-description")).toBeNull();
		expect(root.querySelector(".hyperrelate-editor-intro")).toBeNull();
		expect(labeled(editor.container, "Sort rows: Sort definitions apply per sibling group in order.")).not.toBeNull();
		expect(labeled(editor.container, "Columns: Add, order, and configure the columns projected into the matrix.")).not.toBeNull();
		for (const label of ["Add sort", "Add context note", "Add source note", "Add target note", "Add display property", "Add candidate filter", "Add presentation query", "Add column"]) {
			const action = button(editor.container, label);
			expect(action.classList.contains("mod-cta")).toBe(true);
			expect(action.classList.contains("hyperrelate-editor-add-button")).toBe(true);
		}
	});

	it("keeps column display names out of dependent control labels", async () => {
		const initial = editorDocument();
		relation(initial).name = "Custom relation title";
		const editor = await renderEditor(initial);
		await click(button(editor.container, "Add candidate filter"));
		const root = editor.container.querySelector(".hyperrelate-editor");
		if (!(root instanceof HTMLElement)) {
			throw new Error("Missing editor root.");
		}
		const headers = [...root.querySelectorAll(".hyperrelate-editor-column-label")].map((element) => element.textContent);
		expect(headers).toContain("Custom relation title");
		const names = [...root.querySelectorAll("[aria-label], [aria-labelledby]")].map(accessibleName);
		expect(names.some((name) => name?.includes("Custom relation title"))).toBe(false);
		expect(labeled(editor.container, "Relation context root folder")).not.toBeNull();
		expect(labeled(editor.container, "Relation direction")).not.toBeNull();
		expect(labeled(editor.container, "Relation candidate filter")).not.toBeNull();
	});

	it("reorders result card properties with drag handles and no arrow buttons", async () => {
		const initial = editorDocument();
		relation(initial).displayProperties = ["kind", "year"];
		const editor = await renderEditor(initial);
		expect([...editor.container.querySelectorAll("button")].some((candidate) => candidate.getAttribute("aria-label") === "Move Relation display property 1 up")).toBe(false);
		const firstHandle = labeled(editor.container, "Reorder Relation display property 1");
		expect(firstHandle.classList.contains("hyperrelate-editor-drag-handle")).toBe(true);
		firstHandle.focus();
		await dispatch(firstHandle, new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
		expect(relation(editor.document()).displayProperties).toEqual(["year", "kind"]);
		expect(accessibleName(document.activeElement)).toBe("Reorder Relation display property 2");
		const source = labeled(editor.container, "Reorder Relation display property 2");
		const target = labeled(editor.container, "Reorder Relation display property 1").closest(".hyperrelate-editor-list-item");
		if (!(target instanceof HTMLElement)) {
			throw new Error("Missing property drop target.");
		}
		vi.spyOn(target, "getBoundingClientRect").mockReturnValue({
			top: 100,
			height: 40,
			bottom: 140,
			left: 0,
			right: 100,
			width: 100,
			x: 0,
			y: 100,
			toJSON: () => ({}),
		});
		source.setPointerCapture = vi.fn();
		source.releasePointerCapture = vi.fn();
		source.hasPointerCapture = vi.fn(() => true);
		const start = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 });
		Object.defineProperty(start, "pointerId", { value: 1 });
		await dispatch(source, start);
		expect(source.setPointerCapture).toHaveBeenCalledWith(1);
		source.ownerDocument.elementFromPoint = vi.fn(() => target);
		const over = new MouseEvent("pointermove", { bubbles: true, cancelable: true, clientY: 110 });
		Object.defineProperty(over, "pointerId", { value: 1 });
		await dispatch(source, over);
		expect(target.getAttribute("data-drop-position")).toBe("before");
		const dropEvent = new MouseEvent("pointerup", { bubbles: true, cancelable: true, clientY: 110 });
		Object.defineProperty(dropEvent, "pointerId", { value: 1 });
		await dispatch(source, dropEvent);
		expect(source.releasePointerCapture).toHaveBeenCalledWith(1);
		expect(relation(editor.document()).displayProperties).toEqual(["kind", "year"]);
		expect(editor.container.querySelector("[data-drop-position]")).toBeNull();
		expect(accessibleName(document.activeElement)).toBe("Reorder Relation display property 1");
	});
});

describe("MatrixEditor keyboard identity", () => {
	it("keeps moved columns, sorts, and list items focused with their own state", async () => {
		const initial = editorDocument();
		initial.rows.sort = [{ property: "name" }, { property: "status", type: "property" }];
		const editor = await renderEditor(initial);
		const firstDisclosure = editor.container.querySelector(".hyperrelate-editor-column-disclosure");
		if (!(firstDisclosure instanceof HTMLButtonElement)) {
			throw new Error("Missing first column disclosure.");
		}
		await click(firstDisclosure);
		const columnMove = labeled(editor.container, "Move name column down");
		columnMove.focus();
		await click(columnMove);
		expect(editor.document().columns.map((column) => column.key)).toEqual(["relation", "name"]);
		const disclosures = editor.container.querySelectorAll(".hyperrelate-editor-column-disclosure");
		expect(disclosures[1]?.getAttribute("aria-expanded")).toBe("false");
		expect(accessibleName(document.activeElement)).toBe("Move name column up");
		if (!(document.activeElement instanceof HTMLElement)) {
			throw new Error("Moved column lost focus.");
		}
		await click(document.activeElement);
		expect(editor.document().columns.map((column) => column.key)).toEqual(["name", "relation"]);
		expect(editor.container.querySelectorAll(".hyperrelate-editor-column-disclosure")[0]?.getAttribute("aria-expanded")).toBe("false");
		const sortMove = labeled(editor.container, "Move sort 1 down");
		sortMove.focus();
		await click(sortMove);
		expect(editor.document().rows.sort?.map((sort) => sort.property)).toEqual(["status", "name"]);
		expect(accessibleName(document.activeElement)).toBe("Move sort 2 up");
		await click(button(editor.container, "Add source note"));
		await setValue(labeled(editor.container, "Relation required source 1"), "[[A]]");
		await click(button(editor.container, "Add source note"));
		await setValue(labeled(editor.container, "Relation required source 2"), "[[B]]");
		const listMove = labeled(editor.container, "Move Relation required source 1 down");
		listMove.focus();
		await click(listMove);
		expect(relation(editor.document()).requiredSources).toEqual(["[[B]]", "[[A]]"]);
		expect(accessibleName(document.activeElement)).toBe("Move Relation required source 2 up");
		if (!(document.activeElement instanceof HTMLElement)) {
			throw new Error("Moved list item lost focus.");
		}
		await click(document.activeElement);
		expect(relation(editor.document()).requiredSources).toEqual(["[[A]]", "[[B]]"]);
	});
});

describe("MatrixEditor relation controls", () => {
	it("edits context, propagation, display properties, and presentation", async () => {
		const editor = await renderEditor();
		await click(button(editor.container, "Add source note"));
		await setValue(labeled(editor.container, "Relation required source 1"), "[[People/Ada]]");
		const propagationLabel = [...editor.container.querySelectorAll("label")].find((label) => label.textContent === "Propagate through rows");
		const checkbox = propagationLabel?.querySelector("input");
		if (!(checkbox instanceof HTMLInputElement)) {
			throw new Error("Missing row propagation toggle.");
		}
		await click(checkbox);
		await setValue(labeled(editor.container, "Row propagation depth"), "2");
		await setValue(labeled(editor.container, "Maximum propagation evaluations"), "250");
		await setValue(labeled(editor.container, "Relation result display"), "property-only");
		await click(button(editor.container, "Add presentation query"));
		await click(button(editor.container, "Add display property"));
		await setValue(labeled(editor.container, "Relation display property 1"), "status");
		const column = relation(editor.document());
		expect(column.requiredSources).toEqual(["[[People/Ada]]"]);
		expect(column.propagation).toEqual({ rows: { depth: 2 }, maxEvaluations: 250 });
		expect(column.presentation).toEqual({ display: "property-only", query: {} });
		expect(column.displayProperties).toEqual(["status"]);
		expect(column.futureRelation).toEqual({ retain: true });
	});

	it("disables every visual editing control during external conflicts", async () => {
		const editor = await renderEditor(editorDocument(), false);
		const fields = editor.container.querySelector("fieldset");
		expect(fields?.disabled).toBe(true);
		const calls = editor.onChange.mock.calls.length;
		await click(button(editor.container, "Add column"));
		expect(editor.onChange.mock.calls.length).toBe(calls);
		expect(labeled(editor.container, "Matrix name")).toHaveProperty("disabled", true);
	});
});
