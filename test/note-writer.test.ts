import { describe, expect, it } from "vitest";
import type {
	DirectedWriteJournal,
	NativePropertyValue,
	UnknownRecord,
} from "../src/model";
import {
	nativeValuesEqual,
	NoteWriter,
} from "../src/note-writer";
import type {
	BulkWriteOperation,
	NoteWriteHost,
	RelationWriteInput,
} from "../src/note-writer";

const DOCUMENT = "Matrix.hr";
const ROW = "People/Ada.md";
const SECOND_SOURCE = "People/Grace.md";
const COLUMN = "Projects/Engine.md";
const SECOND_TARGET = "Projects/Compiler.md";
const REQUIRED = "Context/Required.md";
const RESULT = "Results/Analysis.md";

class FakeNoteWriteHost implements NoteWriteHost {
	readonly notes = new Set<string>([ROW, SECOND_SOURCE, COLUMN, SECOND_TARGET, REQUIRED]);
	readonly frontmatter = new Map<string, UnknownRecord>();
	readonly nativeLinks = new Map<string, Set<string>>();
	readonly createCalls: Array<{ path: string; property: string; targetPaths: Array<string> }> = [];
	readonly addCalls: Array<{ sourcePath: string; targetPaths: Array<string>; property: string }> = [];
	readonly removeCalls: Array<{ sourcePath: string; targetPaths: Array<string> }> = [];
	readonly reconciled: Array<Array<string>> = [];
	readonly failures = new Map<string, number>();
	renamed: Array<{ path: string; newPath: string }> = [];
	trashed: Array<string> = [];
	beforePropertyWrite: ((path: string) => Promise<void>) | undefined;

	noteExists(path: string): boolean {
		return this.notes.has(path);
	}

	newNoteFolder(_sourcePath: string, _newFilePath: string, override: string): string {
		return override || "Results";
	}

	async createNote(path: string, property: string, targetPaths: Array<string>): Promise<void> {
		this.createCalls.push({ path, property, targetPaths: [...targetPaths] });
		this.notes.add(path);
		this.nativeLinks.set(path, new Set(targetPaths));
		this.frontmatter.set(path, { [property]: targetPaths.map((target) => `[[${target}]]`) });
		if (this.takeFailure(`after-create:${path}`)) {
			throw new Error("Create result was not acknowledged.");
		}
	}

	async hasAllLinks(sourcePath: string, targetPaths: Array<string>): Promise<boolean> {
		const links = this.nativeLinks.get(sourcePath) ?? new Set<string>();
		return targetPaths.every((targetPath) => links.has(targetPath));
	}

	async processFrontMatter(path: string, mutate: (frontmatter: UnknownRecord) => void): Promise<void> {
		await this.beforePropertyWrite?.(path);
		const next: UnknownRecord = { ...(this.frontmatter.get(path) ?? {}) };
		mutate(next);
		this.frontmatter.set(path, next);
	}

	async addLinks(sourcePath: string, targetPaths: Array<string>, property: string): Promise<void> {
		const links = this.nativeLinks.get(sourcePath) ?? new Set<string>();
		if (targetPaths.every((targetPath) => links.has(targetPath))) {
			return;
		}
		this.addCalls.push({ sourcePath, targetPaths: [...targetPaths], property });
		if (this.takeFailure(`add:${sourcePath}`)) {
			throw new Error(`Could not add links in ${sourcePath}.`);
		}
		for (const targetPath of targetPaths) {
			links.add(targetPath);
		}
		this.nativeLinks.set(sourcePath, links);
	}

	async removeLinks(sourcePath: string, targetPaths: Array<string>): Promise<void> {
		this.removeCalls.push({ sourcePath, targetPaths: [...targetPaths] });
		if (this.takeFailure(`remove:${sourcePath}`)) {
			throw new Error(`Could not remove links in ${sourcePath}.`);
		}
		const links = this.nativeLinks.get(sourcePath) ?? new Set<string>();
		for (const targetPath of targetPaths) {
			links.delete(targetPath);
		}
		this.nativeLinks.set(sourcePath, links);
	}

