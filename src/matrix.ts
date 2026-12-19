import { getColumnLabel } from "./document";
import { createNullRecord } from "./model";
import { filePropertyValue, isFileProperty, matchesCandidate } from "./filters";
import type {
	CandidateFilter,
	FolderResolution,
	GraphSnapshot,
	HierarchyEntry,
	HyperRelateSettings,
	LinkResolution,
	MatrixColumn,
	MatrixDocument,
	MatrixProjectionState,
	NoteRecord,
	RelationColumn,
	ResolvedDocumentLinks,
	ResultDisplay,
	RowSort,
} from "./model";

export type MatrixCellKind = "empty" | "file" | "property" | "linked-notes" | "relation" | "error";

export interface ResultProvenance {
	rowPath: string;
	columnPath?: string;
	rowDepth: number;
	columnDepth: number;
}

export interface MatrixResult {
	path: string;
	displayProperties: Array<string>;
	display?: ResultDisplay;
	provenance?: Array<ResultProvenance>;
}

export interface MatrixContextDescendant {
	path: string;
	depth: number;
}

export interface MatrixCell {
	key: string;
	kind: MatrixCellKind;
	pending: boolean;
	value?: unknown;
	results: Array<MatrixResult>;
	matchedCount?: number;
	diagnostics: Array<string>;
}

export interface MatrixRow {
	key: string;
	parentKey?: string;
	kind: HierarchyEntry["kind"];
	notePath?: string;
	descendants?: Array<MatrixContextDescendant>;
	label: string;
	depth: number;
	expanded: boolean;
	hasChildren: boolean;
	depthLimited: boolean;
	diagnostics: Array<string>;
	cells: Readonly<Record<string, MatrixCell>>;
}

export interface MatrixLeafColumn {
	id: string;
	key: string;
	label: string;
	column: MatrixColumn;
	contextPath?: string;
	contextLabel?: string;
	folderPath?: string;
	descendants?: Array<MatrixContextDescendant>;
}

export interface MatrixHeaderNode {
	id: string;
	label: string;
	leaf?: MatrixLeafColumn;
	children: Array<MatrixHeaderNode>;
	expansionKey?: string;
	expanded: boolean;
	hasChildren: boolean;
	diagnostics: Array<string>;
}

export interface MatrixQueryStats {
	matches: number;
	placed: number;
	rows: number;
}

export interface MatrixProjection {
	rows: Array<MatrixRow>;
	leafColumns: Array<MatrixLeafColumn>;
	headers: Array<MatrixHeaderNode>;
	diagnostics: Array<string>;
	query?: MatrixQueryStats;
	resultCount: number;
	duration: number;
}

export interface MatrixProjectInput {
	document: MatrixDocument;
	links: ResolvedDocumentLinks;
	graph: GraphSnapshot;
	viewState: MatrixProjectionState;
	settings: HyperRelateSettings;
}

interface RelationContext {
	column: RelationColumn;
	links: ResolvedDocumentLinks["columns"][string];
	rowPath: string;
	columnPath?: string;
}

const compareNotes = (left: NoteRecord, right: NoteRecord): number => {
	const byName = left.name.localeCompare(right.name);
	return byName || left.path.localeCompare(right.path);
};

const pathWithinFolder = (path: string, folder: string): boolean =>
	folder === "/" || folder.length === 0 || path === folder || path.startsWith(`${folder}/`);

const sortableText = (value: unknown): string => {
	if (typeof value === "string") {
		return value;
	}
	if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
		return String(value);
	}
	if (Array.isArray(value)) {
		return value.map(sortableText).join(", ");
	}
	try {
		return JSON.stringify(value) ?? "";
	} catch {
		return String(value);
	}
};

const comparePresentValues = (left: unknown, right: unknown): number => {
	if (typeof left === "number" && typeof right === "number") {
		if (left === right) {
			return 0;
		}
		if (left < right) {
			return -1;
		}
		if (left > right) {
			return 1;
		}
		return String(left).localeCompare(String(right));
	}
	if (typeof left === "boolean" && typeof right === "boolean") {
		return Number(left) - Number(right);
	}
	const leftText = sortableText(left);
	const rightText = sortableText(right);
	return leftText.localeCompare(rightText, undefined, { numeric: true }) ||
		leftText.localeCompare(rightText);
};

const rowSortValue = (
	note: NoteRecord,
	sort: RowSort,
	graph: GraphSnapshot,
): unknown => {
	const type = sort.type ?? (isFileProperty(sort.property) ? "file" : "property");
	if (type === "file") {
		return isFileProperty(sort.property)
			? filePropertyValue(note, sort.property, graph)
			: undefined;
	}
	return Object.prototype.hasOwnProperty.call(note.frontmatter, sort.property)
		? note.frontmatter[sort.property]
		: undefined;
};

