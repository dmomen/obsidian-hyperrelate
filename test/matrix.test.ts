import { describe, expect, it } from "vitest";
import { resolveDocumentLinks } from "../src/document";
import { collectRowDescendantKeys, MatrixEngine } from "../src/matrix";
import type { MatrixProjectInput, MatrixProjection } from "../src/matrix";
import { DEFAULT_SETTINGS } from "../src/settings";
import type {
	HyperRelateSettings,
	MatrixColumn,
	MatrixDocument,
	MatrixProjectionState,
	RelationMatch,
} from "../src/model";
import { GraphFixture } from "./graph-fixture";
import type { GraphFixtureInput } from "./graph-fixture";

const ROWS = "Rows";
const ROW = "Rows/Row.md";
const COLUMNS = "Columns";
const COLUMN = "Columns/Column.md";

const resolvePath = (linkpath: string): string => linkpath.endsWith(".md") ? linkpath : `${linkpath}.md`;

const documentWith = (columns: Array<MatrixColumn>): MatrixDocument => ({
	version: 2,
	type: "matrix",
	rows: { root: ROWS },
	columns,
});

const settingsWith = (overrides: Partial<HyperRelateSettings> = {}): HyperRelateSettings => ({
	...DEFAULT_SETTINGS,
	deferredCellRendering: false,
	...overrides,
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
		note: resolvePath,
		folder: (folderPath) => graph.folder(folderPath)?.path,
	}),
	graph,
	settings: settingsWith(),
	viewState: viewStateWith(),
	...overrides,
});

const occurrenceKey = (root: string, ...entries: Array<string>): string => JSON.stringify([
	`f:${root}`,
	...entries.map((entry) => `${entry.endsWith(".md") ? "n" : "f"}:${entry}`),
]);

const relationKey = (column: string, ...entries: Array<string>): string =>
	`${column}:${occurrenceKey(COLUMNS, ...entries)}`;

const graphWithRow = (input: GraphFixtureInput): GraphFixture => new GraphFixture(input);

const directedColumn = (match: RelationMatch): MatrixColumn => ({
	key: "relation",
	type: "relation",
	root: COLUMNS,
	direction: "directed",
	match,
});

const undirectedColumn = (match: RelationMatch): MatrixColumn => ({
	key: "relation",
	type: "relation",
	root: COLUMNS,
	direction: "undirected",
	match,
});

