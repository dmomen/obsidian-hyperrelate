import { describe, expect, it } from "vitest";
import {
	DEFAULT_SETTINGS,
	normalizeExpansion,
	normalizeSettings,
	normalizeWriteJournals,
	splitList,
} from "../src/settings";

describe("normalizeSettings", () => {
	it("returns independent defaults for missing or malformed stored data", () => {
		const normalized = normalizeSettings(null);
		expect(normalized).toEqual(DEFAULT_SETTINGS);
		expect(normalized).not.toBe(DEFAULT_SETTINGS);
		expect(normalized.includedFolders).not.toBe(DEFAULT_SETTINGS.includedFolders);
		expect(normalizeSettings([])).toEqual(DEFAULT_SETTINGS);
	});

	it("retains valid values and filters non-string list entries", () => {
		const normalized = normalizeSettings({
			includedFolders: ["Projects", 4, "People"],
			excludedFolders: ["Archive"],
			indexOnWorkspaceReady: false,
			showIndexDiagnostics: true,
			includeBodyLinks: false,
			includeFrontmatterLinks: false,
			includeEmbeds: false,
			includedFrontmatterProperties: ["related"],
			excludedFrontmatterProperties: ["children"],
			frontmatterBeforeBody: false,
			includeDirectSelfLinks: false,
			maxHierarchyDepth: 12.4,
			defaultDirection: "directed",
			defaultMatch: "exact",
			defaultResultDisplay: "full",
			maxInitialResultsPerCell: 30,
			showContextNotes: true,
			creationLinkProperty: "connects",
			newNoteFolder: "Results",
			openCreatedNote: false,
			confirmBeforeUnlink: false,
			allowInlineBasicEdits: false,
			propertyChangeDebounce: 450,
			freezeFirstColumn: true,
			compactMarkdownPreviews: false,
			deferredCellRendering: false,
			indexUpdateBatchWindow: 75,
			showPerformanceDiagnostics: true,
			saveExpansionLocally: false,
		});
		expect(normalized).toEqual({
			...DEFAULT_SETTINGS,
			includedFolders: ["Projects", "People"],
			excludedFolders: ["Archive"],
			indexOnWorkspaceReady: false,
			showIndexDiagnostics: true,
			includeBodyLinks: false,
			includeFrontmatterLinks: false,
			includeEmbeds: false,
			includedFrontmatterProperties: ["related"],
			excludedFrontmatterProperties: ["children"],
			frontmatterBeforeBody: false,
			includeDirectSelfLinks: false,
			maxHierarchyDepth: 12,
			defaultDirection: "directed",
			defaultMatch: "exact",
			defaultResultDisplay: "full",
			maxInitialResultsPerCell: 30,
			showContextNotes: true,
			creationLinkProperty: "connects",
			newNoteFolder: "Results",
			openCreatedNote: false,
			confirmBeforeUnlink: false,
			allowInlineBasicEdits: false,
			propertyChangeDebounce: 450,
			freezeFirstColumn: true,
			compactMarkdownPreviews: false,
			deferredCellRendering: false,
			indexUpdateBatchWindow: 75,
			showPerformanceDiagnostics: true,
			saveExpansionLocally: false,
		});
	});

	it("clamps and rounds numeric settings to their supported ranges", () => {
		const normalized = normalizeSettings({
			maxHierarchyDepth: 999,
			maxInitialResultsPerCell: 0,
			indexUpdateBatchWindow: 10.6,
			propertyChangeDebounce: 20.6,
		});
		expect(normalized.maxHierarchyDepth).toBe(256);
		expect(normalized.maxInitialResultsPerCell).toBe(1);
		expect(normalized.indexUpdateBatchWindow).toBe(11);
		expect(normalized.propertyChangeDebounce).toBe(21);
	});

	it("falls back for invalid numbers and unknown enums and ignores legacy hierarchy settings", () => {
		const normalized = normalizeSettings({
			maxHierarchyDepth: Number.NaN,
			maxInitialResultsPerCell: "20",
			indexUpdateBatchWindow: Number.POSITIVE_INFINITY,
			hierarchyProperty: "sections",
			preserveUnresolvedChildren: false,
			defaultDirection: "sideways",
			defaultMatch: "loose",
			defaultResultDisplay: "outline",
			includeBodyLinks: "false",
		});
		expect(normalized).toEqual(DEFAULT_SETTINGS);
	});
});

describe("normalizeExpansion", () => {
	it("returns no expansion for malformed containers", () => {
		expect(normalizeExpansion(undefined)).toEqual({});
		expect(normalizeExpansion([])).toEqual({});
	});

	it("keeps valid paths, filters list entries, and skips malformed states", () => {
		const normalized = normalizeExpansion({
			"Matrix.hr": { rows: ["row", 1], columns: ["column", null] },
			"Broken.hr": "invalid",
			"Empty.hr": {},
		});
		expect(normalized["Matrix.hr"]).toEqual({ rows: ["row"], columns: ["column"] });
		expect(normalized["Empty.hr"]).toEqual({ rows: [], columns: [] });
		expect(Object.keys(normalized)).toEqual(["Matrix.hr", "Empty.hr"]);
	});

	it("does not expose Object prototype members as expansion paths", () => {
		const normalized = normalizeExpansion({ "Matrix.hr": { rows: [], columns: [] } });
		expect(Object.prototype.hasOwnProperty.call(normalized, "toString")).toBe(false);
		expect(normalized.toString).toBeUndefined();
	});
});

describe("splitList", () => {
	it("splits commas and newlines, trims entries, and removes duplicates", () => {
		expect(splitList(" Projects, People\nArchive,Projects,,\n ")).toEqual([
			"Projects",
			"People",
			"Archive",
		]);
		expect(splitList("")).toEqual([]);
	});
});


describe("normalizeWriteJournals", () => {
	const valid = {
		id: "write-1",
		documentPath: "Matrix.hr",
		operation: "create",
		resultPath: "Results/Result.md",
		property: "related",
		created: true,
		createTargets: ["Projects/Engine.md"],
		changes: [{ sourcePath: "People/Ada.md", targetPaths: ["Results/Result.md"] }],
		completedSources: ["People/Ada.md"],
		lastError: "Source write failed.",
	};

	it("keeps complete journals with independent path arrays", () => {
		const normalized = normalizeWriteJournals([valid]);
		expect(normalized).toEqual([valid]);
		expect(normalized[0]?.changes).not.toBe(valid.changes);
		expect(normalized[0]?.completedSources).not.toBe(valid.completedSources);
	});

	it("returns no journals for malformed containers", () => {
		expect(normalizeWriteJournals(undefined)).toEqual([]);
		expect(normalizeWriteJournals({})).toEqual([]);
		expect(normalizeWriteJournals([null, "write", 4])).toEqual([]);
	});

	it("rejects duplicate ids, unsupported operations, and malformed link steps", () => {
		expect(normalizeWriteJournals([
			valid,
			valid,
			{ ...valid, id: "write-2", operation: "replace" },
			{ ...valid, id: "write-3", changes: [{ sourcePath: "Row.md", targetPaths: [""] }] },
		])).toEqual([valid]);
	});

	it("omits a missing error message and rejects invalid required fields", () => {
		const { lastError: _lastError, ...withoutError } = valid;
		expect(normalizeWriteJournals([withoutError])[0]?.lastError).toBeUndefined();
		expect(normalizeWriteJournals([
			{ ...valid, id: "" },
			{ ...valid, id: "write-2", resultPath: "" },
			{ ...valid, id: "write-3", created: "yes" },
			{ ...valid, id: "write-4", createTargets: [4] },
		])).toEqual([]);
	});
});