const compareSortedNotes = (
	left: NoteRecord,
	right: NoteRecord,
	sorts: ReadonlyArray<RowSort>,
	graph: GraphSnapshot,
): number => {
	for (const sort of sorts) {
		const leftValue = rowSortValue(left, sort, graph);
		const rightValue = rowSortValue(right, sort, graph);
		const leftMissing = leftValue === undefined || leftValue === null;
		const rightMissing = rightValue === undefined || rightValue === null;
		if (leftMissing || rightMissing) {
			if (leftMissing !== rightMissing) {
				const missingLast = sort.missing !== "first";
				return leftMissing === missingLast ? 1 : -1;
			}
			continue;
		}
		const compared = comparePresentValues(leftValue, rightValue);
		if (compared !== 0) {
			return sort.direction === "desc" ? -compared : compared;
		}
	}
	return compareNotes(left, right);
};

const sortHierarchyEntries = (
	entries: ReadonlyArray<HierarchyEntry>,
	sorts: ReadonlyArray<RowSort>,
	graph: GraphSnapshot,
): Array<HierarchyEntry> => {
	if (!sorts.length) {
		return [...entries];
	}
	const entryValue = (entry: HierarchyEntry, sort: RowSort): unknown => {
		if (entry.kind === "note") {
			const note = graph.note(entry.path);
			return note ? rowSortValue(note, sort, graph) : undefined;
		}
		const type = sort.type ?? (isFileProperty(sort.property) ? "file" : "property");
		if (type !== "file") {
			return undefined;
		}
		if (sort.property === "name") {
			return entry.name;
		}
		if (sort.property === "path") {
			return entry.path;
		}
		if (sort.property === "folder") {
			return entry.path.split("/").slice(0, -1).join("/");
		}
		return undefined;
	};
	return [...entries].sort((left, right) => {
		if (left.kind !== right.kind) {
			return left.kind === "folder" ? -1 : 1;
		}
		for (const sort of sorts) {
			const leftValue = entryValue(left, sort);
			const rightValue = entryValue(right, sort);
			const leftMissing = leftValue === undefined || leftValue === null;
			const rightMissing = rightValue === undefined || rightValue === null;
			if (leftMissing || rightMissing) {
				if (leftMissing !== rightMissing) {
					const missingLast = sort.missing !== "first";
					return leftMissing === missingLast ? 1 : -1;
				}
				continue;
			}
			const compared = comparePresentValues(leftValue, rightValue);
			if (compared !== 0) {
				return sort.direction === "desc" ? -compared : compared;
			}
		}
		return left.name.localeCompare(right.name) || left.path.localeCompare(right.path);
	});
};

const pathSet = (links: ReadonlyArray<{ path: string }>): Set<string> =>
	new Set(links.map((link) => link.path));

const connectedSet = (graph: GraphSnapshot, path: string): Set<string> =>
	new Set([...graph.outgoing(path).map((link) => link.path), ...graph.incoming(path).map((link) => link.sourcePath)]);

const intersectSets = (sets: Array<ReadonlySet<string>>): Set<string> => {
	if (!sets.length) {
		return new Set();
	}
	const ordered = [...sets].sort((left, right) => left.size - right.size);
	const smallest = ordered[0] ?? new Set<string>();
	const remaining = ordered.slice(1);
	return new Set([...smallest].filter((path) => remaining.every((set) => set.has(path))));
};

const containsAll = (actual: ReadonlySet<string>, required: ReadonlySet<string>): boolean =>
	[...required].every((path) => actual.has(path));

const setsEqual = (left: ReadonlySet<string>, right: ReadonlySet<string>): boolean =>
	left.size === right.size && containsAll(left, right);

const noteSegment = (path: string): string => `n:${path}`;
const folderSegment = (path: string): string => `f:${path}`;
const hierarchySegment = (entry: HierarchyEntry): string =>
	entry.kind === "folder" ? folderSegment(entry.path) : noteSegment(entry.path);
const occurrenceKey = (segments: ReadonlyArray<string>): string => JSON.stringify(segments);
const relationExpansionKey = (columnKey: string, key: string): string => `${columnKey}:${key}`;

const customOrderComparator = (
	order: ReadonlyArray<string>,
): (left: string, right: string) => number => {
	const positions = new Map(order.map((key, index) => [key, index]));
	return (left, right) => {
		const leftPosition = positions.get(left);
		const rightPosition = positions.get(right);
		if (leftPosition !== undefined && rightPosition !== undefined) {
			return leftPosition - rightPosition;
		}
		if (leftPosition !== undefined) {
			return -1;
		}
		if (rightPosition !== undefined) {
			return 1;
		}
		return 0;
	};
};