describe("MatrixEngine scalar and direct-link cells", () => {
	it("projects file attributes, own properties, and link counts", () => {
		const graph = graphWithRow({
			notes: [
				{ path: ROW, folder: "People", frontmatter: { status: "active" } },
				"Other.md",
			],
			links: [
				{ source: ROW, target: "Other.md" },
				{ source: "Other.md", target: ROW },
			],
		});
		const projection = project(documentWith([
			{ key: "name", type: "file", property: "name" },
			{ key: "folder", type: "file", property: "folder" },
			{ key: "status", type: "property", property: "status" },
			{ key: "missing", type: "property", property: "missing" },
			{ key: "links", type: "file", property: "links" },
			{ key: "backlinks", type: "file", property: "backlinks" },
		]), graph);
		const row = projection.rows[0];
		expect(projection.leafColumns.map((column) => column.id)).toEqual([
			"name",
			"folder",
			"status",
			"missing",
			"links",
			"backlinks",
		]);
		expect(row?.cells.name?.value).toBe("Row");
		expect(row?.cells.folder?.value).toBe("People");
		expect(row?.cells.status?.value).toBe("active");
		expect(row?.cells.missing?.value).toBeUndefined();
		expect(row?.cells.links?.value).toBe(1);
		expect(row?.cells.backlinks?.value).toBe(1);
	});

	it("adds a non-conflicting name column when the document omits one", () => {
		const graph = graphWithRow({ notes: [ROW] });
		const projection = project(documentWith([
			{ key: "__row_name", type: "property", property: "title" },
		]), graph);
		expect(projection.leafColumns.map((column) => column.id)).toEqual(["___row_name", "__row_name"]);
		expect(projection.leafColumns[0]?.label).toBe("Note");
	});

	it("preserves direct adjacency order for incoming and outgoing results", () => {
		const graph = graphWithRow({
			notes: [ROW, "First.md", "Second.md", "Incoming.md"],
			links: [
				{ source: ROW, target: "Second.md" },
				{ source: ROW, target: "First.md" },
				{ source: "Incoming.md", target: ROW },
			],
			unresolved: [{ source: ROW, linkpath: "Missing", frontmatterKey: "related" }],
		});
		const projection = project(documentWith([
			{ key: "out", type: "linked-notes", direction: "outgoing" },
			{ key: "in", type: "linked-notes", direction: "incoming" },
		]), graph);
		const row = projection.rows[0];
		expect(row?.cells.out?.results.map((result) => result.path)).toEqual(["Second.md", "First.md"]);
		expect(row?.cells.in?.results.map((result) => result.path)).toEqual(["Incoming.md"]);
		expect(row?.cells.out?.diagnostics).toEqual(['Unresolved outgoing link "Missing".']);
		expect(row?.diagnostics).toContain(`Unresolved outgoing link "Missing" in ${ROW}.`);
	});

	it("filters direct-link candidates and omits missing note records", () => {
		const graph = graphWithRow({
			notes: [ROW, "Projects/Keep.md"],
			links: [
				{ source: ROW, target: "Projects/Keep.md" },
				{ source: ROW, target: "Missing.md" },
			],
		});
		const projection = project(documentWith([{
			key: "out",
			type: "linked-notes",
			direction: "outgoing",
			filters: { includedFolders: ["Projects"] },
		}]), graph);
		expect(projection.rows[0]?.cells.out?.results.map((result) => result.path)).toEqual([
			"Projects/Keep.md",
		]);
	});

	it("defers expensive cells without delaying scalar cells", () => {
		const graph = graphWithRow({
			notes: [ROW, COLUMN, "Result.md"],
			links: [
				{ source: ROW, target: "Result.md" },
				{ source: "Result.md", target: COLUMN },
			],
		});
		const document = documentWith([
			{ key: "name", type: "file", property: "name" },
			{ key: "out", type: "linked-notes", direction: "outgoing" },
			directedColumn("contains"),
		]);
		const settings = settingsWith({ deferredCellRendering: true });
		const pending = project(document, graph, {
			settings,
			viewState: viewStateWith({ visibleCells: new Set() }),
		});
		const row = pending.rows[0];
		expect(row?.cells.name?.pending).toBe(false);
		expect(row?.cells.out?.pending).toBe(true);
		const relationCell = Object.values(row?.cells ?? {}).find((cell) => cell.kind === "relation");
		expect(relationCell?.pending).toBe(true);
		const visible = project(document, graph, {
			settings,
			viewState: viewStateWith({
				visibleCells: new Set([
					row?.cells.out?.key ?? "",
					relationCell?.key ?? "",
				]),
			}),
		});
		expect(visible.rows[0]?.cells.out?.pending).toBe(false);
		expect(Object.values(visible.rows[0]?.cells ?? {}).find((cell) => cell.kind === "relation")?.pending).toBe(false);
	});
});