	async renameNote(path: string, newPath: string): Promise<void> {
		this.renamed.push({ path, newPath });
		this.notes.delete(path);
		this.notes.add(newPath);
	}

	async trashNote(path: string): Promise<void> {
		if (this.takeFailure(`trash:${path}`)) {
			throw new Error(`Could not trash ${path}.`);
		}
		this.trashed.push(path);
		this.notes.delete(path);
	}

	async reconcile(paths: Array<string>): Promise<void> {
		this.reconciled.push([...paths]);
		if (this.takeFailure("reconcile")) {
			throw new Error("Index reconciliation failed.");
		}
	}

	failOnce(key: string): void {
		this.failures.set(key, 1);
	}

	private takeFailure(key: string): boolean {
		const remaining = this.failures.get(key) ?? 0;
		if (!remaining) {
			return false;
		}
		this.failures.set(key, remaining - 1);
		return true;
	}
}

const relationInput = (overrides: Partial<RelationWriteInput> = {}): RelationWriteInput => ({
	documentPath: DOCUMENT,
	title: "Analysis",
	direction: "directed",
	sourcePaths: [ROW, SECOND_SOURCE, ROW],
	targetPaths: [COLUMN, SECOND_TARGET, COLUMN],
	contextPaths: [ROW, COLUMN, REQUIRED, ROW],
	property: "related",
	newNoteFolder: "Results",
	...overrides,
});

const writerWith = (
	host: FakeNoteWriteHost,
	initialJournals: Array<DirectedWriteJournal> = [],
	onSave?: (journals: Array<DirectedWriteJournal>) => Promise<void>,
) => {
	const saved: Array<Array<DirectedWriteJournal>> = [];
	const writer = new NoteWriter(host, initialJournals, async (journals) => {
		await onSave?.(journals);
		saved.push(journals);
	});
	return { writer, saved };
};

const propertyInput = (
	value: NativePropertyValue,
	expected: unknown = "active",
) => ({ path: ROW, property: "status", expected, value });

describe("NoteWriter property edits", () => {
	it("writes an unambiguous native value and reconciles only its note", async () => {
		const host = new FakeNoteWriteHost();
		host.frontmatter.set(ROW, { status: "active", owner: "Ada" });
		const { writer } = writerWith(host);
		await writer.editProperty(propertyInput("done"));
		expect(host.frontmatter.get(ROW)).toEqual({ status: "done", owner: "Ada" });
		expect(host.reconciled).toEqual([[ROW]]);
	});

	it("rejects an external same-property change without mutating the note", async () => {
		const host = new FakeNoteWriteHost();
		host.frontmatter.set(ROW, { status: "external", owner: "Ada" });
		const { writer } = writerWith(host);
		const edit = writer.editProperty(propertyInput("done"));
		await expect(edit).rejects.toMatchObject({
			name: "PropertyConflictError",
			actual: "external",
		});
		expect(host.frontmatter.get(ROW)).toEqual({ status: "external", owner: "Ada" });
	});

	it("serializes concurrent edits so unrelated properties survive", async () => {
		const host = new FakeNoteWriteHost();
		host.frontmatter.set(ROW, { status: "active", priority: 1, owner: "Ada" });
		let release = (): void => undefined;
		let markStarted = (): void => undefined;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		host.beforePropertyWrite = async () => {
			markStarted();
			await gate;
		};
		const { writer } = writerWith(host);
		const first = writer.editProperty(propertyInput("done"));
		const second = writer.editProperty({ path: ROW, property: "priority", expected: 1, value: 2 });
		await started;
		release();
		await Promise.all([first, second]);
		expect(host.frontmatter.get(ROW)).toEqual({ status: "done", priority: 2, owner: "Ada" });
	});

	it("uses deep native value comparisons for conflict decisions", () => {
		expect(nativeValuesEqual(["a", 1, true], ["a", 1, true])).toBe(true);
		expect(nativeValuesEqual({ value: [1] }, { value: [1] })).toBe(true);
		expect(nativeValuesEqual({ value: 1 }, { value: 2 })).toBe(false);
		expect(nativeValuesEqual(undefined, null)).toBe(false);
	});
});

