import { createNullRecord, FILE_PROPERTIES, isUnknownArray } from "./model";
import type {
	CandidateFilter,
	DocumentDiagnostic,
	DocumentParseResult,
	FolderResolution,
	LinkResolution,
	MatrixColumn,
	MatrixDocument,
	PropertyOperator,
	ResolvedDocumentLinks,
	UnknownRecord,
} from "./model";

const PROPERTY_OPERATORS: ReadonlyArray<PropertyOperator> = [
	"eq",
	"neq",
	"lt",
	"lte",
	"gt",
	"gte",
	"contains",
	"exists",
	"not-exists",
];

const isRecord = (value: unknown): value is UnknownRecord =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
	typeof value === "string" && value.trim().length > 0;

const isStringArray = (value: unknown): value is Array<string> =>
	Array.isArray(value) && value.every((item) => typeof item === "string");

const isOccurrenceKey = (value: string): boolean => {
	try {
		const parsed: unknown = JSON.parse(value);
		return Array.isArray(parsed) && parsed.length > 0 && parsed.every((segment) =>
			typeof segment === "string" && /^(?:f|n):.+/.test(segment),
		);
	} catch {
		return false;
	}
};

const validateStringArray = (
	value: unknown,
	path: string,
	diagnostics: Array<DocumentDiagnostic>,
): void => {
	if (value !== undefined && !isStringArray(value)) {
		diagnostics.push({ message: `${path} must be an array of strings.` });
	}
};

const validatePropertyConditions = (
	value: unknown,
	path: string,
	diagnostics: Array<DocumentDiagnostic>,
	file = false,
): void => {
	if (value === undefined) {
		return;
	}
	if (!Array.isArray(value)) {
		diagnostics.push({ message: `${path} must be an array.` });
		return;
	}
	value.forEach((condition, index) => {
		const conditionPath = `${path}[${index}]`;
		if (!isRecord(condition)) {
			diagnostics.push({ message: `${conditionPath} must be an object.` });
			return;
		}
		if (!isNonEmptyString(condition.property)) {
			diagnostics.push({ message: `${conditionPath}.property is required.` });
		} else if (file && !FILE_PROPERTIES.some((property) => property === condition.property)) {
			diagnostics.push({ message: `${conditionPath}.property is not a supported file attribute.` });
		}
		if (
			typeof condition.operator !== "string" ||
			!PROPERTY_OPERATORS.some((operator) => operator === condition.operator)
		) {
			diagnostics.push({ message: `${conditionPath}.operator is not supported.` });
		} else if (
			condition.operator !== "exists" &&
			condition.operator !== "not-exists" &&
			!("value" in condition)
		) {
			diagnostics.push({ message: `${conditionPath}.value is required.` });
		}
	});
};

const validateFilter = (
	value: unknown,
	path: string,
	diagnostics: Array<DocumentDiagnostic>,
	depth = 0,
): void => {
	if (value === undefined) {
		return;
	}
	if (!isRecord(value)) {
		diagnostics.push({ message: `${path} must be an object.` });
		return;
	}
	if (depth > 32) {
		diagnostics.push({ message: `${path} exceeds the maximum filter nesting depth of 32.` });
		return;
	}

	const filter: CandidateFilter = value;
	const stringArrayFields = [
		"includedFolders",
		"excludedFolders",
		"requiredTags",
		"excludedTags",
		"requiredProperties",
		"excludedProperties",
	] as const;
	for (const field of stringArrayFields) {
		validateStringArray(filter[field], `${path}.${field}`, diagnostics);
	}
	for (const field of ["pathContains", "nameContains"] as const) {
		const fieldValue = filter[field];
		if (fieldValue !== undefined && typeof fieldValue !== "string") {
			diagnostics.push({ message: `${path}.${field} must be a string.` });
		}
	}
	validatePropertyConditions(filter.properties, `${path}.properties`, diagnostics);
	validatePropertyConditions(filter.file, `${path}.file`, diagnostics, true);
	for (const field of ["and", "or"] as const) {
		const groups = filter[field];
		if (groups === undefined) {
			continue;
		}
		if (!Array.isArray(groups)) {
			diagnostics.push({ message: `${path}.${field} must be an array of filter groups.` });
			continue;
		}
		groups.forEach((group, index) => {
			validateFilter(group, `${path}.${field}[${index}]`, diagnostics, depth + 1);
		});
	}
	validateFilter(filter.not, `${path}.not`, diagnostics, depth + 1);
};