export type RowDropPosition = "before" | "after";

export const reorderCustomOrder = (
	current: ReadonlyArray<string>,
	visible: ReadonlyArray<string>,
	sourceKey: string,
	targetKey: string,
	position: RowDropPosition,
): Array<string> => {
	if (sourceKey === targetKey || !visible.includes(sourceKey) || !visible.includes(targetKey)) {
		return [...current];
	}
	const order = [...new Set([...current, ...visible])].filter((key) => key !== sourceKey);
	const targetIndex = order.indexOf(targetKey);
	if (targetIndex < 0) {
		return [...current];
	}
	order.splice(position === "after" ? targetIndex + 1 : targetIndex, 0, sourceKey);
	return order;
};

const resolutionError = (label: string, resolution: LinkResolution): string =>
	`${label} "${resolution.linkpath}" could not be resolved.`;

const folderResolutionError = (label: string, resolution: FolderResolution): string =>
	`${label} folder "${resolution.folderPath}" could not be resolved.`;

const existingChildren = (graph: GraphSnapshot, path: string): Array<HierarchyEntry> =>
	graph.children(path).filter((entry) =>
		entry.kind === "folder" ? graph.folder(entry.path) !== undefined : graph.note(entry.path) !== undefined,
	);

const propagationDepth = (axis: { depth?: number } | undefined): number => axis ? axis.depth ?? 1 : 0;

const collectDescendantNotes = (
	graph: GraphSnapshot,
	path: string,
	maxDepth: number,
	children: (folderPath: string) => Array<HierarchyEntry> = (folderPath) => existingChildren(graph, folderPath),
): Array<MatrixContextDescendant> => {
	const descendants: Array<MatrixContextDescendant> = [];
	const visit = (folderPath: string, depth: number): void => {
		for (const entry of children(folderPath)) {
			if (entry.kind === "note") {
				if (graph.note(entry.path)) {
					descendants.push({ path: entry.path, depth });
				}
			} else if (depth < maxDepth) {
				visit(entry.path, depth + 1);
			}
		}
	};
	if (maxDepth > 0) {
		visit(path, 1);
	}
	return descendants;
};

export const collectRowDescendantKeys = (
	graph: GraphSnapshot,
	rowKey: string,
	settings: HyperRelateSettings,
): Array<string> => {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rowKey);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed) || !parsed.every((segment) => typeof segment === "string")) {
		return [];
	}
	const segments: Array<string> = parsed;
	const lastSegment = segments[segments.length - 1];
	const currentPath = lastSegment?.startsWith("f:") ? lastSegment.slice(2) : undefined;
	if (!currentPath || !graph.folder(currentPath)) {
		return [];
	}
	const keys: Array<string> = [];
	const visit = (path: string, parentSegments: Array<string>, depth: number): void => {
		for (const child of existingChildren(graph, path)) {
			const segment = hierarchySegment(child);
			const childSegments = [...parentSegments, segment];
			keys.push(occurrenceKey(childSegments));
			if (child.kind === "folder" && depth + 1 < settings.maxHierarchyDepth) {
				visit(child.path, childSegments, depth + 1);
			}
		}
	};
	visit(currentPath, segments, segments.length - 1);
	return keys;
};

export class MatrixEngine {
	private cacheRevision = -1;
	private readonly relationCache = new Map<string, ReadonlyArray<MatrixResult>>();
	private readonly cacheLimit = 500;