describe("MatrixEngine relation matching", () => {
	it("finds directed intermediate results without treating direct links as results", () => {
		const graph = graphWithRow({
			notes: [ROW, COLUMN, "Result.md"],
			links: [
				{ source: ROW, target: "Result.md" },
				{ source: "Result.md", target: COLUMN },
				{ source: ROW, target: COLUMN },
			],
		});
		const projection = project(documentWith([directedColumn("contains")]), graph);
		expect(projection.rows[0]?.cells[relationKey("relation", COLUMN)]?.results.map((result) => result.path)).toEqual([
			"Result.md",
		]);
	});

	it("distinguishes directed containment from exact matching", () => {
		const graph = graphWithRow({
			notes: [ROW, COLUMN, "Exact.md", "Extra.md", "Source.md", "Target.md"],
			links: [
				{ source: ROW, target: "Exact.md" },
				{ source: "Exact.md", target: COLUMN },
				{ source: ROW, target: "Extra.md" },
				{ source: "Source.md", target: "Extra.md" },
				{ source: "Extra.md", target: COLUMN },
				{ source: "Extra.md", target: "Target.md" },
			],
		});
		const contains = project(documentWith([directedColumn("contains")]), graph);
		const exact = project(documentWith([directedColumn("exact")]), graph);
		const key = relationKey("relation", COLUMN);
		expect(contains.rows[0]?.cells[key]?.results.map((result) => result.path)).toEqual([
			"Exact.md",
			"Extra.md",
		]);
		expect(exact.rows[0]?.cells[key]?.results.map((result) => result.path)).toEqual(["Exact.md"]);
	});

	it("distinguishes undirected containment from exact matching", () => {
		const graph = graphWithRow({
			notes: [ROW, COLUMN, "Exact.md", "Extra.md", "Other.md"],
			links: [
				{ source: ROW, target: "Exact.md" },
				{ source: "Exact.md", target: COLUMN },
				{ source: ROW, target: "Extra.md" },
				{ source: "Extra.md", target: COLUMN },
				{ source: "Extra.md", target: "Other.md" },
				{ source: ROW, target: COLUMN },
			],
		});
		const key = relationKey("relation", COLUMN);
		const contains = project(documentWith([undirectedColumn("contains")]), graph);
		const exact = project(documentWith([undirectedColumn("exact")]), graph);
		expect(contains.rows[0]?.cells[key]?.results.map((result) => result.path)).toEqual([
			"Exact.md",
			"Extra.md",
		]);
		expect(exact.rows[0]?.cells[key]?.results.map((result) => result.path)).toEqual(["Exact.md"]);
	});

	it("requires every directed source and target context", () => {
		const graph = graphWithRow({
			notes: [ROW, COLUMN, "Match.md", "Missing source.md", "Source.md", "Target.md"],
			links: [
				{ source: ROW, target: "Match.md" },
				{ source: "Source.md", target: "Match.md" },
				{ source: "Match.md", target: COLUMN },
				{ source: "Match.md", target: "Target.md" },
				{ source: ROW, target: "Missing source.md" },
				{ source: "Missing source.md", target: COLUMN },
				{ source: "Missing source.md", target: "Target.md" },
			],
		});
		const projection = project(documentWith([{
			key: "relation",
			type: "relation",
			root: COLUMNS,
			direction: "directed",
			requiredSources: ["[[Source]]"],
			requiredTargets: ["[[Target]]"],
		}]), graph);
		expect(projection.rows[0]?.cells[relationKey("relation", COLUMN)]?.results.map((result) => result.path)).toEqual([
			"Match.md",
		]);
	});

	it("requires every undirected context note", () => {
		const graph = graphWithRow({
			notes: [ROW, COLUMN, "Required.md", "Match.md", "Partial.md"],
			links: [
				{ source: ROW, target: "Match.md" },
				{ source: COLUMN, target: "Match.md" },
				{ source: "Required.md", target: "Match.md" },
				{ source: ROW, target: "Partial.md" },
				{ source: COLUMN, target: "Partial.md" },
			],
		});
		const projection = project(documentWith([{
			key: "relation",
			type: "relation",
			root: COLUMNS,
			direction: "undirected",
			required: ["[[Required]]"],
		}]), graph);
		expect(projection.rows[0]?.cells[relationKey("relation", COLUMN)]?.results.map((result) => result.path)).toEqual([
			"Match.md",
		]);
	});

	it("supports unrooted relations with explicit target context", () => {
		const graph = graphWithRow({
			notes: [ROW, "Target.md", "Result.md"],
			links: [
				{ source: ROW, target: "Result.md" },
				{ source: "Result.md", target: "Target.md" },
			],
		});
		const projection = project(documentWith([{
			key: "relation",
			type: "relation",
			direction: "directed",
			requiredTargets: ["[[Target]]"],
		}]), graph);
		expect(projection.rows[0]?.cells["relation:unrooted"]?.results.map((result) => result.path)).toEqual([
			"Result.md",
		]);
	});

	it("filters and sorts relation results deterministically and retains display properties", () => {
		const graph = graphWithRow({
			notes: [
				ROW,
				COLUMN,
				{ path: "z.md", name: "Same" },
				{ path: "a.md", name: "Same" },
				{ path: "b.md", name: "Alpha" },
				{ path: "Excluded/First.md", name: "Aardvark" },
			],
			links: [
				...["z.md", "a.md", "b.md", "Excluded/First.md"].flatMap((path) => [
					{ source: ROW, target: path },
					{ source: path, target: COLUMN },
				]),
			],
		});
		const projection = project(documentWith([{
			key: "relation",
			type: "relation",
			root: COLUMNS,
			direction: "directed",
			filters: { excludedFolders: ["Excluded"] },
			displayProperties: ["role", "status"],
		}]), graph);
		const results = projection.rows[0]?.cells[relationKey("relation", COLUMN)]?.results;
		expect(results?.map((result) => result.path)).toEqual(["b.md", "a.md", "z.md"]);
		expect(results?.[0]?.displayProperties).toEqual(["role", "status"]);
	});

	it("invalidates cached relation results when the graph revision changes", () => {
		const document = documentWith([directedColumn("contains")]);
		const engine = new MatrixEngine();
		const base = { notes: [ROW, COLUMN, "First.md", "Second.md"] };
		const firstGraph = new GraphFixture({
			...base,
			revision: 1,
			links: [
				{ source: ROW, target: "First.md" },
				{ source: "First.md", target: COLUMN },
			],
		});
		const first = engine.project({
			document,
			links: resolveDocumentLinks(document, {
				note: resolvePath,
				folder: (folderPath) => firstGraph.folder(folderPath)?.path,
			}),
			graph: firstGraph,
			settings: settingsWith(),
			viewState: viewStateWith(),
		});
		expect(first.rows[0]?.cells[relationKey("relation", COLUMN)]?.results[0]?.path).toBe("First.md");
		const secondGraph = new GraphFixture({
			...base,
			revision: 2,
			links: [
				{ source: ROW, target: "Second.md" },
				{ source: "Second.md", target: COLUMN },
			],
		});
		const second = engine.project({
			document,
			links: resolveDocumentLinks(document, {
				note: resolvePath,
				folder: (folderPath) => secondGraph.folder(folderPath)?.path,
			}),
			graph: secondGraph,
			settings: settingsWith(),
			viewState: viewStateWith(),
		});
		expect(second.rows[0]?.cells[relationKey("relation", COLUMN)]?.results[0]?.path).toBe("Second.md");
	});
});

