import { describe, expect, it } from "vitest";
import {
	addMatrixColumn,
	addMatrixNoteColumn,
	changeMatrixColumnType,
	extractLinkpath,
	getColumnLabel,
	getColumnLabelWithoutName,
	HrDocumentStore,
	moveMatrixColumn,
	removeMatrixColumn,
	renameMatrixColumn,
	resolveDocumentLinks,
} from "../src/document";
import type { MatrixColumn, MatrixDocument } from "../src/model";

const stringify = (value: unknown): string => JSON.stringify(value, null, 2);
const createStore = (): HrDocumentStore => new HrDocumentStore(JSON.parse, stringify);

const validDocument = (): MatrixDocument => ({
	version: 2,
	type: "matrix",
	name: "Example",
	futureTopLevel: { retain: true },
	rows: { root: "Rows", futureRows: 1 },
	columns: [
		{ key: "name", type: "file", property: "name", futureFile: true },
		{ key: "status", type: "property", property: "status" },
		{ key: "links", type: "linked-notes", direction: "outgoing" },
		{
			key: "relation",
			type: "relation",
			root: "Columns",
			required: ["[[Old]]", "[[Other]]"],
			requiredSources: ["![[Old]]"],
			requiredTargets: ["[[Target]]"],
			futureRelation: { retain: true },
		},
	],
	settings: {
		freezeFirstColumn: true,
		columnWidths: { name: 200 },
		futureSetting: "retain",
	},
});

const parseInvalid = (value: unknown): Array<string> => {
	const result = createStore().parse(stringify(value));
	return result.status === "invalid"
		? result.diagnostics.map((diagnostic) => diagnostic.message)
		: [];
};

const parseValid = (source: string | undefined): MatrixDocument => {
	const result = createStore().parse(source ?? "");
	if (result.status !== "valid") {
		throw new Error("Expected a valid rewritten document.");
	}
	return result.document;
};

