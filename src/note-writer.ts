import { createNullRecord } from "./model";
import type {
	DirectedWriteJournal,
	DirectedWriteResult,
	NativeLinkChange,
	NativePropertyValue,
	UnknownRecord,
} from "./model";

export interface NoteWriteHost {
	noteExists(path: string): boolean;
	newNoteFolder(sourcePath: string, newFilePath: string, override: string): string;
	createNote(path: string, property: string, targetPaths: Array<string>): Promise<void>;
	hasAllLinks(sourcePath: string, targetPaths: Array<string>): Promise<boolean>;
	processFrontMatter(path: string, mutate: (frontmatter: UnknownRecord) => void): Promise<void>;
	addLinks(sourcePath: string, targetPaths: Array<string>, property: string): Promise<void>;
	removeLinks(sourcePath: string, targetPaths: Array<string>): Promise<void>;
	renameNote(path: string, newPath: string): Promise<void>;
	trashNote(path: string): Promise<void>;
	reconcile(paths: Array<string>): Promise<void>;
}

export interface RelationWriteInput {
	documentPath: string;
	resultPath?: string;
	title?: string;
	direction: "directed" | "undirected";
	sourcePaths: Array<string>;
	targetPaths: Array<string>;
	contextPaths: Array<string>;
	property: string;
	newNoteFolder: string;
}

export interface PropertyWriteInput {
	path: string;
	property: string;
	expected: unknown;
	value: NativePropertyValue;
}

interface BulkWriteBase {
	key: string;
	label: string;
}

export type BulkWriteOperation = BulkWriteBase &
	(
		| { type: "create-relation"; input: RelationWriteInput }
		| { type: "unlink-relation"; input: RelationWriteInput }
		| { type: "unlink-direct"; sourcePath: string; targetPath: string }
		| { type: "trash-note"; path: string }
	);

export interface BulkWriteResult extends BulkWriteBase {
	status: "complete" | "partial" | "failed";
	resultPath?: string;
	error?: string;
}

export class PropertyConflictError extends Error {
	constructor(
		readonly path: string,
		readonly property: string,
		readonly actual: unknown,
	) {
		super(`${property} changed externally in ${path}.`);
		this.name = "PropertyConflictError";
	}
}

const errorMessage = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

const ownValue = (frontmatter: UnknownRecord, property: string): unknown =>
	Object.prototype.hasOwnProperty.call(frontmatter, property) ? frontmatter[property] : undefined;

const cloneValue = (value: unknown): unknown => {
	if (Array.isArray(value)) {
		return value.map(cloneValue);
	}
	if (typeof value === "object" && value !== null) {
		if (value instanceof Date) {
			return new Date(value.getTime());
		}
		const clone = createNullRecord<unknown>();
		for (const [key, item] of Object.entries(value)) {
			clone[key] = cloneValue(item);
		}
		return clone;
	}
	return value;
};

export const nativeValuesEqual = (left: unknown, right: unknown): boolean => {
	if (Object.is(left, right)) {
		return true;
	}
	if (Array.isArray(left) || Array.isArray(right)) {
		return Array.isArray(left) && Array.isArray(right) &&
			left.length === right.length && left.every((item, index) => nativeValuesEqual(item, right[index]));
	}
	if (left instanceof Date || right instanceof Date) {
		return left instanceof Date && right instanceof Date && left.getTime() === right.getTime();
	}
	if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) {
		return false;
	}
	const leftEntries = Object.entries(left);
	const rightEntries = Object.entries(right);
	return leftEntries.length === rightEntries.length && leftEntries.every(([key, value]) =>
		Object.prototype.hasOwnProperty.call(right, key) &&
			nativeValuesEqual(value, Object.getOwnPropertyDescriptor(right, key)?.value),
	);
};

const uniquePaths = (paths: Array<string>): Array<string> => [...new Set(paths)];

const cleanTitle = (title: string): string => {
	const cleaned = title.trim().replace(/\.md$/i, "");
	if (!cleaned || cleaned === "." || cleaned === ".." || /[/\\\0]/.test(cleaned)) {
		throw new Error("Enter a note name without path separators.");
	}
	return cleaned;
};

