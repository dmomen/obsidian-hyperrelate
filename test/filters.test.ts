import { describe, expect, it } from "vitest";
import { matchesCandidate, matchesPropertyCondition } from "../src/filters";
import type { CandidateFilter, NoteRecord } from "../src/model";
import { GraphFixture } from "./graph-fixture";

const note = (overrides: Partial<NoteRecord> = {}): NoteRecord => ({
	path: "Projects/Active/Engine.md",
	name: "Engine",
	folder: "Projects/Active",
	extension: "md",
	ctime: 0,
	mtime: 0,
	size: 0,
	tags: ["#project", "#featured"],
	frontmatter: {
		status: "Active",
		priority: 3,
		aliases: ["Engine", "Machine"],
		details: { owner: "Ada" },
	},
	...overrides,
});

describe("matchesCandidate", () => {
	it("accepts every note when no filter is provided", () => {
		expect(matchesCandidate(note())).toBe(true);
	});

	it("applies normalized included and excluded folders to descendants", () => {
		const candidate = note();
		expect(matchesCandidate(candidate, { includedFolders: ["/Projects/"] })).toBe(true);
		expect(matchesCandidate(candidate, { includedFolders: ["People"] })).toBe(false);
		expect(matchesCandidate(candidate, { excludedFolders: ["Projects/Active"] })).toBe(false);
		expect(matchesCandidate(note({ folder: "Projects" }), { excludedFolders: ["Projects"] })).toBe(false);
		expect(matchesCandidate(candidate, { includedFolders: [""] })).toBe(true);
	});

	it("requires and excludes tags with or without a hash prefix", () => {
		const candidate = note();
		expect(matchesCandidate(candidate, { requiredTags: ["project", "#featured"] })).toBe(true);
		expect(matchesCandidate(candidate, { requiredTags: ["missing"] })).toBe(false);
		expect(matchesCandidate(candidate, { excludedTags: ["#featured"] })).toBe(false);
	});

	it("checks required and excluded properties as own frontmatter keys", () => {
		const candidate = note();
		expect(matchesCandidate(candidate, { requiredProperties: ["status", "priority"] })).toBe(true);
		expect(matchesCandidate(candidate, { requiredProperties: ["missing"] })).toBe(false);
		expect(matchesCandidate(candidate, { excludedProperties: ["status"] })).toBe(false);
		expect(matchesCandidate(candidate, { excludedProperties: ["missing"] })).toBe(true);
		expect(matchesCandidate(candidate, { requiredProperties: ["toString"] })).toBe(false);
	});

	it("matches path and name text case-insensitively", () => {
		const candidate = note();
		expect(matchesCandidate(candidate, { pathContains: "active/engine", nameContains: "eng" })).toBe(true);
		expect(matchesCandidate(candidate, { pathContains: "people" })).toBe(false);
		expect(matchesCandidate(candidate, { nameContains: "babbage" })).toBe(false);
	});

	it("requires every property condition to match", () => {
		const candidate = note();
		expect(matchesCandidate(candidate, {
			properties: [
				{ property: "status", operator: "eq", value: "Active" },
				{ property: "priority", operator: "gte", value: 3 },
			],
		})).toBe(true);
		expect(matchesCandidate(candidate, {
			properties: [
				{ property: "status", operator: "eq", value: "Active" },
				{ property: "priority", operator: "lt", value: 3 },
			],
		})).toBe(false);
	});
});

