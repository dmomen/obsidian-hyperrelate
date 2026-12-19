import { describe, expect, it } from "vitest";
import { resolveDocumentLinks } from "../src/document";
import { MatrixEngine } from "../src/matrix";
import type { MatrixProjectInput, MatrixProjection } from "../src/matrix";
import { DEFAULT_SETTINGS } from "../src/settings";
import type { MatrixColumn, MatrixDocument, MatrixProjectionState, RowSource } from "../src/model";
import { GraphFixture } from "./graph-fixture";

const documentWith = (rows: RowSource, columns: Array<MatrixColumn> = []): MatrixDocument => ({
	version: 2,
	type: "matrix",
	rows,
	columns,
});

const viewStateWith = (overrides: Partial<MatrixProjectionState> = {}): MatrixProjectionState => ({
	expandedRows: new Set(),
	expandedColumns: new Set(),
	...overrides,
});

const project = (
	document: MatrixDocument,
	graph: GraphFixture,
	overrides: Partial<MatrixProjectInput> = {},
): MatrixProjection => new MatrixEngine().project({
	document,
	links: resolveDocumentLinks(document, {
		note: (linkpath) => linkpath.endsWith(".md") ? linkpath : `${linkpath}.md`,
		folder: (folderPath) => graph.folder(folderPath)?.path,
	}),
	graph,
	settings: { ...DEFAULT_SETTINGS, deferredCellRendering: false },
	viewState: viewStateWith(),
	...overrides,
});

const occurrenceKey = (...segments: Array<string>): string => JSON.stringify(segments);