const changesFor = (
	resultPath: string,
	direction: "directed" | "undirected",
	sourcePaths: Array<string>,
	targetPaths: Array<string>,
	contextPaths: Array<string>,
	includeTargets: boolean,
): Array<NativeLinkChange> => {
	if (direction === "undirected") {
		return [{ sourcePath: resultPath, targetPaths: uniquePaths(contextPaths) }];
	}
	const changes = new Map<string, Set<string>>();
	const add = (sourcePath: string, targetPaths: Array<string>): void => {
		const existing = changes.get(sourcePath) ?? new Set<string>();
		for (const targetPath of targetPaths) {
			existing.add(targetPath);
		}
		changes.set(sourcePath, existing);
	};
	if (includeTargets) {
		add(resultPath, targetPaths);
	}
	for (const sourcePath of uniquePaths(sourcePaths)) {
		add(sourcePath, [resultPath]);
	}
	return [...changes].map(([sourcePath, targets]) => ({ sourcePath, targetPaths: [...targets] }));
};

export class NoteWriter {
	private readonly journals = new Map<string, DirectedWriteJournal>();
	private readonly noteQueues = new Map<string, Promise<void>>();
	private journalPersistence: Promise<void> = Promise.resolve();
	private nextJournalId = 1;

	constructor(
		private readonly host: NoteWriteHost,
		initialJournals: Array<DirectedWriteJournal>,
		private readonly onJournalsChange: (journals: Array<DirectedWriteJournal>) => Promise<void>,
	) {
		for (const journal of initialJournals) {
			this.journals.set(journal.id, journal);
		}
	}

	listJournals = (): Array<DirectedWriteJournal> => [...this.journals.values()].map((journal) => ({
		...journal,
		createTargets: [...journal.createTargets],
		changes: journal.changes.map((change) => ({ ...change, targetPaths: [...change.targetPaths] })),
		completedSources: [...journal.completedSources],
	}));

	async editProperty(input: PropertyWriteInput): Promise<void> {
		await this.serialize(input.path, async () => {
			await this.host.processFrontMatter(input.path, (frontmatter) => {
				const actual = ownValue(frontmatter, input.property);
				if (!nativeValuesEqual(actual, input.expected)) {
					throw new PropertyConflictError(input.path, input.property, cloneValue(actual));
				}
				frontmatter[input.property] = input.value;
			});
			await this.host.reconcile([input.path]);
		});
	}

	async createRelation(input: RelationWriteInput): Promise<DirectedWriteResult> {
		if (!input.title) {
			throw new Error("Enter a note name.");
		}
		const resultPath = this.availableNotePath(input.documentPath, input.title, input.newNoteFolder);
		if (input.direction === "undirected") {
			await this.host.createNote(resultPath, input.property, uniquePaths(input.contextPaths));
			await this.host.reconcile([resultPath, ...input.contextPaths]);
			return { status: "complete", resultPath };
		}
		const journal: DirectedWriteJournal = {
			id: this.allocateJournalId(),
			documentPath: input.documentPath,
			operation: "create",
			resultPath,
			property: input.property,
			created: false,
			createTargets: uniquePaths(input.targetPaths),
			changes: changesFor(resultPath, "directed", input.sourcePaths, [], [], false),
			completedSources: [],
		};
		await this.putJournal(journal);
		return this.executeJournal(journal.id);
	}

	async linkRelation(input: RelationWriteInput): Promise<DirectedWriteResult> {
		const resultPath = this.requireResultPath(input);
		if (input.direction === "undirected") {
			await this.serialize(resultPath, async () => {
				await this.host.addLinks(resultPath, uniquePaths(input.contextPaths), input.property);
				await this.host.reconcile([resultPath, ...input.contextPaths]);
			});
			return { status: "complete", resultPath };
		}
		const journal: DirectedWriteJournal = {
			id: this.allocateJournalId(),
			documentPath: input.documentPath,
			operation: "link",
			resultPath,
			property: input.property,
			created: true,
			createTargets: [],
			changes: changesFor(resultPath, "directed", input.sourcePaths, input.targetPaths, [], true),
			completedSources: [],
		};
		await this.putJournal(journal);
		return this.executeJournal(journal.id);
	}

	async unlinkRelation(input: RelationWriteInput): Promise<DirectedWriteResult> {
		const resultPath = this.requireResultPath(input);
		if (input.direction === "undirected") {
			await this.serialize(resultPath, async () => {
				await this.host.removeLinks(resultPath, uniquePaths(input.contextPaths));
				await this.host.reconcile([resultPath, ...input.contextPaths]);
			});
			return { status: "complete", resultPath };
		}
		const journal: DirectedWriteJournal = {
			id: this.allocateJournalId(),
			documentPath: input.documentPath,
			operation: "unlink",
			resultPath,
			property: input.property,
			created: true,
			createTargets: [],
			changes: changesFor(resultPath, "directed", input.sourcePaths, input.targetPaths, [], true),
			completedSources: [],
		};
		await this.putJournal(journal);
		return this.executeJournal(journal.id);
	}