	project(input: MatrixProjectInput): MatrixProjection {
		const started = performance.now();
		if (this.cacheRevision !== input.graph.revision) {
			this.relationCache.clear();
			this.cacheRevision = input.graph.revision;
		}
		const diagnostics: Array<string> = [];
		const rows: Array<MatrixRow> = [];
		const leafColumns: Array<MatrixLeafColumn> = [];
		const columns = [...input.document.columns];
		if (!columns.some((column) => column.type === "file" && column.property === "name")) {
			let key = "__row_name";
			while (columns.some((column) => column.key === key)) {
				key = `_${key}`;
			}
			columns.unshift({ key, type: "file", property: "name", name: "Note" });
		}
		const headers = columns.map((column) =>
			this.projectHeader(column, input, leafColumns, diagnostics),
		);
		const maxRowPropagationDepth = Math.max(0, ...columns.map((column) =>
			column.type === "relation" ? propagationDepth(column.propagation?.rows) : 0,
		));

		const rowQuery = input.document.rows.query;
		const queryMatches = rowQuery === undefined ? undefined : input.graph.select(rowQuery);
		let query: MatrixQueryStats | undefined;
		const createRow = (
			entry: HierarchyEntry,
			key: string,
			depth: number,
			children: ReadonlyArray<HierarchyEntry>,
			parentKey = "",
			descendants: Array<MatrixContextDescendant> = [],
		): { expanded: boolean; segment: string } => {
			const note = entry.kind === "note" ? input.graph.note(entry.path) : undefined;
			const rowDiagnostics: Array<string> = [];
			if (note) {
				for (const unresolved of input.graph.unresolved(note.path)) {
					rowDiagnostics.push(`Unresolved outgoing link "${unresolved.linkpath}" in ${note.path}.`);
				}
			}
			const depthLimited = children.length > 0 && depth + 1 >= input.settings.maxHierarchyDepth;
			if (depthLimited) {
				rowDiagnostics.push(`Maximum hierarchy depth ${input.settings.maxHierarchyDepth} reached.`);
			}
			const hasChildren = children.length > 0 && !depthLimited;
			const expanded = hasChildren && input.viewState.expandedRows.has(key);
			const cells = createNullRecord<MatrixCell>();
			for (const column of leafColumns) {
				const cellKey = occurrenceKey([key, column.id]);
				if (entry.kind === "folder") {
					if (column.column.type === "file" && column.column.property === "name") {
						cells[column.id] = {
							key: cellKey,
							kind: "file",
							pending: false,
							value: entry.name,
							results: [],
							diagnostics: [],
						};
					} else if (column.column.type === "relation" && column.column.propagation?.rows) {
						cells[column.id] = this.projectCell(cellKey, undefined, column, input, descendants);
					}
					continue;
				}
				cells[column.id] = this.projectCell(cellKey, note, column, input, descendants);
			}
			rows.push({
				key,
				parentKey,
				kind: entry.kind,
				notePath: note?.path,
				descendants,
				label: entry.name,
				depth,
				expanded,
				hasChildren,
				depthLimited,
				diagnostics: rowDiagnostics,
				cells,
			});
			return { expanded, segment: hierarchySegment(entry) };
		};

		const root = input.links.rowRoot;
		if (rowQuery !== undefined && !root) {
			const matches = queryMatches ?? [];
			query = { matches: matches.length, placed: matches.length, rows: 0 };
			const selected = matches.filter((note) =>
				matchesCandidate(note, input.document.rows.filters, input.graph),
			);
			query.rows = selected.length;
			const sorts = input.document.rows.sort ?? [];
			selected.sort((left, right) => compareSortedNotes(left, right, sorts, input.graph));
			if (input.document.rows.orderMode === "custom") {
				const compareCustom = customOrderComparator(input.document.rows.customOrder ?? []);
				selected.sort((left, right) => compareCustom(
					occurrenceKey([noteSegment(left.path)]),
					occurrenceKey([noteSegment(right.path)]),
				));
			}
			for (const note of selected) {
				const entry: HierarchyEntry = { kind: "note", path: note.path, name: note.name };
				createRow(entry, occurrenceKey([noteSegment(note.path)]), 0, []);
			}
		} else if (!root || !root.path || !input.graph.folder(root.path)) {
			query = queryMatches ? { matches: queryMatches.length, placed: 0, rows: 0 } : undefined;
			if (root) {
				diagnostics.push(folderResolutionError("Row root", root));
			} else {
				diagnostics.push("Row root folder is not configured.");
			}
		} else {
			const rootPath = root.path;
			const matches = queryMatches ?? [];
			const placedMatches = rowQuery === undefined
				? []
				: matches.filter((note) => pathWithinFolder(note.path, rootPath));
			const projectedRows = placedMatches.filter((note) => {
				const topLevel = rootPath === "/" ? note.folder === "" : note.folder === rootPath;
				return !topLevel || matchesCandidate(note, input.document.rows.filters, input.graph);
			}).length;
			query = rowQuery === undefined
				? undefined
				: { matches: matches.length, placed: placedMatches.length, rows: projectedRows };
			const outsideRoot = matches.length - placedMatches.length;
			if (rowQuery !== undefined && outsideRoot > 0) {
				diagnostics.push(
					`${outsideRoot} query ${outsideRoot === 1 ? "match is" : "matches are"} outside row root "${root.folderPath}" and not displayed.`,
				);
			}
			const placedPaths = new Set(placedMatches.map((note) => note.path));
			const placedFolders = new Set<string>();
			for (const note of placedMatches) {
				let folder = note.folder || "/";
				while (pathWithinFolder(folder, rootPath)) {
					placedFolders.add(folder);
					if (folder === rootPath) {
						break;
					}
					const separator = folder.lastIndexOf("/");
					folder = separator < 0 ? "/" : folder.slice(0, separator) || "/";
				}
			}
			const availableChildren = (path: string): Array<HierarchyEntry> =>
				existingChildren(input.graph, path).filter((entry) => {
					if (rowQuery === undefined) {
						return true;
					}
					return entry.kind === "folder"
						? placedFolders.has(entry.path)
						: placedPaths.has(entry.path);
				});
			const visit = (
				entries: ReadonlyArray<HierarchyEntry>,
				ancestorSegments: Array<string>,
				depth: number,
			): void => {
				const filtered = entries.filter((entry) => {
					if (depth !== 0 || entry.kind === "folder") {
						return true;
					}
					const note = input.graph.note(entry.path);
					return note !== undefined &&
						matchesCandidate(note, input.document.rows.filters, input.graph);
				});
				const ordered = sortHierarchyEntries(filtered, input.document.rows.sort ?? [], input.graph);
				if (input.document.rows.orderMode === "custom") {
					const compareCustom = customOrderComparator(input.document.rows.customOrder ?? []);
					const keys = new Map(ordered.map((entry) => [
						entry.path,
						occurrenceKey([...ancestorSegments, hierarchySegment(entry)]),
					]));
					ordered.sort((left, right) => compareCustom(keys.get(left.path) ?? left.path, keys.get(right.path) ?? right.path));
				}
				for (const entry of ordered) {
					const segment = hierarchySegment(entry);
					const key = occurrenceKey([...ancestorSegments, segment]);
					const children = entry.kind === "folder" ? availableChildren(entry.path) : [];
					const descendants = entry.kind === "folder"
						? collectDescendantNotes(input.graph, entry.path, maxRowPropagationDepth, availableChildren)
						: [];
					const row = createRow(entry, key, depth, children, occurrenceKey(ancestorSegments), descendants);
					if (row.expanded && entry.kind === "folder") {
						visit(children, [...ancestorSegments, segment], depth + 1);
					}
				}
			};
			visit(availableChildren(rootPath), [folderSegment(rootPath)], 0);
		}

		const resultCount = rows.reduce(
			(total, row) =>
				total + Object.values(row.cells).reduce((count, cell) => count + cell.results.length, 0),
			0,
		);
		return {
			rows,
			leafColumns,
			headers,
			diagnostics,
			query,
			resultCount,
			duration: performance.now() - started,
		};
	}