const validateColumn = (
	value: unknown,
	index: number,
	diagnostics: Array<DocumentDiagnostic>,
): void => {
	const path = `columns[${index}]`;
	if (!isRecord(value)) {
		diagnostics.push({ message: `${path} must be an object.` });
		return;
	}
	if (!isNonEmptyString(value.key)) {
		diagnostics.push({ message: `${path}.key is required.` });
	}
	if (value.name !== undefined && typeof value.name !== "string") {
		diagnostics.push({ message: `${path}.name must be a string.` });
	}

	switch (value.type) {
		case "file":
			if (
				typeof value.property !== "string" ||
				!FILE_PROPERTIES.some((property) => property === value.property)
			) {
				diagnostics.push({ message: `${path}.property is not a supported file attribute.` });
			}
			break;
		case "property":
			if (!isNonEmptyString(value.property)) {
				diagnostics.push({ message: `${path}.property is required.` });
			}
			break;
		case "linked-notes":
			if (value.direction !== "incoming" && value.direction !== "outgoing") {
				diagnostics.push({ message: `${path}.direction must be incoming or outgoing.` });
			}
			validateFilter(value.filters, `${path}.filters`, diagnostics);
			break;
		case "relation":
			if (value.root !== undefined && !isNonEmptyString(value.root)) {
				diagnostics.push({ message: `${path}.root must be a folder path string.` });
			}
			if (
				value.direction !== undefined &&
				value.direction !== "directed" &&
				value.direction !== "undirected"
			) {
				diagnostics.push({ message: `${path}.direction must be directed or undirected.` });
			}
			if (value.match !== undefined && value.match !== "contains" && value.match !== "exact") {
				diagnostics.push({ message: `${path}.match must be contains or exact.` });
			}
			validateStringArray(value.required, `${path}.required`, diagnostics);
			validateStringArray(value.requiredSources, `${path}.requiredSources`, diagnostics);
			validateStringArray(value.requiredTargets, `${path}.requiredTargets`, diagnostics);
			validateStringArray(value.displayProperties, `${path}.displayProperties`, diagnostics);
			validateFilter(value.filters, `${path}.filters`, diagnostics);
			if (value.propagation !== undefined) {
				if (!isRecord(value.propagation)) {
					diagnostics.push({ message: `${path}.propagation must be an object.` });
				} else {
					for (const axis of ["rows", "columns"] as const) {
						const settings = value.propagation[axis];
						if (settings === undefined) {
							continue;
						}
						if (!isRecord(settings)) {
							diagnostics.push({ message: `${path}.propagation.${axis} must be an object.` });
						} else if (
							settings.depth !== undefined &&
							(typeof settings.depth !== "number" || !Number.isInteger(settings.depth) || settings.depth < 1 || settings.depth > 64)
						) {
							diagnostics.push({ message: `${path}.propagation.${axis}.depth must be an integer from 1 through 64.` });
						}
					}
					const limit = value.propagation.maxEvaluations;
					if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 1000)) {
						diagnostics.push({ message: `${path}.propagation.maxEvaluations must be an integer from 1 through 1000.` });
					}
				}
			}
			if (value.presentation !== undefined) {
				if (!isRecord(value.presentation)) {
					diagnostics.push({ message: `${path}.presentation must be an object.` });
				} else {
					validateFilter(value.presentation.query, `${path}.presentation.query`, diagnostics);
					if (
						value.presentation.display !== undefined &&
						value.presentation.display !== "full" &&
						value.presentation.display !== "compact" &&
						value.presentation.display !== "property-only"
					) {
						diagnostics.push({ message: `${path}.presentation.display must be full, compact, or property-only.` });
					}
				}
			}
			break;
		default:
			diagnostics.push({ message: `${path}.type is not supported.` });
	}
};