describe("NoteWriter relation creation", () => {
	it("creates an undirected result with one note write and every context link", async () => {
		const host = new FakeNoteWriteHost();
		const { writer } = writerWith(host);
		const result = await writer.createRelation(relationInput({ direction: "undirected" }));
		expect(result).toEqual({ status: "complete", resultPath: RESULT });
		expect(host.createCalls).toHaveLength(1);
		expect(host.createCalls[0]).toEqual({
			path: RESULT,
			property: "related",
			targetPaths: [ROW, COLUMN, REQUIRED],
		});
		expect(host.addCalls).toHaveLength(0);
		expect(writer.listJournals()).toEqual([]);
	});

	it("creates the exact directed source to result to target paths", async () => {
		const host = new FakeNoteWriteHost();
		const { writer, saved } = writerWith(host);
		const result = await writer.createRelation(relationInput());
		expect(result.status).toBe("complete");
		expect(host.nativeLinks.get(RESULT)).toEqual(new Set([COLUMN, SECOND_TARGET]));
		expect(host.nativeLinks.get(ROW)).toEqual(new Set([RESULT]));
		expect(host.nativeLinks.get(SECOND_SOURCE)).toEqual(new Set([RESULT]));
		expect(host.createCalls).toHaveLength(1);
		expect(saved[0]?.[0]).toMatchObject({ created: false, resultPath: RESULT });
		expect(writer.listJournals()).toEqual([]);
	});

	it("stops before creation when initial journal persistence fails", async () => {
		const host = new FakeNoteWriteHost();
		const { writer } = writerWith(host, [], async () => {
			throw new Error("Journal storage unavailable.");
		});
		await expect(writer.createRelation(relationInput())).rejects.toThrow("Journal storage unavailable.");
		expect(host.createCalls).toHaveLength(0);
		expect(host.addCalls).toHaveLength(0);
	});

	it("reconciles an acknowledged note after creation without creating it twice", async () => {
		const host = new FakeNoteWriteHost();
		host.failOnce(`after-create:${RESULT}`);
		const { writer } = writerWith(host);
		const partial = await writer.createRelation(relationInput());
		expect(partial.status).toBe("partial");
		expect(writer.listJournals()[0]?.created).toBe(false);
		const recovered = await writer.retryJournal(partial.journalId ?? "");
		expect(recovered.status).toBe("complete");
		expect(host.createCalls).toHaveLength(1);
		expect(host.nativeLinks.get(ROW)).toEqual(new Set([RESULT]));
	});

	it("stops after creation when a source attachment fails and retries only remaining sources", async () => {
		const host = new FakeNoteWriteHost();
		host.failOnce(`add:${SECOND_SOURCE}`);
		const { writer } = writerWith(host);
		const partial = await writer.createRelation(relationInput());
		expect(partial.status).toBe("partial");
		expect(writer.listJournals()[0]?.completedSources).toEqual([ROW]);
		const firstSourceCalls = host.addCalls.filter((call) => call.sourcePath === ROW).length;
		const recovered = await writer.retryJournal(partial.journalId ?? "");
		expect(recovered.status).toBe("complete");
		expect(host.addCalls.filter((call) => call.sourcePath === ROW)).toHaveLength(firstSourceCalls);
		expect(host.addCalls.filter((call) => call.sourcePath === SECOND_SOURCE)).toHaveLength(2);
		expect(host.nativeLinks.get(SECOND_SOURCE)).toEqual(new Set([RESULT]));
		expect(writer.listJournals()).toEqual([]);
	});

	it("chooses a non-conflicting note name and rejects path separators", async () => {
		const host = new FakeNoteWriteHost();
		host.notes.add(RESULT);
		host.nativeLinks.set(RESULT, new Set([COLUMN, SECOND_TARGET]));
		const { writer } = writerWith(host);
		const result = await writer.createRelation(relationInput({ direction: "undirected" }));
		expect(result.resultPath).toBe("Results/Analysis 1.md");
		await expect(writer.createRelation(relationInput({ title: "Bad/Name" }))).rejects.toThrow("without path separators");
	});
});

