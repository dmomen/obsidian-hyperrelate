import {
	App,
	CachedMetadata,
	normalizePath,
	stringifyYaml,
	TFile,
	TFolder,
} from "obsidian";
import { extractLinkpath } from "./document";
import { createNullRecord } from "./model";
import type { UnknownRecord } from "./model";
import type { NoteWriteHost } from "./note-writer";

const markdownLinkpath = (value: string): string | undefined => {
	const trimmed = value.trim();
	if (/^!?\[\[[^\]]+\]\]$/.test(trimmed)) {
		return extractLinkpath(trimmed);
	}
	const match = /^!?\[[^\]]*\]\(([^)]+)\)$/.exec(trimmed);
	if (!match?.[1]) {
		return undefined;
	}
	const destination = match[1].trim().replace(/^<|>$/g, "").split("#")[0]?.trim() ?? "";
	try {
		return decodeURIComponent(destination);
	} catch {
		return destination;
	}
};

const isRecord = (value: unknown): value is UnknownRecord =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const REMOVE_VALUE = Symbol("remove-native-link");

export class ObsidianNoteWriteHost implements NoteWriteHost {
	constructor(
		private readonly app: App,
		readonly reconcile: (paths: Array<string>) => Promise<void>,
	) {}

	noteExists(path: string): boolean {
		return this.app.vault.getAbstractFileByPath(normalizePath(path)) !== null;
	}

	newNoteFolder(sourcePath: string, newFilePath: string, override: string): string {
		if (override.trim()) {
			const path = normalizePath(override.trim());
			const folder = path === "/" ? this.app.vault.getRoot() : this.app.vault.getAbstractFileByPath(path);
			if (!(folder instanceof TFolder)) {
				throw new Error(`The configured new-note folder does not exist: ${path}.`);
			}
			return folder.path;
		}
		return this.app.fileManager.getNewFileParent(sourcePath, newFilePath).path;
	}

	async createNote(path: string, property: string, targetPaths: Array<string>): Promise<void> {
		const links = targetPaths.map((targetPath) => this.linkText(path, targetPath));
		const frontmatter: UnknownRecord = { [property]: links };
		await this.app.vault.create(path, `---\n${stringifyYaml(frontmatter)}---\n`);
	}

	async hasAllLinks(sourcePath: string, targetPaths: Array<string>): Promise<boolean> {
		const outgoing = this.outgoingTargets(sourcePath);
		return targetPaths.every((targetPath) => outgoing.has(targetPath));
	}

	async processFrontMatter(path: string, mutate: (frontmatter: UnknownRecord) => void): Promise<void> {
		const file = this.markdownFile(path);
		await this.app.fileManager.processFrontMatter(file, mutate);
	}

	async addLinks(sourcePath: string, targetPaths: Array<string>, property: string): Promise<void> {
		if (!targetPaths.length) {
			return;
		}
		const file = this.markdownFile(sourcePath);
		const outgoing = this.outgoingTargets(sourcePath);
		const missing = [...new Set(targetPaths)].filter((targetPath) => !outgoing.has(targetPath));
		if (!missing.length) {
			return;
		}
		const links = missing.map((targetPath) => this.linkText(sourcePath, targetPath));
		await this.app.fileManager.processFrontMatter(file, (frontmatter: UnknownRecord) => {
			if (!Object.prototype.hasOwnProperty.call(frontmatter, property)) {
				frontmatter[property] = links;
				return;
			}
			const current = frontmatter[property];
			if (Array.isArray(current)) {
				current.push(...links);
				return;
			}
			if (typeof current === "string" && markdownLinkpath(current) !== undefined) {
				frontmatter[property] = [current, ...links];
				return;
			}
			throw new Error(`${property} in ${sourcePath} is not a native link or link list.`);
		});
	}