	private projectHeader(
		column: MatrixColumn,
		input: MatrixProjectInput,
		leaves: Array<MatrixLeafColumn>,
		diagnostics: Array<string>,
	): MatrixHeaderNode {
		if (column.type !== "relation") {
			const leaf: MatrixLeafColumn = {
				id: column.key,
				key: column.key,
				label: getColumnLabel(column),
				column,
			};
			leaves.push(leaf);
			return {
				id: column.key,
				label: leaf.label,
				leaf,
				children: [],
				expanded: false,
				hasChildren: false,
				diagnostics: [],
			};
		}

		const links = input.links.columns[column.key];
		const root = links?.root;
		if (!root) {
			const leaf: MatrixLeafColumn = {
				id: `${column.key}:unrooted`,
				key: column.key,
				label: getColumnLabel(column),
				column,
			};
			leaves.push(leaf);
			return {
				id: leaf.id,
				label: leaf.label,
				leaf,
				children: [],
				expanded: false,
				hasChildren: false,
				diagnostics: [],
			};
		}
		if (!root.path || !input.graph.folder(root.path)) {
			const message = folderResolutionError(`Relation column "${getColumnLabel(column)}" root`, root);
			diagnostics.push(message);
			const leaf: MatrixLeafColumn = {
				id: `${column.key}:unresolved`,
				key: column.key,
				label: getColumnLabel(column),
				column,
			};
			leaves.push(leaf);
			return {
				id: leaf.id,
				label: leaf.label,
				leaf,
				children: [],
				expanded: false,
				hasChildren: false,
				diagnostics: [message],
			};
		}

		const buildFolder = (
			path: string,
			segments: Array<string>,
			depth: number,
			isRoot: boolean,
		): MatrixHeaderNode => {
			const key = occurrenceKey(segments);
			const expansionKey = relationExpansionKey(column.key, key);
			const label = isRoot ? getColumnLabel(column) : input.graph.folder(path)?.name ?? path;
			const allChildren = existingChildren(input.graph, path);
			const depthLimited = allChildren.length > 0 && depth >= input.settings.maxHierarchyDepth;
			const nodeDiagnostics: Array<string> = [];
			if (depthLimited) {
				nodeDiagnostics.push(`Maximum hierarchy depth ${input.settings.maxHierarchyDepth} reached.`);
			}
			const hasChildren = allChildren.length > 0 && !depthLimited;
			const expanded = hasChildren && (isRoot || input.viewState.expandedColumns.has(expansionKey));
			const children: Array<MatrixHeaderNode> = [];
			if (expanded) {
				for (const entry of allChildren) {
					const childSegments = [...segments, hierarchySegment(entry)];
					if (entry.kind === "folder") {
						children.push(buildFolder(entry.path, childSegments, depth + 1, false));
						continue;
					}
					const note = input.graph.note(entry.path);
					if (!note) {
						continue;
					}
					const id = relationExpansionKey(column.key, occurrenceKey(childSegments));
					const leaf: MatrixLeafColumn = {
						id,
						key: column.key,
						label: note.name,
						column,
						contextPath: note.path,
						contextLabel: note.name,
					};
					leaves.push(leaf);
					children.push({
						id,
						label: note.name,
						leaf,
						children: [],
						expanded: false,
						hasChildren: false,
						diagnostics: [],
					});
				}
			}

			const leaf: MatrixLeafColumn = {
				id: relationExpansionKey(column.key, key),
				key: column.key,
				label,
				column,
				folderPath: path,
				descendants: collectDescendantNotes(
					input.graph,
					path,
					propagationDepth(column.propagation?.columns),
				),
			};
			if (!expanded || children.length === 0) {
				leaves.push(leaf);
			}
			return {
				id: expanded && children.length > 0 ? `${leaf.id}:group` : leaf.id,
				label,
				leaf: expanded && children.length > 0 ? undefined : leaf,
				children,
				expansionKey: hasChildren && !isRoot ? expansionKey : undefined,
				expanded,
				hasChildren,
				diagnostics: nodeDiagnostics,
			};
		};

		return buildFolder(root.path, [folderSegment(root.path)], 0, true);
	}