	async linkDirect(sourcePath: string, targetPath: string, property: string): Promise<void> {
		await this.serialize(sourcePath, async () => {
			await this.host.addLinks(sourcePath, [targetPath], property);
			await this.host.reconcile([sourcePath, targetPath]);
		});
	}

	async unlinkDirect(sourcePath: string, targetPath: string): Promise<void> {
		await this.serialize(sourcePath, async () => {
			await this.host.removeLinks(sourcePath, [targetPath]);
			await this.host.reconcile([sourcePath, targetPath]);
		});
	}

	async writeBatch(operations: Array<BulkWriteOperation>): Promise<Array<BulkWriteResult>> {
		const results: Array<BulkWriteResult> = [];
		for (const operation of operations) {
			try {
				if (operation.type === "trash-note") {
					await this.trash(operation.path);
					results.push({
						key: operation.key,
						label: operation.label,
						status: "complete",
						resultPath: operation.path,
					});
					continue;
				}
				if (operation.type === "unlink-direct") {
					await this.unlinkDirect(operation.sourcePath, operation.targetPath);
					results.push({
						key: operation.key,
						label: operation.label,
						status: "complete",
						resultPath: operation.targetPath,
					});
					continue;
				}
				const result = operation.type === "create-relation"
					? await this.createRelation(operation.input)
					: await this.unlinkRelation(operation.input);
				results.push({
					key: operation.key,
					label: operation.label,
					status: result.status,
					resultPath: result.resultPath,
					...(result.error ? { error: result.error } : {}),
				});
			} catch (error) {
				results.push({
					key: operation.key,
					label: operation.label,
					status: "failed",
					error: errorMessage(error),
				});
			}
		}
		return results;
	}

	async rename(path: string, title: string): Promise<string> {
		const filename = `${cleanTitle(title)}.md`;
		const separator = path.lastIndexOf("/");
		const newPath = `${separator < 0 ? "" : path.slice(0, separator + 1)}${filename}`;
		if (newPath === path) {
			return path;
		}
		if (this.host.noteExists(newPath)) {
			throw new Error(`A note already exists at ${newPath}.`);
		}
		await this.host.renameNote(path, newPath);
		return newPath;
	}

	async trash(path: string): Promise<void> {
		await this.host.trashNote(path);
	}

	async retryJournal(id: string): Promise<DirectedWriteResult> {
		const journal = this.journals.get(id);
		if (!journal) {
			throw new Error("The write journal is no longer available.");
		}
		return this.executeJournal(id);
	}

	async discardJournal(id: string): Promise<void> {
		const next = this.listJournals().filter((journal) => journal.id !== id);
		await this.persistJournals(next);
		this.journals.delete(id);
	}

	async remapPath(oldPath: string, newPath: string): Promise<void> {
		const affected = (path: string): boolean => path === oldPath || path.startsWith(`${oldPath}/`);
		if (![...this.journals.values()].some((journal) =>
			affected(journal.documentPath) || affected(journal.resultPath) ||
			journal.createTargets.some(affected) || journal.completedSources.some(affected) ||
			journal.changes.some((change) => affected(change.sourcePath) || change.targetPaths.some(affected))
		)) {
			return;
		}
		const remap = (path: string): string => affected(path)
			? `${newPath}${path.slice(oldPath.length)}`
			: path;
		const next = this.listJournals().map((journal) => ({
			...journal,
			documentPath: remap(journal.documentPath),
			resultPath: remap(journal.resultPath),
			createTargets: journal.createTargets.map(remap),
			completedSources: journal.completedSources.map(remap),
			changes: journal.changes.map((change) => ({
				sourcePath: remap(change.sourcePath),
				targetPaths: change.targetPaths.map(remap),
			})),
		}));
		await this.persistJournals(next);
		this.journals.clear();
		for (const journal of next) {
			this.journals.set(journal.id, journal);
		}
	}

	private requireResultPath(input: RelationWriteInput): string {
		if (!input.resultPath) {
			throw new Error("Choose an existing note.");
		}
		return input.resultPath;
	}