const validateRowSort = (value: unknown, diagnostics: Array<DocumentDiagnostic>): void => {
	if (value === undefined) {
		return;
	}
	if (!Array.isArray(value)) {
		diagnostics.push({ message: "rows.sort must be an array." });
		return;
	}
	value.forEach((sort, index) => {
		const path = `rows.sort[${index}]`;
		if (!isRecord(sort)) {
			diagnostics.push({ message: `${path} must be an object.` });
			return;
		}
		if (!isNonEmptyString(sort.property)) {
			diagnostics.push({ message: `${path}.property is required.` });
		} else if (
			sort.type === "file" &&
			!FILE_PROPERTIES.some((property) => property === sort.property)
		) {
			diagnostics.push({ message: `${path}.property is not a supported file attribute.` });
		}
		if (sort.type !== undefined && sort.type !== "file" && sort.type !== "property") {
			diagnostics.push({ message: `${path}.type must be file or property.` });
		}
		if (sort.direction !== undefined && sort.direction !== "asc" && sort.direction !== "desc") {
			diagnostics.push({ message: `${path}.direction must be asc or desc.` });
		}
		if (sort.missing !== undefined && sort.missing !== "first" && sort.missing !== "last") {
			diagnostics.push({ message: `${path}.missing must be first or last.` });
		}
	});
};

const validateRowOrder = (value: UnknownRecord, diagnostics: Array<DocumentDiagnostic>): void => {
	if (value.orderMode !== undefined && value.orderMode !== "native" && value.orderMode !== "custom") {
		diagnostics.push({ message: "rows.orderMode must be native or custom." });
	}
	if (value.customOrder === undefined) {
		return;
	}
	if (!isStringArray(value.customOrder)) {
		diagnostics.push({ message: "rows.customOrder must be an array of occurrence keys." });
		return;
	}
	const occurrences = new Set<string>();
	value.customOrder.forEach((key, index) => {
		if (!isOccurrenceKey(key)) {
			diagnostics.push({ message: `rows.customOrder[${index}] must be a valid occurrence key.` });
		} else if (occurrences.has(key)) {
			diagnostics.push({ message: `rows.customOrder[${index}] is duplicated.` });
		}
		occurrences.add(key);
	});
};

const validateMatrix = (value: UnknownRecord): Array<DocumentDiagnostic> => {
	const diagnostics: Array<DocumentDiagnostic> = [];
	if (!isRecord(value.rows)) {
		diagnostics.push({ message: "rows must contain a root folder or query." });
	} else {
		if (!isNonEmptyString(value.rows.root) && value.rows.query === undefined) {
			diagnostics.push({ message: "rows.root is required." });
		} else if (value.rows.root !== undefined && !isNonEmptyString(value.rows.root)) {
			diagnostics.push({ message: "rows.root must be a folder path string." });
		}
		validateFilter(value.rows.query, "rows.query", diagnostics);
		validateFilter(value.rows.filters, "rows.filters", diagnostics);
		validateRowSort(value.rows.sort, diagnostics);
		validateRowOrder(value.rows, diagnostics);
	}
	if (!Array.isArray(value.columns)) {
		diagnostics.push({ message: "columns must be an array." });
	} else {
		const keys = new Set<string>();
		value.columns.forEach((column, index) => {
			validateColumn(column, index, diagnostics);
			if (isRecord(column) && isNonEmptyString(column.key)) {
				if (keys.has(column.key)) {
					diagnostics.push({ message: `Column key "${column.key}" is duplicated.` });
				}
				keys.add(column.key);
			}
		});
	}
	if (value.name !== undefined && typeof value.name !== "string") {
		diagnostics.push({ message: "name must be a string." });
	}
	if (value.settings !== undefined) {
		if (!isRecord(value.settings)) {
			diagnostics.push({ message: "settings must be an object." });
		} else {
			for (const field of ["freezeFirstColumn", "showContextNotes"]) {
				if (value.settings[field] !== undefined && typeof value.settings[field] !== "boolean") {
					diagnostics.push({ message: `settings.${field} must be a boolean.` });
				}
			}
			if (value.settings.columnWidths !== undefined) {
				if (!isRecord(value.settings.columnWidths)) {
					diagnostics.push({ message: "settings.columnWidths must be an object." });
				} else {
					for (const [key, width] of Object.entries(value.settings.columnWidths)) {
						if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) {
							diagnostics.push({ message: `settings.columnWidths.${key} must be positive.` });
						}
					}
				}
			}
		}
	}
	return diagnostics;
};