describe("HrDocumentStore.parse", () => {
	it("accepts every supported column type and preserves unknown fields", () => {
		const document = validDocument();
		const result = createStore().parse(stringify(document));
		expect(result.status).toBe("valid");
		if (result.status === "valid") {
			expect(result.document).toEqual(document);
			expect(result.document.futureTopLevel).toEqual({ retain: true });
			expect(result.document.columns[3]?.futureRelation).toEqual({ retain: true });
		}
	});

	it("rejects non-object documents and missing envelopes", () => {
		expect(parseInvalid(null)).toEqual(["The document must be a YAML object."]);
		expect(parseInvalid([])).toEqual(["The document must be a YAML object."]);
		expect(parseInvalid({ version: 1 })).toEqual(["Both version and type are required."]);
		expect(parseInvalid({ type: "matrix" })).toEqual(["Both version and type are required."]);
	});

	it("marks older and future versions and unknown types as unsupported", () => {
		const previousVersion = createStore().parse(stringify({ version: 1, type: "matrix" }));
		expect(previousVersion).toEqual({
			status: "unsupported",
			diagnostics: [{ message: "Document version 1 is not supported." }],
		});
		const futureVersion = createStore().parse(stringify({ version: 3, type: "matrix" }));
		expect(futureVersion).toEqual({
			status: "unsupported",
			diagnostics: [{ message: "Document version 3 is not supported." }],
		});
		const futureType = createStore().parse(stringify({ version: 2, type: "graph" }));
		expect(futureType).toEqual({
			status: "unsupported",
			diagnostics: [{ message: 'Document type "graph" is not supported.' }],
		});
	});

	it("reports YAML source locations supplied by the parser", () => {
		const store = new HrDocumentStore(() => {
			throw Object.assign(new Error("Invalid indentation"), { mark: { line: 2, column: 4 } });
		}, stringify);
		expect(store.parse("invalid")).toEqual({
			status: "invalid",
			diagnostics: [{ message: "Invalid indentation", line: 3, column: 5 }],
		});
	});

	it("handles parser errors without source marks or Error instances", () => {
		const marked = new HrDocumentStore(() => {
			throw { mark: { line: "unknown", column: null } };
		}, stringify);
		expect(marked.parse("invalid")).toEqual({
			status: "invalid",
			diagnostics: [{ message: "Invalid YAML.", line: undefined, column: undefined }],
		});
		const plain = new HrDocumentStore(() => {
			throw new Error("Bad YAML");
		}, stringify);
		expect(plain.parse("invalid")).toEqual({
			status: "invalid",
			diagnostics: [{ message: "Bad YAML" }],
		});
	});

	it("rejects missing roots, duplicate keys, and invalid document names", () => {
		const valid = validDocument();
		const document = {
			...valid,
			name: 42,
			rows: { ...valid.rows, root: "" },
			columns: [
				{ key: "same", type: "property", property: "one" },
				{ key: "same", type: "property", property: "two" },
			],
		};
		expect(parseInvalid(document)).toEqual(expect.arrayContaining([
			"rows.root is required.",
			'Column key "same" is duplicated.',
			"name must be a string.",
		]));
	});

	it("validates row and column containers while retaining legacy fields as unknown data", () => {
		expect(parseInvalid({ version: 2, type: "matrix", rows: null, columns: null })).toEqual([
			"rows must contain a root folder or query.",
			"columns must be an array.",
		]);
		expect(parseInvalid({
			version: 2,
			type: "matrix",
			rows: { root: "Rows", hierarchyProperty: "" },
			columns: [null],
		})).toEqual(["columns[0] must be an object."]);
	});

	it.each([
		[{ key: "file", type: "file", property: "unknown" }, "columns[0].property is not a supported file attribute."],
		[{ key: "property", type: "property", property: "" }, "columns[0].property is required."],
		[{ key: "links", type: "linked-notes", direction: "both" }, "columns[0].direction must be incoming or outgoing."],
		[{ key: "future", type: "future" }, "columns[0].type is not supported."],
	])("validates column $key", (column, message) => {
		expect(parseInvalid({ ...validDocument(), columns: [column] })).toContain(message);
	});

	it("validates common column labels and keys", () => {
		const document = {
			...validDocument(),
			columns: [{ key: "", type: "property", property: "value", name: 4 }],
		};
		expect(parseInvalid(document)).toEqual(expect.arrayContaining([
			"columns[0].key is required.",
			"columns[0].name must be a string.",
		]));
	});

	it("validates relation fields", () => {
		const document = {
			...validDocument(),
			columns: [{
				key: "relation",
				type: "relation",
				root: "",
				direction: "sideways",
				match: "loose",
				required: ["[[Valid]]", 1],
				requiredSources: "[[Invalid]]",
				requiredTargets: [null],
				displayProperties: {},
			}],
		};
		expect(parseInvalid(document)).toEqual(expect.arrayContaining([
			"columns[0].root must be a folder path string.",
				"columns[0].direction must be directed or undirected.",
			"columns[0].match must be contains or exact.",
			"columns[0].required must be an array of strings.",
			"columns[0].requiredSources must be an array of strings.",
			"columns[0].requiredTargets must be an array of strings.",
			"columns[0].displayProperties must be an array of strings.",
		]));
	});

	it("validates filter containers, scalar fields, and property conditions", () => {
		const document = {
			...validDocument(),
			columns: [{
				key: "links",
				type: "linked-notes",
				direction: "incoming",
				filters: {
					includedFolders: "Projects",
					pathContains: 4,
					nameContains: false,
					properties: [
						null,
						{ property: "", operator: "unknown" },
						{ property: "status", operator: "eq" },
						{ property: "status", operator: "exists" },
					],
				},
			}],
		};
		expect(parseInvalid(document)).toEqual(expect.arrayContaining([
			"columns[0].filters.includedFolders must be an array of strings.",
			"columns[0].filters.pathContains must be a string.",
			"columns[0].filters.nameContains must be a string.",
			"columns[0].filters.properties[0] must be an object.",
			"columns[0].filters.properties[1].property is required.",
			"columns[0].filters.properties[1].operator is not supported.",
			"columns[0].filters.properties[2].value is required.",
		]));
	});

	it("rejects malformed filters and property condition lists", () => {
		const invalidConditions = {
			...validDocument(),
			columns: [{
				key: "links",
				type: "linked-notes",
				direction: "incoming",
				filters: { properties: {} },
			}],
		};
		expect(parseInvalid(invalidConditions)).toContain("columns[0].filters.properties must be an array.");
		const invalidFilter = {
			...validDocument(),
			columns: [{
				key: "links",
				type: "linked-notes",
				direction: "incoming",
				filters: [],
			}],
		};
		expect(parseInvalid(invalidFilter)).toContain("columns[0].filters must be an object.");
	});

	it("validates display settings and positive finite column widths", () => {
		const invalidWidths = {
			...validDocument(),
			settings: {
				freezeFirstColumn: "yes",
				showContextNotes: 1,
				columnWidths: { narrow: 0, negative: -1, infinite: Number.POSITIVE_INFINITY },
			},
		};
		expect(parseInvalid(invalidWidths)).toEqual(expect.arrayContaining([
			"settings.freezeFirstColumn must be a boolean.",
			"settings.showContextNotes must be a boolean.",
			"settings.columnWidths.narrow must be positive.",
			"settings.columnWidths.negative must be positive.",
			"settings.columnWidths.infinite must be positive.",
		]));
		expect(parseInvalid({ ...validDocument(), settings: [] })).toContain("settings must be an object.");
		expect(parseInvalid({ ...validDocument(), settings: { columnWidths: [] } })).toContain(
			"settings.columnWidths must be an object.",
		);
	});
});