	private availableNotePath(documentPath: string, title: string, override: string): string {
		const filename = `${cleanTitle(title)}.md`;
		const folder = this.host.newNoteFolder(documentPath, filename, override).replace(/^\/+|\/+$/g, "");
		const base = folder ? `${folder}/${filename}` : filename;
		if (!this.host.noteExists(base)) {
			return base;
		}
		const stem = filename.slice(0, -3);
		for (let suffix = 1; ; suffix += 1) {
			const candidate = folder ? `${folder}/${stem} ${suffix}.md` : `${stem} ${suffix}.md`;
			if (!this.host.noteExists(candidate)) {
				return candidate;
			}
		}
	}

	private allocateJournalId(): string {
		return `write-${Date.now().toString(36)}-${this.nextJournalId++}`;
	}

	private async executeJournal(id: string): Promise<DirectedWriteResult> {
		let journal = this.journals.get(id);
		if (!journal) {
			throw new Error("The write journal is no longer available.");
		}
		try {
			if (!journal.created) {
				if (this.host.noteExists(journal.resultPath)) {
					if (!journal.createTargets.length || !await this.host.hasAllLinks(journal.resultPath, journal.createTargets)) {
						throw new Error(`${journal.resultPath} already exists and cannot be confirmed as the created result.`);
					}
				} else {
					await this.host.createNote(journal.resultPath, journal.property, journal.createTargets);
				}
				await this.updateJournal(id, (current) => ({ ...current, created: true, lastError: undefined }));
			}
			for (const change of journal.changes) {
				const current = this.journals.get(id);
				if (!current) {
					throw new Error("The write journal was discarded during recovery.");
				}
				if (current.completedSources.includes(change.sourcePath)) {
					continue;
				}
				await this.serialize(change.sourcePath, async () => {
					if (current.operation === "unlink") {
						await this.host.removeLinks(change.sourcePath, change.targetPaths);
					} else {
						await this.host.addLinks(change.sourcePath, change.targetPaths, current.property);
					}
				});
				await this.updateJournal(id, (latest) => ({
					...latest,
					completedSources: [...latest.completedSources, change.sourcePath],
					lastError: undefined,
				}));
			}
			const completed = this.journals.get(id);
			if (!completed) {
				throw new Error("The write journal was discarded during recovery.");
			}
			const affected = uniquePaths([
				completed.resultPath,
				...completed.createTargets,
				...completed.changes.flatMap((change) => [change.sourcePath, ...change.targetPaths]),
			]);
			await this.host.reconcile(affected);
			await this.discardJournal(id);
			return { status: "complete", resultPath: completed.resultPath };
		} catch (error) {
			const message = errorMessage(error);
			try {
				await this.updateJournal(id, (current) => ({ ...current, lastError: message }));
			} catch (journalError) {
				console.error("HyperRelate could not record the write failure in its journal", journalError);
			}
			return { status: "partial", resultPath: journal.resultPath, journalId: id, error: message };
		}
	}

	private async updateJournal(
		id: string,
		update: (journal: DirectedWriteJournal) => DirectedWriteJournal,
	): Promise<void> {
		const current = this.journals.get(id);
		if (!current) {
			throw new Error("The write journal is no longer available.");
		}
		const updated = update(current);
		const next = this.listJournals().map((journal) => journal.id === id ? updated : journal);
		await this.persistJournals(next);
		this.journals.set(id, updated);
	}

	private async putJournal(journal: DirectedWriteJournal): Promise<void> {
		this.journals.set(journal.id, journal);
		try {
			await this.persistJournals(this.listJournals());
		} catch (error) {
			this.journals.delete(journal.id);
			throw error;
		}
	}

	private async persistJournals(journals: Array<DirectedWriteJournal>): Promise<void> {
		const snapshot = journals.map((journal) => ({
			...journal,
			createTargets: [...journal.createTargets],
			changes: journal.changes.map((change) => ({ ...change, targetPaths: [...change.targetPaths] })),
			completedSources: [...journal.completedSources],
		}));
		const persistence = this.journalPersistence.catch(() => undefined).then(() => this.onJournalsChange(snapshot));
		this.journalPersistence = persistence;
		await persistence;
	}

	private async serialize<TResult>(path: string, operation: () => Promise<TResult>): Promise<TResult> {
		const previous = this.noteQueues.get(path) ?? Promise.resolve();
		const result = previous.catch(() => undefined).then(operation);
		const settled = result.then(() => undefined, () => undefined);
		this.noteQueues.set(path, settled);
		try {
			return await result;
		} finally {
			if (this.noteQueues.get(path) === settled) {
				this.noteQueues.delete(path);
			}
		}
	}
}