const isMatrixDocument = (value: UnknownRecord): value is MatrixDocument =>
	value.version === 2 && value.type === "matrix" && validateMatrix(value).length === 0;

const yamlErrorDiagnostic = (error: unknown): DocumentDiagnostic => {
	const message = error instanceof Error ? error.message : "Invalid YAML.";
	if (!isRecord(error) || !isRecord(error.mark)) {
		return { message };
	}
	const line = typeof error.mark.line === "number" ? error.mark.line + 1 : undefined;
	const column = typeof error.mark.column === "number" ? error.mark.column + 1 : undefined;
	return { message, line, column };
};

export const extractLinkpath = (original: string): string => {
	const trimmed = original.trim();
	const match = /^!?\[\[([^\]]+)\]\]$/.exec(trimmed);
	const inner = match?.[1] ?? trimmed;
	const aliasIndex = inner.indexOf("|");
	const withoutAlias = aliasIndex >= 0 ? inner.slice(0, aliasIndex) : inner;
	const headingIndex = withoutAlias.indexOf("#");
	return (headingIndex >= 0 ? withoutAlias.slice(0, headingIndex) : withoutAlias).trim();
};

const replaceLinkpath = (original: string, linkpath: string): string => {
	const trimmed = original.trim();
	const match = /^(!?\[\[)([^\]]+)(\]\])$/.exec(trimmed);
	if (!match) {
		return linkpath;
	}
	const inner = match[2] ?? "";
	const aliasIndex = inner.indexOf("|");
	const headingIndex = inner.indexOf("#");
	const suffixIndexes = [aliasIndex, headingIndex].filter((index) => index >= 0);
	const suffixIndex = suffixIndexes.length ? Math.min(...suffixIndexes) : -1;
	const suffix = suffixIndex >= 0 ? inner.slice(suffixIndex) : "";
	return `${match[1]}${linkpath}${suffix}${match[3]}`;
};

export class HrDocumentStore {
	constructor(
		private readonly parseYaml: (source: string) => unknown,
		private readonly stringifyYaml: (value: unknown) => string,
	) {}

	parse(source: string): DocumentParseResult {
		let value: unknown;
		try {
			value = this.parseYaml(source);
		} catch (error) {
			return { status: "invalid", diagnostics: [yamlErrorDiagnostic(error)] };
		}
		if (!isRecord(value)) {
			return { status: "invalid", diagnostics: [{ message: "The document must be a YAML object." }] };
		}
		if (value.version === undefined || value.type === undefined) {
			return {
				status: "invalid",
				diagnostics: [{ message: "Both version and type are required." }],
			};
		}
		if (value.version !== 2) {
			return {
				status: "unsupported",
				diagnostics: [{ message: `Document version ${String(value.version)} is not supported.` }],
			};
		}
		if (value.type !== "matrix") {
			return {
				status: "unsupported",
				diagnostics: [{ message: `Document type "${String(value.type)}" is not supported.` }],
			};
		}
		const diagnostics = validateMatrix(value);
		if (diagnostics.length > 0 || !isMatrixDocument(value)) {
			return { status: "invalid", diagnostics };
		}
		return { status: "valid", document: value };
	}

	serialize(document: MatrixDocument): string {
		return this.stringifyYaml(document);
	}

	linkpaths(source: string): Array<string> {
		const parsed = this.parse(source);
		if (parsed.status !== "valid") {
			return [];
		}
		const links: Array<string> = [];
		for (const column of parsed.document.columns) {
			if (column.type === "relation") {
				links.push(
					...(column.required ?? []),
					...(column.requiredSources ?? []),
					...(column.requiredTargets ?? []),
				);
			}
		}
		return [...new Set(links.map(extractLinkpath))];
	}