	private projectCell(
		key: string,
		note: NoteRecord | undefined,
		column: MatrixLeafColumn,
		input: MatrixProjectInput,
		descendants: Array<MatrixContextDescendant> = [],
	): MatrixCell {
		if (column.column.type === "relation") {
			if (column.folderPath && !column.column.propagation?.columns) {
				return { key, kind: "empty", pending: false, results: [], diagnostics: [] };
			}
			if (!note && !column.column.propagation?.rows) {
				return {
					key,
					kind: "error",
					pending: false,
					results: [],
					diagnostics: ["The row note is unresolved."],
				};
			}
			const links = input.links.columns[column.key];
			if (!links) {
				return {
					key,
					kind: "error",
					pending: false,
					results: [],
					diagnostics: ["Relation link configuration is missing."],
				};
			}
			const configDiagnostics = this.relationConfigurationDiagnostics(column, links, input.settings.defaultDirection);
			if (configDiagnostics.length) {
				return {
					key,
					kind: "error",
					pending: false,
					results: [],
					diagnostics: configDiagnostics,
				};
			}
			if (!this.cellVisible(key, input)) {
				return this.pendingCell(key, "relation");
			}
			return this.relationCell(key, note, column, column.column, links, descendants, input);
		}
		if (column.folderPath) {
			return { key, kind: "empty", pending: false, results: [], diagnostics: [] };
		}
		if (!note) {
			return {
				key,
				kind: "error",
				pending: false,
				results: [],
				diagnostics: ["The row note is unresolved."],
			};
		}
		switch (column.column.type) {
			case "file":
				return {
					key,
					kind: "file",
					pending: false,
					value: filePropertyValue(note, column.column.property, input.graph),
					results: [],
					diagnostics: [],
				};
			case "property":
				return {
					key,
					kind: "property",
					pending: false,
					value: Object.prototype.hasOwnProperty.call(note.frontmatter, column.column.property)
						? note.frontmatter[column.column.property]
						: undefined,
					results: [],
					diagnostics: [],
				};
			case "linked-notes":
				if (!this.cellVisible(key, input)) {
					return this.pendingCell(key, "linked-notes");
				}
				return this.directLinkedCell(key, note, column.column.direction, column.column.filters, input.graph);
		}
	}

