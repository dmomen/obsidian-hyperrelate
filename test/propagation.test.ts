import { describe, expect, it } from "vitest";
import { resolveDocumentLinks } from "../src/document";
import { MatrixEngine } from "../src/matrix";
import type { MatrixProjectInput } from "../src/matrix";
import type { HyperRelateSettings, MatrixDocument, RelationColumn } from "../src/model";
import { DEFAULT_SETTINGS } from "../src/settings";
import { GraphFixture } from "./graph-fixture";
import type { GraphFixtureInput } from "./graph-fixture";

const project = (
	relation: RelationColumn,
	input: GraphFixtureInput,
	settings: Partial<HyperRelateSettings> = {},
) => {
	const document: MatrixDocument = {
		version: 2,
		type: "matrix",
		rows: { root: "Root" },
		columns: [relation],
	};
	const graph = new GraphFixture(input);
	const projectInput: MatrixProjectInput = {
		document,
		links: resolveDocumentLinks(document, {
			note: (linkpath) => `${linkpath}.md`,
			folder: (folderPath) => graph.folder(folderPath)?.path,
		}),
		graph,
		settings: { ...DEFAULT_SETTINGS, deferredCellRendering: false, ...settings },
		viewState: { expandedRows: new Set(), expandedColumns: new Set() },
	};
	return new MatrixEngine().project(projectInput);
};

const relationWith = (propagation: RelationColumn["propagation"]): RelationColumn => ({
	key: "relation",
	type: "relation",
	root: "Columns",
	direction: "directed",
	propagation,
});

describe("Relation propagation", () => {
	it("propagates vertically through row descendants up to its independent depth", () => {
		const input: GraphFixtureInput = {
			notes: [
				"Root/Team/Ada.md",
				"Root/Team/Nested/Grace.md",
				"Columns/Engine.md",
				"Results/Ada result.md",
				"Results/Grace result.md",
			],
			links: [
				{ source: "Root/Team/Ada.md", target: "Results/Ada result.md" },
				{ source: "Results/Ada result.md", target: "Columns/Engine.md" },
				{ source: "Root/Team/Nested/Grace.md", target: "Results/Grace result.md" },
				{ source: "Results/Grace result.md", target: "Columns/Engine.md" },
			],
		};
		const first = project(relationWith({ rows: { depth: 1 } }), input);
		const folder = first.rows.find((row) => row.kind === "folder");
		const column = first.leafColumns.find((leaf) => leaf.contextPath === "Columns/Engine.md");
		const cell = folder?.cells[column?.id ?? ""];
		expect(cell?.kind).toBe("relation");
		expect(cell?.results.map((result) => result.path)).toEqual(["Results/Ada result.md"]);
		expect(cell?.results[0]?.provenance).toEqual([{
			rowPath: "Root/Team/Ada.md",
			columnPath: "Columns/Engine.md",
			rowDepth: 1,
			columnDepth: 0,
		}]);

		const second = project(relationWith({ rows: { depth: 2 } }), input);
		const secondFolder = second.rows.find((row) => row.kind === "folder");
		const secondColumn = second.leafColumns.find((leaf) => leaf.contextPath === "Columns/Engine.md");
		expect(secondFolder?.cells[secondColumn?.id ?? ""]?.results.map((result) => result.path)).toEqual([
			"Results/Ada result.md",
			"Results/Grace result.md",
		]);
	});

	it("propagates horizontally through descendant column notes without expanding the folder", () => {
		const input: GraphFixtureInput = {
			notes: [
				"Root/Ada.md",
				"Columns/Group/Engine.md",
				"Columns/Group/Nested/Compiler.md",
				"Results/Engine result.md",
				"Results/Compiler result.md",
			],
			links: [
				{ source: "Root/Ada.md", target: "Results/Engine result.md" },
				{ source: "Results/Engine result.md", target: "Columns/Group/Engine.md" },
				{ source: "Root/Ada.md", target: "Results/Compiler result.md" },
				{ source: "Results/Compiler result.md", target: "Columns/Group/Nested/Compiler.md" },
			],
		};
		const projection = project(relationWith({ columns: { depth: 2 } }), input);
		const folderColumn = projection.leafColumns.find((column) => column.folderPath === "Columns/Group");
		const cell = projection.rows[0]?.cells[folderColumn?.id ?? ""];
		expect(cell?.kind).toBe("relation");
		expect(cell?.results.map((result) => result.path)).toEqual([
			"Results/Compiler result.md",
			"Results/Engine result.md",
		]);
		expect(cell?.results.map((result) => result.provenance?.[0]?.columnDepth)).toEqual([2, 1]);
	});

	it("bounds the row-column cross product and deduplicates results with merged provenance", () => {
		const input: GraphFixtureInput = {
			notes: [
				"Root/Team/Ada.md",
				"Root/Team/Grace.md",
				"Columns/Group/Compiler.md",
				"Columns/Group/Engine.md",
				"Results/Shared.md",
			],
			links: [
				{ source: "Root/Team/Ada.md", target: "Results/Shared.md" },
				{ source: "Root/Team/Grace.md", target: "Results/Shared.md" },
				{ source: "Results/Shared.md", target: "Columns/Group/Compiler.md" },
				{ source: "Results/Shared.md", target: "Columns/Group/Engine.md" },
			],
		};
		const relation = relationWith({ rows: { depth: 1 }, columns: { depth: 1 }, maxEvaluations: 4 });
		const projection = project(relation, input);
		const folder = projection.rows.find((row) => row.kind === "folder");
		const column = projection.leafColumns.find((leaf) => leaf.folderPath === "Columns/Group");
		const cell = folder?.cells[column?.id ?? ""];
		expect(cell?.results).toHaveLength(1);
		expect(cell?.results[0]?.provenance).toHaveLength(4);
		expect(cell?.diagnostics).toEqual([]);

		const capped = project(relationWith({ rows: { depth: 1 }, columns: { depth: 1 }, maxEvaluations: 2 }), input);
		const cappedFolder = capped.rows.find((row) => row.kind === "folder");
		const cappedColumn = capped.leafColumns.find((leaf) => leaf.folderPath === "Columns/Group");
		const cappedCell = cappedFolder?.cells[cappedColumn?.id ?? ""];
		expect(cappedCell?.results).toHaveLength(1);
		expect(cappedCell?.results[0]?.provenance).toHaveLength(2);
		expect(cappedCell?.diagnostics).toEqual([
			"Propagation evaluated the first 2 of 4 context combinations. Increase maxEvaluations or reduce propagation depths.",
		]);
	});
});