describe("MatrixEngine folder hierarchy projection", () => {
	it("orders folders before notes and flattens expanded folders depth-first", () => {
		const graph = new GraphFixture({
			notes: [
				"Root/Zeta.md",
				"Root/Beta.md",
				"Root/Alpha/Child.md",
				"Root/Alpha/Nested/Deep.md",
			],
		});
		const document = documentWith([{ key: "status", type: "property", property: "status" }]);
		document.rows.root = "Root";
		const projection = project(document, graph, {
			viewState: viewStateWith({
				expandedRows: new Set([
					occurrenceKey("Root", "Root/Alpha"),
					occurrenceKey("Root", "Root/Alpha", "Root/Alpha/Nested"),
				]),
			}),
		});
		expect(projection.rows.map((row) => ({ label: row.label, depth: row.depth, kind: row.kind }))).toEqual([
			{ label: "Alpha", depth: 0, kind: "folder" },
			{ label: "Nested", depth: 1, kind: "folder" },
			{ label: "Deep", depth: 2, kind: "note" },
			{ label: "Child", depth: 1, kind: "note" },
			{ label: "Beta", depth: 0, kind: "note" },
			{ label: "Zeta", depth: 0, kind: "note" },
		]);
		expect(new Set(projection.rows.map((row) => row.key)).size).toBe(projection.rows.length);
		expect(projection.rows[0]?.cells.status).toBeUndefined();
		expect(projection.rows[0]?.cells.__row_name?.kind).toBe("file");
		expect(projection.rows[2]?.cells.status?.kind).toBe("property");
	});

	it("stops expansion at the configured maximum folder depth", () => {
		const graph = new GraphFixture({ notes: ["Root/A/Child.md"] });
		const document = documentWith([]);
		document.rows.root = "Root";
		const projection = project(document, graph, {
			settings: settingsWith({ maxHierarchyDepth: 1 }),
			viewState: viewStateWith({ expandedRows: new Set([occurrenceKey("Root", "Root/A")]) }),
		});
		expect(projection.rows).toHaveLength(1);
		expect(projection.rows[0]?.depthLimited).toBe(true);
		expect(projection.rows[0]?.hasChildren).toBe(false);
		expect(projection.rows[0]?.diagnostics).toContain("Maximum hierarchy depth 1 reached.");
	});

	it("reports unresolved note links without creating hierarchy placeholders", () => {
		const graph = new GraphFixture({
			notes: ["Root/A.md"],
			unresolved: [{ source: "Root/A.md", linkpath: "Other missing", frontmatterKey: "children" }],
		});
		const document = documentWith([]);
		document.rows.root = "Root";
		const projection = project(document, graph);
		expect(projection.rows.map((row) => row.label)).toEqual(["A"]);
		expect(projection.rows[0]?.diagnostics).toContain(
			'Unresolved outgoing link "Other missing" in Root/A.md.',
		);
	});

	it("reports an unresolved row root folder", () => {
		const document = documentWith([]);
		document.rows.root = "Missing";
		const projection = project(document, new GraphFixture({ notes: [] }));
		expect(projection.rows).toEqual([]);
		expect(projection.diagnostics).toEqual(['Row root folder "Missing" could not be resolved.']);
	});

	it("ignores legacy hierarchy properties and orders by the folder tree", () => {
		const graph = new GraphFixture({ notes: ["Root/Z.md", "Root/A.md"] });
		const document = documentWith([]);
		document.rows.root = "Root";
		document.rows.hierarchyProperty = "sections";
		const projection = project(document, graph);
		expect(projection.rows.map((row) => row.label)).toEqual(["A", "Z"]);
	});

	it("supports the vault root and empty folders", () => {
		const rootDocument = documentWith([]);
		rootDocument.rows.root = "/";
		const rootProjection = project(rootDocument, new GraphFixture({ notes: ["A.md"] }));
		expect(rootProjection.rows.map((row) => row.notePath)).toEqual(["A.md"]);

		const emptyDocument = documentWith([]);
		emptyDocument.rows.root = "Root";
		const emptyProjection = project(emptyDocument, new GraphFixture({ notes: [], folders: ["Root/Empty"] }));
		expect(emptyProjection.rows.map((row) => ({ label: row.label, hasChildren: row.hasChildren }))).toEqual([
			{ label: "Empty", hasChildren: false },
		]);
	});
});