describe("NoteWriter linking and unlinking", () => {
	it("links an existing undirected note through one source update", async () => {
		const host = new FakeNoteWriteHost();
		host.notes.add(RESULT);
		const { writer } = writerWith(host);
		await writer.linkRelation(relationInput({ direction: "undirected", resultPath: RESULT }));
		expect(host.addCalls).toEqual([{
			sourcePath: RESULT,
			targetPaths: [ROW, COLUMN, REQUIRED],
			property: "related",
		}]);
	});

	it("does not duplicate an existing direct link", async () => {
		const host = new FakeNoteWriteHost();
		const { writer } = writerWith(host);
		await writer.linkDirect(ROW, COLUMN, "related");
		await writer.linkDirect(ROW, COLUMN, "related");
		expect(host.nativeLinks.get(ROW)).toEqual(new Set([COLUMN]));
		expect(host.addCalls).toHaveLength(1);
	});

	it("journals directed linking and unlinking across all required notes", async () => {
		const host = new FakeNoteWriteHost();
		host.notes.add(RESULT);
		const { writer } = writerWith(host);
		await writer.linkRelation(relationInput({ resultPath: RESULT }));
		expect(host.nativeLinks.get(RESULT)).toEqual(new Set([COLUMN, SECOND_TARGET]));
		expect(host.nativeLinks.get(ROW)).toEqual(new Set([RESULT]));
		await writer.unlinkRelation(relationInput({ resultPath: RESULT }));
		expect(host.nativeLinks.get(RESULT)).toEqual(new Set());
		expect(host.nativeLinks.get(ROW)).toEqual(new Set());
		expect(host.nativeLinks.get(SECOND_SOURCE)).toEqual(new Set());
		expect(writer.listJournals()).toEqual([]);
	});

	it("unlinks direct incoming and outgoing relationships at their actual source", async () => {
		const host = new FakeNoteWriteHost();
		host.nativeLinks.set(ROW, new Set([COLUMN]));
		const { writer } = writerWith(host);
		await writer.unlinkDirect(ROW, COLUMN);
		expect(host.nativeLinks.get(ROW)).toEqual(new Set());
	});
});

describe("NoteWriter native file actions and journal maintenance", () => {
	it("renames within the same folder and delegates trash", async () => {
		const host = new FakeNoteWriteHost();
		const { writer } = writerWith(host);
		await expect(writer.rename(ROW, "Ada Lovelace.md")).resolves.toBe("People/Ada Lovelace.md");
		expect(host.renamed).toEqual([{ path: ROW, newPath: "People/Ada Lovelace.md" }]);
		await writer.trash("People/Ada Lovelace.md");
		expect(host.trashed).toEqual(["People/Ada Lovelace.md"]);
	});

	it("rejects rename collisions and leaves the original note untouched", async () => {
		const host = new FakeNoteWriteHost();
		host.notes.add("People/Existing.md");
		const { writer } = writerWith(host);
		await expect(writer.rename(ROW, "Existing")).rejects.toThrow("already exists");
		expect(host.renamed).toEqual([]);
	});

	it("moves pending journal paths after note and ancestor folder renames", async () => {
		const host = new FakeNoteWriteHost();
		host.failOnce(`add:${SECOND_SOURCE}`);
		const { writer } = writerWith(host);
		const partial = await writer.createRelation(relationInput());
		await writer.remapPath("People", "Team");
		const journal = writer.listJournals()[0];
		expect(journal?.completedSources).toEqual(["Team/Ada.md"]);
		expect(journal?.changes.map((change) => change.sourcePath)).toEqual(["Team/Ada.md", "Team/Grace.md"]);
		expect(partial.status).toBe("partial");
	});

	it("keeps completed writes retryable when final reconciliation fails", async () => {
		const host = new FakeNoteWriteHost();
		host.failOnce("reconcile");
		const { writer } = writerWith(host);
		const partial = await writer.createRelation(relationInput());
		expect(partial.status).toBe("partial");
		const adds = host.addCalls.length;
		const recovered = await writer.retryJournal(partial.journalId ?? "");
		expect(recovered.status).toBe("complete");
		expect(host.addCalls).toHaveLength(adds);
		expect(host.reconciled).toHaveLength(2);
	});
});