describe("matchesPropertyCondition", () => {
	it("distinguishes missing properties from properties with undefined values", () => {
		const candidate = note({ frontmatter: { present: undefined } });
		expect(matchesPropertyCondition(candidate, { property: "present", operator: "exists" })).toBe(true);
		expect(matchesPropertyCondition(candidate, { property: "missing", operator: "exists" })).toBe(false);
		expect(matchesPropertyCondition(candidate, { property: "missing", operator: "not-exists" })).toBe(true);
		expect(matchesPropertyCondition(candidate, { property: "present", operator: "not-exists" })).toBe(false);
	});

	it("compares primitive, array, and object values by value", () => {
		const candidate = note();
		expect(matchesPropertyCondition(candidate, {
			property: "aliases",
			operator: "eq",
			value: ["Engine", "Machine"],
		})).toBe(true);
		expect(matchesPropertyCondition(candidate, {
			property: "details",
			operator: "eq",
			value: { owner: "Ada" },
		})).toBe(true);
		expect(matchesPropertyCondition(candidate, {
			property: "priority",
			operator: "neq",
			value: 4,
		})).toBe(true);
		expect(matchesPropertyCondition(candidate, {
			property: "missing",
			operator: "neq",
			value: 4,
		})).toBe(true);
		expect(matchesPropertyCondition(candidate, {
			property: "priority",
			operator: "eq",
			value: "3",
		})).toBe(false);
	});

	it("contains exact array items and case-insensitive string fragments", () => {
		const candidate = note();
		expect(matchesPropertyCondition(candidate, {
			property: "aliases",
			operator: "contains",
			value: "Machine",
		})).toBe(true);
		expect(matchesPropertyCondition(candidate, {
			property: "aliases",
			operator: "contains",
			value: "Mach",
		})).toBe(false);
		expect(matchesPropertyCondition(candidate, {
			property: "status",
			operator: "contains",
			value: "ctiv",
		})).toBe(true);
		expect(matchesPropertyCondition(candidate, {
			property: "priority",
			operator: "contains",
			value: 3,
		})).toBe(false);
	});

	it.each([
		["lt", 2, 3, true],
		["lt", 3, 3, false],
		["lte", 3, 3, true],
		["gt", 4, 3, true],
		["gt", 3, 3, false],
		["gte", 3, 3, true],
	] as const)("compares numbers with %s", (operator, left, right, expected) => {
		const candidate = note({ frontmatter: { value: left } });
		expect(matchesPropertyCondition(candidate, { property: "value", operator, value: right })).toBe(expected);
	});

	it.each([
		["lt", "alpha", "beta", true],
		["lte", "alpha", "alpha", true],
		["gt", "beta", "alpha", true],
		["gte", "alpha", "alpha", true],
	] as const)("compares strings with %s", (operator, left, right, expected) => {
		const candidate = note({ frontmatter: { value: left } });
		expect(matchesPropertyCondition(candidate, { property: "value", operator, value: right })).toBe(expected);
	});

	it.each(["lt", "lte", "gt", "gte"] as const)("rejects mixed comparison types for %s", (operator) => {
		const candidate = note({ frontmatter: { value: 3 } });
		expect(matchesPropertyCondition(candidate, { property: "value", operator, value: "3" })).toBe(false);
	});

});

describe("GraphFixture.select", () => {
	it("uses the same candidate matching for snapshot selections", () => {
		const graph = new GraphFixture({
			notes: [
				{ path: "Projects/Engine.md", frontmatter: { status: "active" } },
				{ path: "People/Ada.md", frontmatter: { status: "active" } },
			],
		});
		expect(graph.select({ includedFolders: ["Projects"] }).map((item) => item.path)).toEqual([
			"Projects/Engine.md",
		]);
		expect(graph.select()).toHaveLength(2);
	});
});

describe("Native and nested filters", () => {
	it("combines AND, OR, and NOT groups recursively", () => {
		const candidate = note();
		const filter: CandidateFilter = {
			and: [
				{ includedFolders: ["Projects"] },
				{
					or: [
						{ properties: [{ property: "status", operator: "eq", value: "Active" as const }] },
						{ requiredTags: ["missing"] },
					],
				},
			],
			not: { requiredTags: ["archived"] },
		};
		expect(matchesCandidate(candidate, filter)).toBe(true);
		expect(matchesCandidate(candidate, { not: filter })).toBe(false);
		expect(matchesCandidate(candidate, { or: [] })).toBe(false);
		expect(matchesCandidate(candidate, { and: [] })).toBe(true);
	});

	it("compares native file attributes and graph link counts", () => {
		const graph = new GraphFixture({
			notes: [{ path: "Projects/Engine.md", mtime: 20 }],
		});
		const candidate = note({ mtime: 20, size: 200 });
		expect(matchesCandidate(candidate, {
			file: [
				{ property: "mtime", operator: "gte", value: 20 },
				{ property: "extension", operator: "eq", value: "md" },
				{ property: "size", operator: "lt", value: 201 },
			],
		}, graph)).toBe(true);
		expect(matchesCandidate(candidate, {
			file: [{ property: "unknown", operator: "exists" }],
		}, graph)).toBe(false);
	});

	it("uses the graph for native link and backlink conditions in selections", () => {
		const graph = new GraphFixture({
			notes: ["Projects/Engine.md", "People/Ada.md", "Other.md"],
			links: [
				{ source: "Projects/Engine.md", target: "Other.md" },
				{ source: "Other.md", target: "Projects/Engine.md" },
			],
		});
		expect(graph.select({
			file: [
				{ property: "links", operator: "eq", value: 1 },
				{ property: "backlinks", operator: "eq", value: 1 },
			],
		}).map((item) => item.path)).toEqual(["Projects/Engine.md", "Other.md"]);
		expect(graph.select({
			file: [{ property: "backlinks", operator: "not-exists" }],
		})).toEqual([]);
	});
});