	private relationCell(
		key: string,
		note: NoteRecord | undefined,
		column: MatrixLeafColumn,
		relation: RelationColumn,
		links: ResolvedDocumentLinks["columns"][string],
		descendants: Array<MatrixContextDescendant>,
		input: MatrixProjectInput,
	): MatrixCell {
		const rowDepth = propagationDepth(relation.propagation?.rows);
		const columnDepth = propagationDepth(relation.propagation?.columns);
		const rowContexts: Array<MatrixContextDescendant> = note
			? [{ path: note.path, depth: 0 }]
			: descendants.filter((context) => context.depth <= rowDepth);
		const columnContexts: Array<{ path?: string; depth: number }> = column.contextPath
			? [{ path: column.contextPath, depth: 0 }]
			: column.folderPath
				? (column.descendants ?? []).filter((context) => context.depth <= columnDepth)
				: [{ depth: 0 }];
		const maxEvaluations = relation.propagation?.maxEvaluations ?? 100;
		const evaluationCount = rowContexts.length * columnContexts.length;
		const diagnostics = evaluationCount > maxEvaluations
			? [`Propagation evaluated the first ${maxEvaluations} of ${evaluationCount} context combinations. Increase maxEvaluations or reduce propagation depths.`]
			: [];
		const merged = new Map<string, MatrixResult>();
		let evaluations = 0;
		outer: for (const row of rowContexts) {
			for (const columnContext of columnContexts) {
				if (evaluations >= maxEvaluations) {
					break outer;
				}
				evaluations += 1;
				const results = this.relationResults({
					column: relation,
					links,
					rowPath: row.path,
					columnPath: columnContext.path,
				}, input);
				for (const result of results) {
					const provenance = {
						rowPath: row.path,
						columnPath: columnContext.path,
						rowDepth: row.depth,
						columnDepth: columnContext.depth,
					};
					const existing = merged.get(result.path);
					if (!existing) {
						merged.set(result.path, {
							path: result.path,
							displayProperties: [...result.displayProperties],
							provenance: [provenance],
						});
						continue;
					}
					const currentProvenance = existing.provenance ?? [];
					if (!currentProvenance.some((item) =>
						item.rowPath === provenance.rowPath &&
						item.columnPath === provenance.columnPath &&
						item.rowDepth === provenance.rowDepth &&
						item.columnDepth === provenance.columnDepth
					)) {
						currentProvenance.push(provenance);
						existing.provenance = currentProvenance;
					}
				}
			}
		}
		const matched = [...merged.values()].sort((left, right) => {
			const leftNote = input.graph.note(left.path);
			const rightNote = input.graph.note(right.path);
			return leftNote && rightNote
				? compareNotes(leftNote, rightNote)
				: left.path.localeCompare(right.path);
		});
		const display = relation.presentation?.display ?? input.settings.defaultResultDisplay;
		const results = matched.filter((result) => {
			const candidate = input.graph.note(result.path);
			return candidate !== undefined && matchesCandidate(candidate, relation.presentation?.query, input.graph);
		}).map((result) => ({ ...result, display }));
		return {
			key,
			kind: "relation",
			pending: false,
			results,
			matchedCount: matched.length,
			diagnostics,
		};
	}

	private pendingCell(key: string, kind: MatrixCellKind): MatrixCell {
		return { key, kind, pending: true, results: [], diagnostics: [] };
	}

	private cellVisible(key: string, input: MatrixProjectInput): boolean {
		return !input.settings.deferredCellRendering ||
			input.viewState.visibleCells === undefined ||
			input.viewState.visibleCells.has(key);
	}

	private directLinkedCell(
		key: string,
		note: NoteRecord,
		direction: "incoming" | "outgoing",
		filter: CandidateFilter | undefined,
		graph: GraphSnapshot,
	): MatrixCell {
		const links = direction === "incoming" ? graph.incoming(note.path) : graph.outgoing(note.path);
		const paths = direction === "incoming"
			? links.map((link) => link.sourcePath)
			: links.map((link) => link.path);
		const results = paths
			.map((path) => graph.note(path))
			.filter((candidate): candidate is NoteRecord => candidate !== undefined)
			.filter((candidate) => matchesCandidate(candidate, filter, graph))
			.map((candidate) => ({ path: candidate.path, displayProperties: [] }));
		const diagnostics = direction === "outgoing"
			? graph.unresolved(note.path).map((link) => `Unresolved outgoing link "${link.linkpath}".`)
			: [];
		return { key, kind: "linked-notes", pending: false, results, diagnostics };
	}