describe("HrDocumentStore links", () => {
	it("serializes the supplied document through its YAML writer", () => {
		const document = validDocument();
		expect(createStore().serialize(document)).toBe(stringify(document));
	});

	it("collects and deduplicates required note linkpaths without treating roots as links", () => {
		expect(createStore().linkpaths(stringify(validDocument()))).toEqual([
			"Old",
			"Other",
			"Target",
		]);
		expect(createStore().linkpaths("null")).toEqual([]);
	});

	it("rewrites note links and folder roots while preserving syntax and unknown fields", () => {
		const rewritten = createStore().rewriteReferences(stringify(validDocument()), {
			note: (linkpath) => linkpath === "Old" ? "Renamed/Old" : undefined,
			folder: (folderPath) => `Renamed/${folderPath}`,
		});
		expect(rewritten).toBeDefined();
		const parsed = parseValid(rewritten);
		expect(parsed.rows.root).toBe("Renamed/Rows");
		const relation = parsed.columns[3];
		expect(relation?.type).toBe("relation");
		if (relation?.type === "relation") {
			expect(relation.root).toBe("Renamed/Columns");
			expect(relation.required).toEqual(["[[Renamed/Old]]", "[[Other]]"]);
			expect(relation.requiredSources).toEqual(["![[Renamed/Old]]"]);
			expect(relation.requiredTargets).toEqual(["[[Target]]"]);
			expect(relation.futureRelation).toEqual({ retain: true });
		}
		expect(parsed.futureTopLevel).toEqual({ retain: true });
	});

	it("returns undefined for unchanged or invalid sources", () => {
		const store = createStore();
		expect(store.rewriteReferences(stringify(validDocument()), {
			note: () => undefined,
			folder: () => undefined,
		})).toBeUndefined();
		expect(store.rewriteReferences("null", { note: () => "Renamed" })).toBeUndefined();
	});

	it("supports plain note-link replacements outside wikilink syntax", () => {
		const document = validDocument();
		document.columns = [{ key: "relation", type: "relation", required: ["Old"] }];
		const rewritten = createStore().rewriteReferences(stringify(document), {
			note: () => "Renamed",
		});
		const parsed = parseValid(rewritten);
		const relation = parsed.columns[0];
		expect(relation?.type).toBe("relation");
		if (relation?.type === "relation") {
			expect(relation.required).toEqual(["Renamed"]);
		}
	});
});