	rewriteReferences(
		source: string,
		transforms: {
			note?: (linkpath: string) => string | undefined;
			folder?: (folderPath: string) => string | undefined;
			occurrence?: (kind: "folder" | "note", path: string) => string | undefined;
		},
	): string | undefined {
		const parsed = this.parse(source);
		if (parsed.status !== "valid") {
			return undefined;
		}
		let changed = false;
		const rewriteNote = (original: string): string => {
			const replacement = transforms.note?.(extractLinkpath(original));
			if (replacement === undefined || replacement === extractLinkpath(original)) {
				return original;
			}
			changed = true;
			return replaceLinkpath(original, replacement);
		};
		const rewriteFolder = (original: string): string => {
			const replacement = transforms.folder?.(original);
			if (replacement === undefined || replacement === original) {
				return original;
			}
			changed = true;
			return replacement;
		};
		const rewriteOccurrence = (original: string): string => {
			let segments: unknown;
			try {
				segments = JSON.parse(original);
			} catch {
				return original;
			}
			if (!isUnknownArray(segments)) {
				return original;
			}
			let occurrenceChanged = false;
			const rewritten = segments.map((segment) => {
				if (typeof segment !== "string" || (!segment.startsWith("f:") && !segment.startsWith("n:"))) {
					return segment;
				}
				const kind = segment.startsWith("f:") ? "folder" : "note";
				const path = segment.slice(2);
				const replacement = transforms.occurrence?.(kind, path) ??
					(kind === "folder" ? transforms.folder?.(path) : transforms.note?.(path));
				if (replacement === undefined || replacement === path) {
					return segment;
				}
				occurrenceChanged = true;
				return `${segment.slice(0, 2)}${replacement}`;
			});
			if (!occurrenceChanged) {
				return original;
			}
			changed = true;
			return JSON.stringify(rewritten);
		};
		if (parsed.document.rows.root !== undefined) {
			parsed.document.rows.root = rewriteFolder(parsed.document.rows.root);
		}
		if (parsed.document.rows.customOrder !== undefined) {
			parsed.document.rows.customOrder = parsed.document.rows.customOrder.map(rewriteOccurrence);
		}
		for (const column of parsed.document.columns) {
			if (column.type !== "relation") {
				continue;
			}
			if (column.root !== undefined) {
				column.root = rewriteFolder(column.root);
			}
			for (const field of ["required", "requiredSources", "requiredTargets"] as const) {
				const values = column[field];
				if (values) {
					column[field] = values.map(rewriteNote);
				}
			}
		}
		return changed ? this.serialize(parsed.document) : undefined;
	}
}

export const resolveDocumentLinks = (
	document: MatrixDocument,
	resolvers: {
		note: (linkpath: string) => string | undefined;
		folder: (folderPath: string) => string | undefined;
	},
): ResolvedDocumentLinks => {
	const resolveLink = (original: string): LinkResolution => {
		const linkpath = extractLinkpath(original);
		const path = resolvers.note(linkpath);
		return path === undefined ? { original, linkpath } : { original, linkpath, path };
	};
	const resolveFolder = (original: string): FolderResolution => {
		const folderPath = original.trim();
		const path = resolvers.folder(folderPath);
		return path === undefined
			? { original, folderPath }
			: { original, folderPath, path };
	};
	const columns = createNullRecord<ResolvedDocumentLinks["columns"][string]>();
	for (const column of document.columns) {
		if (column.type !== "relation") {
			continue;
		}
		columns[column.key] = {
			root: column.root === undefined ? undefined : resolveFolder(column.root),
			required: (column.required ?? []).map(resolveLink),
			requiredSources: (column.requiredSources ?? []).map(resolveLink),
			requiredTargets: (column.requiredTargets ?? []).map(resolveLink),
		};
	}
	return {
		rowRoot: document.rows.root === undefined ? undefined : resolveFolder(document.rows.root),
		columns,
	};
};

export const getColumnLabelWithoutName = (column: MatrixColumn): string => {
	switch (column.type) {
		case "file":
		case "property":
			return column.property;
		case "linked-notes":
			return column.direction === "incoming" ? "Incoming links" : "Outgoing links";
		case "relation":
			return "Relation";
	}
};

export const getColumnLabel = (column: MatrixColumn): string =>
	column.name || getColumnLabelWithoutName(column);

type MatrixColumnType = MatrixColumn["type"];

const KNOWN_COLUMN_FIELDS = new Set([
	"key",
	"type",
	"name",
	"property",
	"direction",
	"filters",
	"root",
	"match",
	"required",
	"requiredSources",
	"requiredTargets",
	"displayProperties",
	"propagation",
	"presentation",
]);