	private relationConfigurationDiagnostics(
		column: MatrixLeafColumn,
		links: ResolvedDocumentLinks["columns"][string],
		defaultDirection: "directed" | "undirected",
	): Array<string> {
		const diagnostics: Array<string> = [];
		if (column.column.type === "relation" && column.column.root !== undefined && !column.contextPath && !column.folderPath) {
			diagnostics.push("The relation column note is unresolved.");
		}
		const direction = column.column.type === "relation"
			? column.column.direction ?? defaultDirection
			: defaultDirection;
		const required = direction === "directed"
			? [...links.requiredSources, ...links.requiredTargets]
			: links.required;
		for (const resolution of required) {
			if (!resolution.path) {
				diagnostics.push(resolutionError("Required context note", resolution));
			}
		}
		return diagnostics;
	}

	private relationResults(context: RelationContext, input: MatrixProjectInput): ReadonlyArray<MatrixResult> {
		const direction = context.column.direction ?? input.settings.defaultDirection;
		const match = context.column.match ?? input.settings.defaultMatch;
		const cacheKey = JSON.stringify({
			direction,
			match,
			row: context.rowPath,
			column: context.columnPath,
			required: context.links.required.map((link) => link.path),
			requiredSources: context.links.requiredSources.map((link) => link.path),
			requiredTargets: context.links.requiredTargets.map((link) => link.path),
			filters: context.column.filters,
			displayProperties: context.column.displayProperties,
		});
		const cached = this.relationCache.get(cacheKey);
		if (cached) {
			this.relationCache.delete(cacheKey);
			this.relationCache.set(cacheKey, cached);
			return cached;
		}

		const required = direction === "directed" ? [] : context.links.required.map((link) => link.path);
		const sourcePaths = direction === "directed"
			? [context.rowPath, ...context.links.requiredSources.map((link) => link.path)]
			: [];
		const targetPaths = direction === "directed"
			? [
					...(context.columnPath ? [context.columnPath] : []),
					...context.links.requiredTargets.map((link) => link.path),
				]
			: [];
		const contextPaths = direction === "undirected"
			? [context.rowPath, ...(context.columnPath ? [context.columnPath] : []), ...required]
			: [];
		const cleanSources = sourcePaths.filter((path): path is string => path !== undefined);
		const cleanTargets = targetPaths.filter((path): path is string => path !== undefined);
		const cleanContexts = contextPaths.filter((path): path is string => path !== undefined);
		const candidateSets = direction === "directed"
			? [
					...cleanSources.map((path) => pathSet(input.graph.outgoing(path))),
					...cleanTargets.map((path) => pathSet(input.graph.incoming(path).map((link) => ({ path: link.sourcePath })))),
				]
			: cleanContexts.map((path) => connectedSet(input.graph, path));
		const candidates = intersectSets(candidateSets);
		const results: Array<MatrixResult> = [];
		for (const path of candidates) {
			const note = input.graph.note(path);
			if (!note) {
				continue;
			}
			const matches = direction === "directed"
				? this.matchesDirected(input.graph, path, cleanSources, cleanTargets, match)
				: this.matchesUndirected(input.graph, path, cleanContexts, match);
			if (matches && matchesCandidate(note, context.column.filters, input.graph)) {
				results.push({ path, displayProperties: [...(context.column.displayProperties ?? [])] });
			}
		}
		results.sort((left, right) => {
			const leftNote = input.graph.note(left.path);
			const rightNote = input.graph.note(right.path);
			if (!leftNote || !rightNote) {
				return left.path.localeCompare(right.path);
			}
			return compareNotes(leftNote, rightNote);
		});
		const frozen = Object.freeze(results);
		this.relationCache.set(cacheKey, frozen);
		if (this.relationCache.size > this.cacheLimit) {
			const oldest = this.relationCache.keys().next().value;
			if (typeof oldest === "string") {
				this.relationCache.delete(oldest);
			}
		}
		return frozen;
	}

	private matchesDirected(
		graph: GraphSnapshot,
		path: string,
		sources: Array<string>,
		targets: Array<string>,
		match: "contains" | "exact",
	): boolean {
		const incoming = pathSet(graph.incoming(path).map((link) => ({ path: link.sourcePath })));
		const outgoing = pathSet(graph.outgoing(path));
		const requiredSources = new Set(sources);
		const requiredTargets = new Set(targets);
		return match === "exact"
			? setsEqual(incoming, requiredSources) && setsEqual(outgoing, requiredTargets)
			: containsAll(incoming, requiredSources) && containsAll(outgoing, requiredTargets);
	}

	private matchesUndirected(
		graph: GraphSnapshot,
		path: string,
		contexts: Array<string>,
		match: "contains" | "exact",
	): boolean {
		const connected = connectedSet(graph, path);
		const required = new Set(contexts);
		return match === "exact" ? setsEqual(connected, required) : containsAll(connected, required);
	}
}