describe("MatrixEngine relation columns and diagnostics", () => {
	it("shows root contents and expands nested folder placeholders into note contexts", () => {
		const graph = graphWithRow({
			notes: [ROW, COLUMN, "Columns/A.md", "Columns/B.md", "Columns/A/Sub.md"],
		});
		const document = documentWith([directedColumn("contains")]);
		const initial = project(document, graph);
		expect(initial.headers[1]?.leaf).toBeUndefined();
		expect(initial.leafColumns.flatMap((column) => column.contextPath ?? [])).toEqual([
			"Columns/A.md",
			"Columns/B.md",
			COLUMN,
		]);
		const folderId = relationKey("relation", "Columns/A");
		expect(initial.leafColumns.find((column) => column.id === folderId)?.folderPath).toBe("Columns/A");
		expect(initial.rows[0]?.cells[folderId]?.kind).toBe("empty");

		const expanded = project(document, graph, {
			viewState: viewStateWith({ expandedColumns: new Set([folderId]) }),
		});
		expect(expanded.leafColumns.flatMap((column) => column.contextPath ?? [])).toEqual([
			"Columns/A/Sub.md",
			"Columns/A.md",
			"Columns/B.md",
			COLUMN,
		]);
	});

	it("limits nested relation folders and leaves their cells empty", () => {
		const graph = graphWithRow({ notes: [ROW, "Columns/A/Sub.md"] });
		const document = documentWith([directedColumn("contains")]);
		const projection = project(document, graph, {
			settings: settingsWith({ maxHierarchyDepth: 1 }),
		});
		const folderHeader = projection.headers[1]?.children[0];
		expect(folderHeader?.diagnostics).toContain("Maximum hierarchy depth 1 reached.");
		expect(folderHeader?.expansionKey).toBeUndefined();
		expect(projection.rows[0]?.cells[relationKey("relation", "Columns/A")]?.kind).toBe("empty");
	});

	it("reports unresolved relation roots and required context", () => {
		const graph = graphWithRow({ notes: [ROW] });
		const unresolvedRoot = project(documentWith([directedColumn("contains")]), graph);
		expect(unresolvedRoot.diagnostics).toContain(
			'Relation column "Relation" root folder "Columns" could not be resolved.',
		);
		expect(unresolvedRoot.rows[0]?.cells["relation:unresolved"]?.kind).toBe("error");
		const requiredDocument = documentWith([{
			key: "relation",
			type: "relation",
			direction: "undirected",
			required: ["[[Required]]"],
		}]);
		const unresolvedRequired = project(requiredDocument, graph, {
			links: resolveDocumentLinks(requiredDocument, {
				note: (linkpath) => linkpath === "Required" ? undefined : resolvePath(linkpath),
				folder: (folderPath) => graph.folder(folderPath)?.path,
			}),
		});
		expect(unresolvedRequired.rows[0]?.cells["relation:unrooted"]?.diagnostics).toContain(
			'Required context note "Required" could not be resolved.',
		);
	});

	it("reports missing resolved relation configuration", () => {
		const document = documentWith([directedColumn("contains")]);
		const graph = graphWithRow({ notes: [ROW, COLUMN] });
		const links = resolveDocumentLinks(documentWith([]), {
			note: resolvePath,
			folder: (folderPath) => graph.folder(folderPath)?.path,
		});
		const projection = project(document, graph, { links });
		expect(projection.rows[0]?.cells["relation:unrooted"]?.diagnostics).toEqual([
			"Relation link configuration is missing.",
		]);
	});

	it("uses an empty placeholder when the relation root has no content", () => {
		const document = documentWith([directedColumn("contains")]);
		const graph = graphWithRow({ notes: [ROW], folders: [COLUMNS] });
		const projection = project(document, graph);
		const leaf = projection.leafColumns.find((column) => column.key === "relation");
		expect(leaf?.folderPath).toBe(COLUMNS);
		expect(projection.rows[0]?.cells[leaf?.id ?? ""]?.kind).toBe("empty");
	});
});

