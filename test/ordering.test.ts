import { describe, expect, it } from "vitest";
import { resolveDocumentLinks } from "../src/document";
import { MatrixEngine, reorderCustomOrder } from "../src/matrix";
import type { MatrixDocument } from "../src/model";
import { DEFAULT_SETTINGS } from "../src/settings";
import { GraphFixture } from "./graph-fixture";

const key = (...segments: Array<string>): string => JSON.stringify(segments);

const project = (document: MatrixDocument, graph: GraphFixture) => new MatrixEngine().project({
	document,
	links: resolveDocumentLinks(document, {
		note: (linkpath) => `${linkpath}.md`,
		folder: (folderPath) => graph.folder(folderPath)?.path,
	}),
	graph,
	settings: { ...DEFAULT_SETTINGS, deferredCellRendering: false },
	viewState: { expandedRows: new Set([key("f:Root", "f:Root/A")]), expandedColumns: new Set() },
});

describe("Custom row ordering", () => {
	it("orders folder and note occurrences within their actual sibling groups", () => {
		const folder = key("f:Root", "f:Root/A");
		const child = key("f:Root", "f:Root/A", "n:Root/A/Child.md");
		const beta = key("f:Root", "n:Root/Beta.md");
		const zulu = key("f:Root", "n:Root/Zulu.md");
		const document: MatrixDocument = {
			version: 2,
			type: "matrix",
			rows: { root: "Root", orderMode: "custom", customOrder: [beta, folder, child, zulu] },
			columns: [],
		};
		const graph = new GraphFixture({ notes: ["Root/Zulu.md", "Root/Beta.md", "Root/A/Child.md"] });
		const projection = project(document, graph);
		expect(projection.rows.map((row) => row.label)).toEqual(["Beta", "A", "Child", "Zulu"]);
		expect(projection.rows.map((row) => row.parentKey)).toEqual([
			key("f:Root"),
			key("f:Root"),
			folder,
			key("f:Root"),
		]);
	});

	it("uses the same occurrence order for flat queries and retains sorted fallback for new matches", () => {
		const alpha = key("n:People/Alpha.md");
		const beta = key("n:People/Beta.md");
		const document: MatrixDocument = {
			version: 2,
			type: "matrix",
			rows: {
				query: { includedFolders: ["People"] },
				sort: [{ property: "name", direction: "asc" }],
				orderMode: "custom",
				customOrder: [beta, alpha],
			},
			columns: [],
		};
		const graph = new GraphFixture({ notes: ["People/Zulu.md", "People/Alpha.md", "People/Beta.md"] });
		expect(project(document, graph).rows.map((row) => row.notePath)).toEqual([
			"People/Beta.md",
			"People/Alpha.md",
			"People/Zulu.md",
		]);
	});

	it("moves occurrences before or after a target without dropping new visible rows", () => {
		const first = key("n:First.md");
		const second = key("n:Second.md");
		const third = key("n:Third.md");
		const added = key("n:Added.md");
		expect(reorderCustomOrder([first, second], [first, second, third, added], third, first, "before")).toEqual([
			third,
			first,
			second,
			added,
		]);
		expect(reorderCustomOrder([first, second, third], [first, second, third], first, third, "after")).toEqual([
			second,
			third,
			first,
		]);
		expect(reorderCustomOrder([first], [first, second], "missing", first, "before")).toEqual([first]);
	});
});