describe("document link utilities", () => {
	it.each([
		["[[Note]]", "Note"],
		["![[Note|Alias]]", "Note"],
		[" [[Note#Heading|Alias]] ", "Note"],
		["Note#Heading", "Note"],
		["", ""],
	])("extracts %s", (original, expected) => {
		expect(extractLinkpath(original)).toBe(expected);
	});

	it("resolves folder roots and relation contexts while preserving unresolved references", () => {
		const resolved = resolveDocumentLinks(validDocument(), {
			note: (linkpath) => linkpath === "Other" ? undefined : `${linkpath}.md`,
			folder: (folderPath) => folderPath,
		});
		expect(resolved.rowRoot).toEqual({
			original: "Rows",
			folderPath: "Rows",
			path: "Rows",
		});
		expect(resolved.columns.relation?.root?.path).toBe("Columns");
		expect(resolved.columns.relation?.required[1]).toEqual({
			original: "[[Other]]",
			linkpath: "Other",
		});
		expect(resolved.columns.relation?.requiredSources[0]?.path).toBe("Old.md");
		expect(resolved.columns.relation?.requiredTargets[0]?.path).toBe("Target.md");
	});

	it("uses safe records for document-local relation keys", () => {
		const document = validDocument();
		document.columns = [{ key: "__proto__", type: "relation", root: "Root" }];
		const resolved = resolveDocumentLinks(document, {
			note: (linkpath) => `${linkpath}.md`,
			folder: (folderPath) => folderPath,
		});
		expect(Object.prototype.hasOwnProperty.call(resolved.columns, "__proto__")).toBe(true);
		expect(resolved.columns.__proto__?.root?.path).toBe("Root");
	});

	it("derives labels for every column type and prefers explicit names", () => {
		const columns: Array<MatrixColumn> = [
			{ key: "file", type: "file", property: "path" },
			{ key: "property", type: "property", property: "status" },
			{ key: "incoming", type: "linked-notes", direction: "incoming" },
			{ key: "outgoing", type: "linked-notes", direction: "outgoing" },
			{ key: "relation", type: "relation" },
			{ key: "named", type: "relation", name: "Custom" },
		];
		expect(columns.map(getColumnLabel)).toEqual([
			"path",
			"status",
			"Incoming links",
			"Outgoing links",
			"Relation",
			"Custom",
		]);
		expect(getColumnLabelWithoutName({ key: "named", type: "relation", name: "Custom" })).toBe("Relation");
	});
});

describe("Row-source documents", () => {
	it("accepts flat queries, nested filters, and row sorting", () => {
		const document = {
			...validDocument(),
			rows: {
				query: {
					and: [{ requiredTags: ["person"] }],
					or: [{ includedFolders: ["People"] }, { nameContains: "Ada" }],
					not: { excludedTags: ["archived"] },
					file: [{ property: "mtime", operator: "gte", value: 0 }],
				},
				filters: { requiredProperties: ["status"] },
				sort: [
					{ property: "priority", direction: "desc", missing: "last" },
					{ property: "name", type: "file" },
				],
				futureRows: true,
			},
		};
		const result = createStore().parse(stringify(document));
		expect(result.status).toBe("valid");
		if (result.status === "valid") {
			expect(result.document.rows).toEqual(document.rows);
			const resolved = resolveDocumentLinks(result.document, {
				note: (linkpath) => `${linkpath}.md`,
				folder: (folderPath) => folderPath,
			});
			expect(resolved.rowRoot).toBeUndefined();
		}
	});

	it("validates nested groups, native file conditions, and sort fields", () => {
		const document = {
			...validDocument(),
			rows: {
				root: "",
				query: {
					and: {},
					or: [null],
					not: [],
					file: [{ property: "unknown", operator: "eq", value: 1 }],
				},
				filters: [],
				sort: [
					null,
					{ property: "", type: "other", direction: "up", missing: "auto" },
					{ property: "unknown", type: "file" },
				],
			},
		};
		expect(parseInvalid(document)).toEqual(expect.arrayContaining([
			"rows.root must be a folder path string.",
			"rows.query.and must be an array of filter groups.",
			"rows.query.or[0] must be an object.",
			"rows.query.not must be an object.",
			"rows.query.file[0].property is not a supported file attribute.",
			"rows.filters must be an object.",
			"rows.sort[0] must be an object.",
			"rows.sort[1].property is required.",
			"rows.sort[1].type must be file or property.",
			"rows.sort[1].direction must be asc or desc.",
			"rows.sort[1].missing must be first or last.",
			"rows.sort[2].property is not a supported file attribute.",
		]));
	});

	it("validates the sort container and bounds filter nesting", () => {
		expect(parseInvalid({ ...validDocument(), rows: { query: {}, sort: {} } })).toContain(
			"rows.sort must be an array.",
		);
		let query: Record<string, unknown> = { requiredTags: ["person"] };
		for (let depth = 0; depth < 34; depth += 1) {
			query = { not: query };
		}
		const diagnostics = parseInvalid({ ...validDocument(), rows: { query } });
		expect(diagnostics.some((message) => message.includes("maximum filter nesting depth"))).toBe(true);
	});

	it("rewrites relation roots without requiring a query row root", () => {
		const document = { ...validDocument(), rows: { query: {}, futureRows: 1 } };
		const rewritten = createStore().rewriteReferences(stringify(document), {
			folder: (folderPath) => `Renamed/${folderPath}`,
		});
		const parsed = parseValid(rewritten);
		expect(parsed.rows.root).toBeUndefined();
		expect(parsed.rows.futureRows).toBe(1);
		const relation = parsed.columns[3];
		expect(relation?.type === "relation" && relation.root).toBe("Renamed/Columns");
	});
});


