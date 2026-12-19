import { describe, expect, it } from "vitest";
import { matrixToHtml, matrixToMarkdown } from "../src/export";
import type { MatrixCell, MatrixLeafColumn, MatrixProjection, MatrixRow } from "../src/matrix";

const cell = (overrides: Partial<MatrixCell> = {}): MatrixCell => ({
	key: "cell",
	kind: "empty",
	pending: false,
	results: [],
	diagnostics: [],
	...overrides,
});

const nameColumn: MatrixLeafColumn = {
	id: "name",
	key: "name",
	label: "Note",
	column: { key: "name", type: "file", property: "name" },
};

const statusColumn: MatrixLeafColumn = {
	id: "status",
	key: "status",
	label: "Status",
	column: { key: "status", type: "property", property: "status" },
};

const linksColumn: MatrixLeafColumn = {
	id: "links",
	key: "links",
	label: "Linked",
	column: { key: "links", type: "linked-notes", direction: "outgoing" },
};

const exportProjection = (): MatrixProjection => {
	const folder: MatrixRow = {
		key: "folder",
		kind: "folder",
		label: "Group <west>",
		depth: 0,
		expanded: true,
		hasChildren: true,
		depthLimited: false,
		diagnostics: [],
		cells: { name: cell({ kind: "file", value: "Group <west>" }) },
	};
	const note: MatrixRow = {
		key: "note",
		kind: "note",
		notePath: "Root/A.md",
		label: "A | <Note>",
		depth: 1,
		expanded: false,
		hasChildren: false,
		depthLimited: false,
		diagnostics: [],
		cells: {
			name: cell({ kind: "file", value: "A | <Note>" }),
			status: cell({ kind: "property", value: "<active> & \"open\"\nnext" }),
			links: cell({
				kind: "linked-notes",
				results: [
					{ path: "Results/One.md", displayProperties: [] },
					{ path: "Results/Two.md", displayProperties: [] },
				],
			}),
		},
	};
	return {
		rows: [folder, note],
		leafColumns: [nameColumn, statusColumn, linksColumn],
		headers: [],
		diagnostics: ['1 query match is outside row root "Root" and not displayed.'],
		query: { matches: 3, placed: 2, rows: 1 },
		resultCount: 2,
		duration: 0,
	};
};

describe("Matrix export", () => {
	it("exports visible Markdown rows with indentation, escaping, and complete results", () => {
		expect(matrixToMarkdown(exportProjection(), "Research | Export")).toBe(
			"# Research | Export\n" +
			"\n" +
			"Query: 3 matches, 2 placed, 1 row after top-level filters.\n" +
			"\n" +
			"> 1 query match is outside row root \"Root\" and not displayed.\n" +
			"\n" +
			"| Note | Status | Linked |\n" +
			"| --- | --- | --- |\n" +
			"| Group <west> |  |  |\n" +
			"| &nbsp;&nbsp;[[Root/A\\|A \\| <Note>]] | <active> & \"open\"<br>next | [[Results/One\\|One]], [[Results/Two\\|Two]] |\n",
		);
	});

	it("exports self-contained static HTML with escaped values and Obsidian links", () => {
		const html = matrixToHtml(exportProjection(), {
			title: "Research <Export>",
			vaultName: "Research Vault",
		});
		expect(html.startsWith("<!doctype html>")).toBe(true);
		expect(html).toContain("<title>Research &lt;Export&gt;</title>");
		expect(html).toContain("Group &lt;west&gt;");
		expect(html).toContain("A | &lt;Note&gt;");
		expect(html).toContain("&lt;active&gt; &amp; &quot;open&quot;<br>next");
		expect(html).not.toContain("<active>");
		expect(html).toContain("obsidian://open?vault=Research%20Vault&amp;file=Root%2FA.md");
		expect(html).toContain("obsidian://open?vault=Research%20Vault&amp;file=Results%2FOne.md");
		expect(html).toContain("obsidian://open?vault=Research%20Vault&amp;file=Results%2FTwo.md");
		expect(html).toContain("&#160;&#160;<a");
		expect(html).toContain("Query: 3 matches, 2 placed, 1 row after top-level filters.");
		expect(html).not.toContain("Add note");
		expect(html).not.toContain("Link note");
	});

	it("handles pending, missing, object, array, and empty cells without transient content", () => {
		const valueColumn: MatrixLeafColumn = {
			id: "value",
			key: "value",
			label: "Value",
			column: { key: "value", type: "property", property: "value" },
		};
		const pendingColumn: MatrixLeafColumn = {
			id: "pending",
			key: "pending",
			label: "Pending",
			column: { key: "pending", type: "linked-notes", direction: "incoming" },
		};
		const row: MatrixRow = {
			key: "row",
			kind: "note",
			notePath: "Row.md",
			label: "Row",
			depth: 0,
			expanded: false,
			hasChildren: false,
			depthLimited: false,
			diagnostics: [],
			cells: {
				value: cell({
					kind: "property",
					value: { list: [1, true, "x"] },
					diagnostics: ["Problem <here>"],
				}),
				pending: cell({ kind: "linked-notes", pending: true, value: "Hidden" }),
			},
		};
		const projection: MatrixProjection = {
			rows: [row],
			leafColumns: [valueColumn, pendingColumn],
			headers: [],
			diagnostics: [],
			resultCount: 0,
			duration: 0,
		};
		const markdown = matrixToMarkdown(projection, "Minimal");
		expect(markdown).toContain('{"list":[1,true,"x"]}; Problem <here>');
		expect(markdown).toContain("| {\"list\":[1,true,\"x\"]}; Problem <here> |  |");
		const html = matrixToHtml(projection, { title: "Minimal", vaultName: "Vault" });
		expect(html).toContain("{&quot;list&quot;:[1,true,&quot;x&quot;]}; Problem &lt;here&gt;");
		expect(html).not.toContain("Hidden");
		expect(html).not.toContain('<ul class="diagnostics">');
	});
});