describe("MatrixEngine query rows", () => {
	it("selects flat rows with native filters and deterministic multi-key sorting", () => {
		const graph = new GraphFixture({
			notes: [
				{ path: "People/Beta.md", tags: ["#person"], frontmatter: { status: "active" } },
				{ path: "People/Zulu.md", tags: ["#person"], frontmatter: { status: "active", priority: 5 } },
				{ path: "People/Alpha.md", tags: ["#person"], frontmatter: { status: "active", priority: 2 } },
				{ path: "People/Delta.md", tags: ["#person"], frontmatter: { status: "archived", priority: 9 } },
				{ path: "People/Epsilon.md", tags: ["#other"], frontmatter: { status: "active", priority: 8 } },
				{ path: "Projects/Gamma.md", tags: ["#person"], frontmatter: { status: "active", priority: 7 } },
			],
		});
		const projection = project(documentWith({
			query: {
				and: [
					{ includedFolders: ["People"] },
					{ or: [{ requiredTags: ["person"] }, { nameContains: "Nobody" }] },
				],
				not: { properties: [{ property: "hidden", operator: "eq", value: true }] },
				file: [{ property: "mtime", operator: "gte", value: 0 }],
			},
			filters: { properties: [{ property: "status", operator: "eq", value: "active" }] },
			sort: [
				{ property: "priority", direction: "desc", missing: "last" },
				{ property: "name", type: "file", direction: "asc" },
			],
		}), graph);
		expect(projection.rows.map((row) => row.notePath)).toEqual([
			"People/Zulu.md",
			"People/Alpha.md",
			"People/Beta.md",
		]);
		expect(projection.rows.every((row) => row.depth === 0)).toBe(true);
		expect(projection.query).toEqual({ matches: 4, placed: 4, rows: 3 });
	});

	it("places query matches in a root hierarchy and diagnoses outside matches", () => {
		const graph = new GraphFixture({
			notes: [
				{ path: "Root/Top.md", tags: ["#row"], frontmatter: { status: "hide" } },
				{ path: "Root/Group/Nested.md", tags: ["#row"], frontmatter: { status: "hide" } },
				{ path: "Root/Other/Shown.md", tags: ["#row"], frontmatter: { status: "active" } },
				{ path: "Outside.md", tags: ["#row"], frontmatter: { status: "active" } },
			],
		});
		const document = documentWith({
			root: "Root",
			query: { requiredTags: ["row"] },
			filters: { properties: [{ property: "status", operator: "neq", value: "hide" }] },
		});
		const initial = project(document, graph);
		expect(initial.rows.map((row) => row.label)).toEqual(["Group", "Other"]);
		expect(initial.query).toEqual({ matches: 4, placed: 3, rows: 2 });
		expect(initial.diagnostics).toEqual([
			'1 query match is outside row root "Root" and not displayed.',
		]);
		const expanded = project(document, graph, {
			viewState: viewStateWith({
				expandedRows: new Set([
					occurrenceKey("f:Root", "f:Root/Group"),
					occurrenceKey("f:Root", "f:Root/Other"),
				]),
			}),
		});
		expect(expanded.rows.map((row) => row.notePath ?? row.label)).toEqual([
			"Group",
			"Root/Group/Nested.md",
			"Other",
			"Root/Other/Shown.md",
		]);
		expect(expanded.rows.some((row) => row.notePath === "Root/Top.md")).toBe(false);
	});

	it("sorts notes independently within each sibling group while keeping folders first", () => {
		const graph = new GraphFixture({
			notes: [
				{ path: "Root/Z.md", frontmatter: { priority: 1 } },
				{ path: "Root/A.md", frontmatter: { priority: 1 } },
				{ path: "Root/M.md", frontmatter: {} },
				{ path: "Root/Group/A.md", frontmatter: { priority: 1 } },
				{ path: "Root/Group/B.md", frontmatter: { priority: 5 } },
			],
		});
		const document = documentWith({
			root: "Root",
			sort: [{ property: "priority", direction: "desc", missing: "first" }, { property: "name" }],
		});
		const projection = project(document, graph, {
			viewState: viewStateWith({
				expandedRows: new Set([occurrenceKey("f:Root", "f:Root/Group")]),
			}),
		});
		expect(projection.rows.map((row) => row.label)).toEqual([
			"Group",
			"B",
			"A",
			"M",
			"A",
			"Z",
		]);
	});

	it("sorts folder groups by available native values within their sibling group", () => {
		const projection = project(documentWith({
			root: "Root",
			sort: [{ property: "name", type: "file", direction: "desc" }],
		}), new GraphFixture({
			notes: ["Root/Alpha/A.md", "Root/Zeta/Z.md", "Root/Note.md"],
		}));
		expect(projection.rows.map((row) => row.label)).toEqual(["Zeta", "Alpha", "Note"]);
	});

	it("applies top-level filters to folder sources without filtering nested descendants", () => {
		const graph = new GraphFixture({
			notes: [
				{ path: "Root/Hidden.md", frontmatter: { status: "hide" } },
				{ path: "Root/Group/Nested.md", frontmatter: { status: "hide" } },
			],
		});
		const projection = project(documentWith({
			root: "Root",
			filters: { properties: [{ property: "status", operator: "neq", value: "hide" }] },
		}), graph, {
			viewState: viewStateWith({
				expandedRows: new Set([occurrenceKey("f:Root", "f:Root/Group")]),
			}),
		});
		expect(projection.rows.map((row) => row.label)).toEqual(["Group", "Nested"]);
		expect(projection.query).toBeUndefined();
	});

	it("reports unresolved placement roots with query counts", () => {
		const projection = project(documentWith({
			root: "Missing",
			query: { requiredTags: ["row"] },
		}), new GraphFixture({ notes: [{ path: "A.md", tags: ["#row"] }] }));
		expect(projection.rows).toEqual([]);
		expect(projection.query).toEqual({ matches: 1, placed: 0, rows: 0 });
		expect(projection.diagnostics).toEqual(['Row root folder "Missing" could not be resolved.']);
	});

	it("uses nested filters for cell results", () => {
		const graph = new GraphFixture({
			notes: [
				"Rows/Row.md",
				"Columns/Column.md",
				{ path: "Results/Keep.md", frontmatter: { status: "keep" } },
				{ path: "Results/Drop.md", frontmatter: { status: "drop" } },
			],
			links: [
				{ source: "Rows/Row.md", target: "Results/Keep.md" },
				{ source: "Results/Keep.md", target: "Columns/Column.md" },
				{ source: "Rows/Row.md", target: "Results/Drop.md" },
				{ source: "Results/Drop.md", target: "Columns/Column.md" },
			],
		});
		const projection = project(documentWith({ root: "Rows" }, [{
			key: "relation",
			type: "relation",
			root: "Columns",
			direction: "directed",
			filters: {
				or: [
					{ properties: [{ property: "status", operator: "eq", value: "keep" }] },
					{ requiredTags: ["featured"] },
				],
				not: { requiredTags: ["archived"] },
			},
		}]), graph);
		const relation = projection.leafColumns.find((column) => column.column.type === "relation");
		const cell = projection.rows[0]?.cells[relation?.id ?? ""];
		expect(cell?.results.map((result) => result.path)).toEqual(["Results/Keep.md"]);
	});
});