describe("Row-order documents", () => {
	it("accepts native and custom order with path-based occurrence references", () => {
		const document = {
			...validDocument(),
			rows: {
				root: "Rows",
				orderMode: "custom",
				customOrder: [
					JSON.stringify(["f:Rows", "n:Rows/Ada.md"]),
					JSON.stringify(["f:Rows", "f:Rows/Team"]),
				],
			},
		};
		const result = createStore().parse(stringify(document));
		expect(result.status).toBe("valid");
		if (result.status === "valid") {
			expect(result.document.rows).toEqual(document.rows);
		}
	});

	it("rejects malformed modes, occurrence keys, and duplicate entries", () => {
		const occurrence = JSON.stringify(["f:Rows", "n:Rows/Ada.md"]);
		const diagnostics = parseInvalid({
			...validDocument(),
			rows: { root: "Rows", orderMode: "filesystem", customOrder: ["not a key", occurrence, occurrence] },
		});
		expect(diagnostics).toEqual(expect.arrayContaining([
			"rows.orderMode must be native or custom.",
			"rows.customOrder[0] must be a valid occurrence key.",
			"rows.customOrder[2] is duplicated.",
		]));
		expect(parseInvalid({ ...validDocument(), rows: { root: "Rows", customOrder: {} } })).toContain(
			"rows.customOrder must be an array of occurrence keys.",
		);
	});

	it("rewrites folder and note paths inside custom occurrence keys", () => {
		const document = {
			...validDocument(),
			rows: {
				root: "Rows",
				orderMode: "custom",
				customOrder: [JSON.stringify(["f:Rows", "f:Rows/Team", "n:Rows/Team/Ada.md"])],
			},
		};
		const rewritten = createStore().rewriteReferences(stringify(document), {
			occurrence: (kind, path) => kind === "folder" && path === "Rows/Team"
				? "Rows/Renamed Team"
				: kind === "note"
					? "Rows/Renamed Team/Ada.md"
					: undefined,
		});
		const parsed = parseValid(rewritten);
		expect(parsed.rows.customOrder).toEqual([
			JSON.stringify(["f:Rows", "f:Rows/Renamed Team", "n:Rows/Renamed Team/Ada.md"]),
		]);
	});
});


describe("Advanced relation documents", () => {
	it("accepts bounded propagation and second-stage presentation settings", () => {
		const document = {
			...validDocument(),
			columns: [{
				key: "relation",
				type: "relation",
				root: "Columns",
				propagation: {
					rows: { depth: 2 },
					columns: {},
					maxEvaluations: 250,
				},
				presentation: {
					query: { properties: [{ property: "status", operator: "eq", value: "shown" }] },
					display: "property-only",
				},
			}],
		};
		const result = createStore().parse(stringify(document));
		expect(result.status).toBe("valid");
		if (result.status === "valid" && result.document.columns[0]?.type === "relation") {
			expect(result.document.columns[0].propagation).toEqual(document.columns[0]?.propagation);
			expect(result.document.columns[0].presentation).toEqual(document.columns[0]?.presentation);
		}
	});

	it("validates propagation objects, independent depths, evaluation bounds, and presentation", () => {
		const diagnostics = parseInvalid({
			...validDocument(),
			columns: [{
				key: "relation",
				type: "relation",
				propagation: { rows: { depth: 0 }, columns: [], maxEvaluations: 1001 },
				presentation: { query: [], display: "outline" },
			}],
		});
		expect(diagnostics).toEqual(expect.arrayContaining([
			"columns[0].propagation.rows.depth must be an integer from 1 through 64.",
			"columns[0].propagation.columns must be an object.",
			"columns[0].propagation.maxEvaluations must be an integer from 1 through 1000.",
			"columns[0].presentation.query must be an object.",
			"columns[0].presentation.display must be full, compact, or property-only.",
		]));
		expect(parseInvalid({
			...validDocument(),
			columns: [{ key: "relation", type: "relation", propagation: [], presentation: [] }],
		})).toEqual(expect.arrayContaining([
			"columns[0].propagation must be an object.",
			"columns[0].presentation must be an object.",
		]));
	});
});