const makeColumn = (
	key: string,
	type: MatrixColumnType,
	name?: string,
	preserved: UnknownRecord = {},
): MatrixColumn => {
	const common = {
		...preserved,
		key,
		...(name === undefined ? {} : { name }),
	};
	switch (type) {
		case "file":
			return { ...common, type, property: "name" };
		case "property":
			return { ...common, type, property: "status" };
		case "linked-notes":
			return { ...common, type, direction: "outgoing" };
		case "relation":
			return { ...common, type };
	}
};

const uniqueColumnKey = (document: MatrixDocument, base: string): string => {
	const keys = new Set(document.columns.map((column) => column.key));
	let key = base;
	let suffix = 2;
	while (keys.has(key)) {
		key = `${base}-${suffix}`;
		suffix += 1;
	}
	return key;
};

export const addMatrixColumn = (
	document: MatrixDocument,
	type: MatrixColumnType,
): MatrixDocument => {
	const base = type === "linked-notes" ? "links" : type;
	const key = uniqueColumnKey(document, base);
	return { ...document, columns: [...document.columns, makeColumn(key, type)] };
};

export const addMatrixNoteColumn = (
	document: MatrixDocument,
	name: string,
	targetLink: string,
): MatrixDocument => ({
	...document,
	columns: [...document.columns, {
		key: uniqueColumnKey(document, "relation"),
		type: "relation",
		name,
		direction: "directed",
		requiredTargets: [targetLink],
	}],
});

const withColumnsAndWidthKey = (
	document: MatrixDocument,
	columns: Array<MatrixColumn>,
	previousKey: string,
	nextKey?: string,
): MatrixDocument => {
	const widths = document.settings?.columnWidths;
	const previousWidth = widths?.[previousKey];
	if (!widths || typeof previousWidth !== "number") {
		return { ...document, columns };
	}
	const columnWidths = createNullRecord<number>();
	for (const [key, width] of Object.entries(widths)) {
		if (key !== previousKey) {
			columnWidths[key] = width;
		}
	}
	if (nextKey !== undefined) {
		columnWidths[nextKey] = previousWidth;
	}
	return {
		...document,
		columns,
		settings: { ...document.settings, columnWidths },
	};
};

export const renameMatrixColumn = (
	document: MatrixDocument,
	index: number,
	name: string,
): MatrixDocument => {
	const column = document.columns[index];
	const key = name.trim();
	if (!column || !key || document.columns.some((candidate, candidateIndex) =>
		candidateIndex !== index && candidate.key === key,
	)) {
		return document;
	}
	const columns = document.columns.map((candidate, candidateIndex) =>
		candidateIndex === index ? { ...candidate, key } : candidate,
	);
	return withColumnsAndWidthKey(document, columns, column.key, key);
};

export const changeMatrixColumnType = (
	document: MatrixDocument,
	index: number,
	type: MatrixColumnType,
): MatrixDocument => {
	const column = document.columns[index];
	if (!column || column.type === type) {
		return document;
	}
	const preserved = Object.fromEntries(
		Object.entries(column).filter(([key]) => !KNOWN_COLUMN_FIELDS.has(key)),
	);
	const columns = document.columns.map((candidate, candidateIndex) =>
		candidateIndex === index
			? makeColumn(column.key, type, column.name, preserved)
			: candidate,
	);
	return { ...document, columns };
};

export const moveMatrixColumn = (
	document: MatrixDocument,
	index: number,
	offset: number,
): MatrixDocument => {
	const target = index + offset;
	if (!document.columns[index] || !document.columns[target]) {
		return document;
	}
	const columns = [...document.columns];
	const [column] = columns.splice(index, 1);
	if (!column) {
		return document;
	}
	columns.splice(target, 0, column);
	return { ...document, columns };
};

export const removeMatrixColumn = (
	document: MatrixDocument,
	index: number,
): MatrixDocument => {
	const column = document.columns[index];
	if (!column) {
		return document;
	}
	return withColumnsAndWidthKey(
		document,
		document.columns.filter((_, candidateIndex) => candidateIndex !== index),
		column.key,
	);
};
