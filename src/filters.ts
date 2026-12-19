import { FILE_PROPERTIES } from "./model";
import type {
	CandidateFilter,
	FileProperty,
	GraphSnapshot,
	NoteRecord,
	PropertyCondition,
	PropertyOperator,
} from "./model";

const normalizeFolder = (folder: string): string =>
	folder.trim().replace(/^\/+|\/+$/g, "");

const inFolder = (note: NoteRecord, folder: string): boolean => {
	const normalized = normalizeFolder(folder);
	return (
		normalized.length === 0 ||
		note.folder === normalized ||
		note.folder.startsWith(`${normalized}/`)
	);
};

const hasTag = (note: NoteRecord, tag: string): boolean => {
	const normalized = tag.startsWith("#") ? tag : `#${tag}`;
	return note.tags.includes(normalized);
};

const valuesEqual = (left: unknown, right: unknown): boolean => {
	if (left === right) {
		return true;
	}
	if (Array.isArray(left) || typeof left === "object" || Array.isArray(right) || typeof right === "object") {
		return JSON.stringify(left) === JSON.stringify(right);
	}
	return false;
};

const compare = (left: unknown, right: unknown, operator: PropertyOperator): boolean => {
	if (typeof left === "number" && typeof right === "number") {
		switch (operator) {
			case "lt":
				return left < right;
			case "lte":
				return left <= right;
			case "gt":
				return left > right;
			case "gte":
				return left >= right;
			default:
				return false;
		}
	}
	if (typeof left === "string" && typeof right === "string") {
		switch (operator) {
			case "lt":
				return left < right;
			case "lte":
				return left <= right;
			case "gt":
				return left > right;
			case "gte":
				return left >= right;
			default:
				return false;
		}
	}
	return false;
};

const containsValue = (left: unknown, right: unknown): boolean => {
	if (Array.isArray(left)) {
		return left.some((item) => valuesEqual(item, right));
	}
	if (typeof left === "string" && typeof right === "string") {
		return left.toLocaleLowerCase().includes(right.toLocaleLowerCase());
	}
	return false;
};

const matchesCondition = (
	exists: boolean,
	actual: unknown,
	condition: PropertyCondition,
): boolean => {
	switch (condition.operator) {
		case "exists":
			return exists;
		case "not-exists":
			return !exists;
		case "eq":
			return exists && valuesEqual(actual, condition.value);
		case "neq":
			return !exists || !valuesEqual(actual, condition.value);
		case "contains":
			return exists && containsValue(actual, condition.value);
		case "lt":
		case "lte":
		case "gt":
		case "gte":
			return exists && compare(actual, condition.value, condition.operator);
	}
};

export const matchesPropertyCondition = (
	note: NoteRecord,
	condition: PropertyCondition,
): boolean => {
	const exists = Object.prototype.hasOwnProperty.call(note.frontmatter, condition.property);
	return matchesCondition(exists, note.frontmatter[condition.property], condition);
};

export const isFileProperty = (property: string): property is FileProperty =>
	FILE_PROPERTIES.some((candidate) => candidate === property);

export const filePropertyValue = (
	note: NoteRecord,
	property: FileProperty,
	graph?: GraphSnapshot,
): unknown => {
	switch (property) {
		case "links":
			return graph?.outgoing(note.path).length;
		case "backlinks":
			return graph?.incoming(note.path).length;
		default:
			return note[property];
	}
};

export const matchesFileCondition = (
	note: NoteRecord,
	condition: PropertyCondition,
	graph?: GraphSnapshot,
): boolean => {
	if (!isFileProperty(condition.property)) {
		return false;
	}
	const actual = filePropertyValue(note, condition.property, graph);
	return matchesCondition(actual !== undefined, actual, condition);
};

export const matchesCandidate = (
	note: NoteRecord,
	filter?: CandidateFilter,
	graph?: GraphSnapshot,
): boolean => {
	if (!filter) {
		return true;
	}
	if (filter.includedFolders?.length && !filter.includedFolders.some((folder) => inFolder(note, folder))) {
		return false;
	}
	if (filter.excludedFolders?.some((folder) => inFolder(note, folder))) {
		return false;
	}
	if (filter.requiredTags?.some((tag) => !hasTag(note, tag))) {
		return false;
	}
	if (filter.excludedTags?.some((tag) => hasTag(note, tag))) {
		return false;
	}
	if (
		filter.requiredProperties?.some(
			(property) => !Object.prototype.hasOwnProperty.call(note.frontmatter, property),
		)
	) {
		return false;
	}
	if (
		filter.excludedProperties?.some((property) =>
			Object.prototype.hasOwnProperty.call(note.frontmatter, property),
		)
	) {
		return false;
	}
	if (filter.properties?.some((condition) => !matchesPropertyCondition(note, condition))) {
		return false;
	}
	if (filter.file?.some((condition) => !matchesFileCondition(note, condition, graph))) {
		return false;
	}
	if (
		filter.pathContains &&
		!note.path.toLocaleLowerCase().includes(filter.pathContains.toLocaleLowerCase())
	) {
		return false;
	}
	if (
		filter.nameContains &&
		!note.name.toLocaleLowerCase().includes(filter.nameContains.toLocaleLowerCase())
	) {
		return false;
	}
	if (filter.and?.some((group) => !matchesCandidate(note, group, graph))) {
		return false;
	}
	if (filter.or !== undefined && !filter.or.some((group) => matchesCandidate(note, group, graph))) {
		return false;
	}
	if (filter.not !== undefined && matchesCandidate(note, filter.not, graph)) {
		return false;
	}
	return true;
};