describe("Visual matrix document operations", () => {
	it("adds columns with unique keys and valid type defaults", () => {
		const withFile = addMatrixColumn(validDocument(), "file");
		const withLinks = addMatrixColumn(withFile, "linked-notes");
		const withProperty = addMatrixColumn(withLinks, "property");
		const withRelation = addMatrixColumn(withProperty, "relation");
		expect(withRelation.columns.slice(-4)).toEqual([
			{ key: "file", type: "file", property: "name" },
			{ key: "links-2", type: "linked-notes", direction: "outgoing" },
			{ key: "property", type: "property", property: "status" },
			{ key: "relation-2", type: "relation" },
		]);
		expect(createStore().parse(stringify(withRelation)).status).toBe("valid");
	});

	it("adds a uniquely keyed directed relation column for a fixed note", () => {
		const document = validDocument();
		const withTarget = addMatrixNoteColumn(document, "Target", "[[Target]]");
		expect(withTarget.columns[withTarget.columns.length - 1]).toEqual({
			key: "relation-2",
			type: "relation",
			name: "Target",
			direction: "directed",
			requiredTargets: ["[[Target]]"],
		});
		const withOther = addMatrixNoteColumn(withTarget, "Other", "[[Other]]");
		expect(withOther.columns[withOther.columns.length - 1]?.key).toBe("relation-3");
		expect(document.columns).toHaveLength(4);
		expect(createStore().parse(stringify(withOther)).status).toBe("valid");
	});

	it("renames keys safely and migrates their configured widths", () => {
		const document = validDocument();
		const renamed = renameMatrixColumn(document, 1, "  state  ");
		expect(renamed.columns[1]?.key).toBe("state");
		expect(renamed.settings?.columnWidths).toEqual({ name: 200 });
		expect(renameMatrixColumn(document, 1, "name")).toBe(document);
		expect(renameMatrixColumn(document, 1, " ")).toBe(document);
		const withWidth = {
			...document,
			settings: { ...document.settings, columnWidths: { status: 180 } },
		};
		const safe = renameMatrixColumn(withWidth, 1, "__proto__");
		expect(safe.settings?.columnWidths?.["__proto__"]).toBe(180);
		expect(Object.getPrototypeOf(safe.settings?.columnWidths)).toBeNull();
	});

	it("changes column types without retaining obsolete fields or dropping unknown data", () => {
		const changed = changeMatrixColumnType(validDocument(), 3, "property");
		expect(changed.columns[3]).toEqual({
			key: "relation",
			type: "property",
			property: "status",
			futureRelation: { retain: true },
		});
		expect(changeMatrixColumnType(changed, 3, "property")).toBe(changed);
		expect(changeMatrixColumnType(changed, 99, "file")).toBe(changed);
	});

	it("reorders and removes columns with their width entries", () => {
		const document = {
			...validDocument(),
			settings: {
				...validDocument().settings,
				columnWidths: { name: 200, status: 180 },
			},
		};
		const moved = moveMatrixColumn(document, 1, -1);
		expect(moved.columns.slice(0, 2).map((column) => column.key)).toEqual(["status", "name"]);
		expect(moveMatrixColumn(moved, 0, -1)).toBe(moved);
		const removed = removeMatrixColumn(moved, 0);
		expect(removed.columns.some((column) => column.key === "status")).toBe(false);
		expect(removed.settings?.columnWidths).toEqual({ name: 200 });
		expect(removeMatrixColumn(removed, 99)).toBe(removed);
	});
});