describe("NoteWriter checkpoint and validation edges", () => {
	it("retries safely when the created checkpoint cannot be persisted", async () => {
		const host = new FakeNoteWriteHost();
		let failed = false;
		const { writer } = writerWith(host, [], async (journals) => {
			if (!failed && journals.some((journal) => journal.created)) {
				failed = true;
				throw new Error("Created checkpoint was not saved.");
			}
		});
		const partial = await writer.createRelation(relationInput());
		expect(partial.status).toBe("partial");
		expect(host.createCalls).toHaveLength(1);
		const recovered = await writer.retryJournal(partial.journalId ?? "");
		expect(recovered.status).toBe("complete");
		expect(host.createCalls).toHaveLength(1);
	});

	it("reconciles a completed source write when its checkpoint cannot be persisted", async () => {
		const host = new FakeNoteWriteHost();
		let failed = false;
		const { writer } = writerWith(host, [], async (journals) => {
			if (!failed && journals.some((journal) => journal.completedSources.includes(ROW))) {
				failed = true;
				throw new Error("Source checkpoint was not saved.");
			}
		});
		const partial = await writer.createRelation(relationInput());
		expect(partial.status).toBe("partial");
		expect(host.nativeLinks.get(ROW)).toEqual(new Set([RESULT]));
		const recovered = await writer.retryJournal(partial.journalId ?? "");
		expect(recovered.status).toBe("complete");
		expect(host.nativeLinks.get(ROW)).toEqual(new Set([RESULT]));
	});

	it("does not adopt a pre-existing note with missing creation targets", async () => {
		const host = new FakeNoteWriteHost();
		host.failOnce(`after-create:${RESULT}`);
		const { writer } = writerWith(host);
		const partial = await writer.createRelation(relationInput());
		host.nativeLinks.set(RESULT, new Set());
		const recovered = await writer.retryJournal(partial.journalId ?? "");
		expect(recovered.status).toBe("partial");
		expect(recovered.error).toContain("cannot be confirmed");
		expect(host.createCalls).toHaveLength(1);
	});

	it("discards only a journal and rejects retries after discard", async () => {
		const host = new FakeNoteWriteHost();
		host.failOnce(`add:${ROW}`);
		const { writer, saved } = writerWith(host);
		const partial = await writer.createRelation(relationInput());
		await writer.discardJournal(partial.journalId ?? "");
		expect(writer.listJournals()).toEqual([]);
		expect(saved[saved.length - 1]).toEqual([]);
		await expect(writer.retryJournal(partial.journalId ?? "")).rejects.toThrow("no longer available");
		expect(host.notes.has(RESULT)).toBe(true);
	});

	it("validates existing result paths and same-path renames", async () => {
		const host = new FakeNoteWriteHost();
		const { writer } = writerWith(host);
		await expect(writer.linkRelation(relationInput())).rejects.toThrow("Choose an existing note");
		await expect(writer.unlinkRelation(relationInput({ direction: "undirected" }))).rejects.toThrow("Choose an existing note");
		await expect(writer.rename(ROW, "Ada")).resolves.toBe(ROW);
		expect(host.renamed).toEqual([]);
	});

	it("compares dates, array lengths, nulls, and object key counts", () => {
		expect(nativeValuesEqual(new Date(0), new Date(0))).toBe(true);
		expect(nativeValuesEqual(new Date(0), new Date(1))).toBe(false);
		expect(nativeValuesEqual([1], [1, 2])).toBe(false);
		expect(nativeValuesEqual(null, {})).toBe(false);
		expect(nativeValuesEqual({ one: 1 }, { one: 1, two: 2 })).toBe(false);
	});

	it("skips journal remapping when no stored path is affected", async () => {
		const host = new FakeNoteWriteHost();
		host.failOnce(`add:${ROW}`);
		const { writer, saved } = writerWith(host);
		await writer.createRelation(relationInput());
		const saves = saved.length;
		await writer.remapPath("Unrelated", "Elsewhere");
		expect(saved).toHaveLength(saves);
	});
});