describe("Result presentation", () => {
	it("applies presentation queries after matching and retains the pre-presentation count", () => {
		const relation: RelationColumn = {
			...relationWith(undefined),
			displayProperties: ["status"],
			presentation: {
				query: { properties: [{ property: "status", operator: "eq", value: "shown" }] },
				display: "property-only",
			},
		};
		const projection = project(relation, {
			notes: [
				"Root/Ada.md",
				"Columns/Engine.md",
				{ path: "Results/Shown.md", frontmatter: { status: "shown" } },
				{ path: "Results/Hidden.md", frontmatter: { status: "hidden" } },
			],
			links: [
				{ source: "Root/Ada.md", target: "Results/Shown.md" },
				{ source: "Results/Shown.md", target: "Columns/Engine.md" },
				{ source: "Root/Ada.md", target: "Results/Hidden.md" },
				{ source: "Results/Hidden.md", target: "Columns/Engine.md" },
			],
		});
		const cell = projection.rows[0]?.cells[projection.leafColumns.find((column) => column.key === "relation")?.id ?? ""];
		expect(cell?.matchedCount).toBe(2);
		expect(cell?.results).toEqual([{
			path: "Results/Shown.md",
			displayProperties: ["status"],
			display: "property-only",
			provenance: [{ rowPath: "Root/Ada.md", columnPath: "Columns/Engine.md", rowDepth: 0, columnDepth: 0 }],
		}]);
	});

	it("uses the global full and compact defaults when a relation has no override", () => {
		const input: GraphFixtureInput = {
			notes: ["Root/Ada.md", "Columns/Engine.md", "Results/Result.md"],
			links: [
				{ source: "Root/Ada.md", target: "Results/Result.md" },
				{ source: "Results/Result.md", target: "Columns/Engine.md" },
			],
		};
		for (const display of ["full", "compact"] as const) {
			const projection = project(relationWith(undefined), input, { defaultResultDisplay: display });
			expect(projection.rows[0]?.cells[projection.leafColumns.find((column) => column.key === "relation")?.id ?? ""]?.results[0]?.display).toBe(display);
		}
	});
});