describe("collectRowDescendantKeys", () => {
	const graph = new GraphFixture({
		notes: ["Root/A/B/C.md", "Root/A/Z.md"],
	});

	it("collects folder and note descendants while respecting the depth limit", () => {
		const key = occurrenceKey("Root", "Root/A");
		expect(collectRowDescendantKeys(graph, key, settingsWith())).toEqual([
			occurrenceKey("Root", "Root/A", "Root/A/B"),
			occurrenceKey("Root", "Root/A", "Root/A/B", "Root/A/B/C.md"),
			occurrenceKey("Root", "Root/A", "Root/A/Z.md"),
		]);
		expect(collectRowDescendantKeys(graph, key, settingsWith({ maxHierarchyDepth: 2 }))).toEqual([
			occurrenceKey("Root", "Root/A", "Root/A/B"),
			occurrenceKey("Root", "Root/A", "Root/A/Z.md"),
		]);
	});

	it("returns no descendants for malformed, note, or missing folder keys", () => {
		expect(collectRowDescendantKeys(graph, "not json", settingsWith())).toEqual([]);
		expect(collectRowDescendantKeys(graph, "{}", settingsWith())).toEqual([]);
		expect(collectRowDescendantKeys(graph, JSON.stringify([1]), settingsWith())).toEqual([]);
		expect(collectRowDescendantKeys(graph, JSON.stringify(["u:Missing"]), settingsWith())).toEqual([]);
		expect(collectRowDescendantKeys(graph, occurrenceKey("Root", "Root/A/Z.md"), settingsWith())).toEqual([]);
		expect(collectRowDescendantKeys(graph, occurrenceKey("Root", "Unknown"), settingsWith())).toEqual([]);
	});
});