describe("NoteWriter bulk writes", () => {
	it("creates independent results with unique paths and per-operation reports", async () => {
		const host = new FakeNoteWriteHost();
		const { writer } = writerWith(host);
		const operations: Array<BulkWriteOperation> = ["First cell", "Second cell"].map((label, index) => ({
			key: `cell-${index}`,
			label,
			type: "create-relation",
			input: relationInput({
				direction: "undirected",
				sourcePaths: [],
				targetPaths: [],
				contextPaths: [index === 0 ? ROW : SECOND_SOURCE, COLUMN],
			}),
		}));
		const results = await writer.writeBatch(operations);
		expect(results).toEqual([
			{ key: "cell-0", label: "First cell", status: "complete", resultPath: "Results/Analysis.md" },
			{ key: "cell-1", label: "Second cell", status: "complete", resultPath: "Results/Analysis 1.md" },
		]);
		expect(host.createCalls).toHaveLength(2);
		expect(host.nativeLinks.get("Results/Analysis.md")).toEqual(new Set([ROW, COLUMN]));
		expect(host.nativeLinks.get("Results/Analysis 1.md")).toEqual(new Set([SECOND_SOURCE, COLUMN]));
	});

	it("continues after validation failures and partial journaled writes", async () => {
		const host = new FakeNoteWriteHost();
		host.failOnce(`add:${ROW}`);
		const { writer } = writerWith(host);
		const results = await writer.writeBatch([
			{
				key: "invalid",
				label: "Invalid name",
				type: "create-relation",
				input: relationInput({ direction: "undirected", title: "Bad/Name" }),
			},
			{
				key: "partial",
				label: "Directed cell",
				type: "create-relation",
				input: relationInput({ title: "Directed" }),
			},
			{
				key: "complete",
				label: "Undirected cell",
				type: "create-relation",
				input: relationInput({ direction: "undirected", title: "Undirected" }),
			},
		]);
		expect(results.map((result) => result.status)).toEqual(["failed", "partial", "complete"]);
		expect(results[0]?.error).toContain("without path separators");
		expect(results[1]?.error).toContain(`Could not add links in ${ROW}`);
		expect(host.createCalls.map((call) => call.path)).toEqual([
			"Results/Directed.md",
			"Results/Undirected.md",
		]);
		expect(writer.listJournals()).toHaveLength(1);
	});

	it("moves selected notes to trash sequentially and continues after failures", async () => {
		const host = new FakeNoteWriteHost();
		host.notes.add(RESULT);
		host.failOnce(`trash:${SECOND_SOURCE}`);
		const { writer } = writerWith(host);
		const results = await writer.writeBatch([
			{ key: "first", label: ROW, type: "trash-note", path: ROW },
			{ key: "second", label: SECOND_SOURCE, type: "trash-note", path: SECOND_SOURCE },
			{ key: "third", label: RESULT, type: "trash-note", path: RESULT },
		]);
		expect(results).toEqual([
			{ key: "first", label: ROW, status: "complete", resultPath: ROW },
			{ key: "second", label: SECOND_SOURCE, status: "failed", error: `Could not trash ${SECOND_SOURCE}.` },
			{ key: "third", label: RESULT, status: "complete", resultPath: RESULT },
		]);
		expect(host.trashed).toEqual([ROW, RESULT]);
		expect(host.notes.has(SECOND_SOURCE)).toBe(true);
		expect(host.addCalls).toEqual([]);
		expect(host.removeCalls).toEqual([]);
	});

	it("reports mixed direct and relation unlink failures without stopping later work", async () => {
		const host = new FakeNoteWriteHost();
		host.notes.add(RESULT);
		host.nativeLinks.set(RESULT, new Set([ROW, COLUMN, REQUIRED]));
		host.nativeLinks.set(ROW, new Set([COLUMN]));
		host.failOnce(`remove:${ROW}`);
		const { writer } = writerWith(host);
		const results = await writer.writeBatch([
			{ key: "direct", label: "Direct link", type: "unlink-direct", sourcePath: ROW, targetPath: COLUMN },
			{
				key: "relation",
				label: "Relation result",
				type: "unlink-relation",
				input: relationInput({ direction: "undirected", resultPath: RESULT }),
			},
		]);
		expect(results.map((result) => result.status)).toEqual(["failed", "complete"]);
		expect(host.nativeLinks.get(RESULT)).toEqual(new Set());
	});
});