	async removeLinks(sourcePath: string, targetPaths: Array<string>): Promise<void> {
		if (!targetPaths.length) {
			return;
		}
		const file = this.markdownFile(sourcePath);
		const targets = new Set(targetPaths);
		const cache = this.app.metadataCache.getFileCache(file) ?? {};
		await this.app.vault.process(file, (source) => {
			const ranges = [...(cache.links ?? []), ...(cache.embeds ?? [])]
				.filter((reference) => {
					const destination = this.app.metadataCache.getFirstLinkpathDest(reference.link, sourcePath);
					return destination instanceof TFile && targets.has(destination.path);
				})
				.map((reference) => ({
					start: reference.position.start.offset,
					end: reference.position.end.offset,
					original: reference.original,
				}))
				.sort((left, right) => right.start - left.start);
			let next = source;
			for (const range of ranges) {
				if (next.slice(range.start, range.end) !== range.original) {
					throw new Error(`The note changed while unlinking ${sourcePath}. Retry the unlink.`);
				}
				next = `${next.slice(0, range.start)}${next.slice(range.end)}`;
			}
			return next;
		});
		await this.app.fileManager.processFrontMatter(file, (frontmatter: UnknownRecord) => {
			for (const [key, value] of Object.entries(frontmatter)) {
				const next = this.removeFrontmatterLinks(value, sourcePath, targets);
				if (next === REMOVE_VALUE) {
					delete frontmatter[key];
				} else {
					frontmatter[key] = next;
				}
			}
		});
	}

	async renameNote(path: string, newPath: string): Promise<void> {
		await this.app.fileManager.renameFile(this.markdownFile(path), newPath);
	}

	async trashNote(path: string): Promise<void> {
		const file = this.markdownFile(path);
		if (!await this.app.fileManager.trashFile(file)) {
			throw new Error(`The note could not be moved to trash: ${path}.`);
		}
	}

	private markdownFile(path: string): TFile {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile) || file.extension !== "md") {
			throw new Error(`The note does not exist: ${path}.`);
		}
		return file;
	}

	private linkText(sourcePath: string, targetPath: string): string {
		const target = this.markdownFile(targetPath);
		return `[[${this.app.metadataCache.fileToLinktext(target, sourcePath)}]]`;
	}

	private outgoingTargets(sourcePath: string): Set<string> {
		const file = this.markdownFile(sourcePath);
		const cache = this.app.metadataCache.getFileCache(file) ?? {};
		return this.cachedTargets(cache, sourcePath);
	}

	private cachedTargets(cache: CachedMetadata, sourcePath: string): Set<string> {
		const targets = new Set<string>();
		for (const reference of [
			...(cache.frontmatterLinks ?? []),
			...(cache.links ?? []),
			...(cache.embeds ?? []),
		]) {
			const destination = this.app.metadataCache.getFirstLinkpathDest(reference.link, sourcePath);
			if (destination instanceof TFile && destination.extension === "md") {
				targets.add(destination.path);
			}
		}
		return targets;
	}

	private removeFrontmatterLinks(
		value: unknown,
		sourcePath: string,
		targets: ReadonlySet<string>,
	): unknown {
		if (typeof value === "string") {
			const linkpath = markdownLinkpath(value);
			if (linkpath === undefined) {
				return value;
			}
			const destination = this.app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath);
			return destination instanceof TFile && targets.has(destination.path) ? REMOVE_VALUE : value;
		}
		if (Array.isArray(value)) {
			return value.flatMap((item) => {
				const next = this.removeFrontmatterLinks(item, sourcePath, targets);
				return next === REMOVE_VALUE ? [] : [next];
			});
		}
		if (isRecord(value)) {
			const next = createNullRecord<unknown>();
			for (const [key, item] of Object.entries(value)) {
				const child = this.removeFrontmatterLinks(item, sourcePath, targets);
				if (child !== REMOVE_VALUE) {
					next[key] = child;
				}
			}
			return next;
		}
		return value;
	}
}
