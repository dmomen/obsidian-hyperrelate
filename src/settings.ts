import { createNullRecord, isUnknownArray } from "./model";
import type {
	DirectedWriteJournal,
	HyperRelateSettings,
	RelationDirection,
	RelationMatch,
	ResultDisplay,
	StoredExpansionState,
} from "./model";

export const DEFAULT_SETTINGS: HyperRelateSettings = {
	includedFolders: [],
	excludedFolders: [],
	indexOnWorkspaceReady: true,
	showIndexDiagnostics: false,
	includeBodyLinks: true,
	includeFrontmatterLinks: true,
	includeEmbeds: true,
	includedFrontmatterProperties: [],
	excludedFrontmatterProperties: [],
	frontmatterBeforeBody: true,
	includeDirectSelfLinks: true,
	maxHierarchyDepth: 64,
	defaultDirection: "undirected",
	defaultMatch: "contains",
	defaultResultDisplay: "compact",
	maxInitialResultsPerCell: 20,
	showContextNotes: false,
	creationLinkProperty: "related",
	newNoteFolder: "",
	openCreatedNote: true,
	confirmBeforeUnlink: true,
	allowInlineBasicEdits: true,
	propertyChangeDebounce: 300,
	freezeFirstColumn: false,
	compactMarkdownPreviews: true,
	deferredCellRendering: true,
	indexUpdateBatchWindow: 50,
	showPerformanceDiagnostics: false,
	saveExpansionLocally: true,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const stringArray = (value: unknown, fallback: Array<string>): Array<string> =>
	Array.isArray(value)
		? value.filter((item): item is string => typeof item === "string")
		: [...fallback];

const isStringArray = (value: unknown): value is Array<string> =>
	Array.isArray(value) && value.every((item) => typeof item === "string");

const booleanValue = (value: unknown, fallback: boolean): boolean =>
	typeof value === "boolean" ? value : fallback;

const stringValue = (value: unknown, fallback: string): string =>
	typeof value === "string" ? value : fallback;

const numberValue = (
	value: unknown,
	fallback: number,
	minimum: number,
	maximum: number,
): number =>
	typeof value === "number" && Number.isFinite(value)
		? Math.min(maximum, Math.max(minimum, Math.round(value)))
		: fallback;

export const normalizeSettings = (value: unknown): HyperRelateSettings => {
	const stored = isRecord(value) ? value : {};
	const direction: RelationDirection =
		stored.defaultDirection === "directed" ? "directed" : "undirected";
	const match: RelationMatch = stored.defaultMatch === "exact" ? "exact" : "contains";
	const resultDisplay: ResultDisplay = stored.defaultResultDisplay === "full" ||
		stored.defaultResultDisplay === "property-only"
		? stored.defaultResultDisplay
		: "compact";

	return {
		includedFolders: stringArray(stored.includedFolders, DEFAULT_SETTINGS.includedFolders),
		excludedFolders: stringArray(stored.excludedFolders, DEFAULT_SETTINGS.excludedFolders),
		indexOnWorkspaceReady: booleanValue(
			stored.indexOnWorkspaceReady,
			DEFAULT_SETTINGS.indexOnWorkspaceReady,
		),
		showIndexDiagnostics: booleanValue(
			stored.showIndexDiagnostics,
			DEFAULT_SETTINGS.showIndexDiagnostics,
		),
		includeBodyLinks: booleanValue(
			stored.includeBodyLinks,
			DEFAULT_SETTINGS.includeBodyLinks,
		),
		includeFrontmatterLinks: booleanValue(
			stored.includeFrontmatterLinks,
			DEFAULT_SETTINGS.includeFrontmatterLinks,
		),
		includeEmbeds: booleanValue(stored.includeEmbeds, DEFAULT_SETTINGS.includeEmbeds),
		includedFrontmatterProperties: stringArray(
			stored.includedFrontmatterProperties,
			DEFAULT_SETTINGS.includedFrontmatterProperties,
		),
		excludedFrontmatterProperties: stringArray(
			stored.excludedFrontmatterProperties,
			DEFAULT_SETTINGS.excludedFrontmatterProperties,
		),
		frontmatterBeforeBody: booleanValue(
			stored.frontmatterBeforeBody,
			DEFAULT_SETTINGS.frontmatterBeforeBody,
		),
		includeDirectSelfLinks: booleanValue(
			stored.includeDirectSelfLinks,
			DEFAULT_SETTINGS.includeDirectSelfLinks,
		),
		maxHierarchyDepth: numberValue(
			stored.maxHierarchyDepth,
			DEFAULT_SETTINGS.maxHierarchyDepth,
			1,
			256,
		),
		defaultDirection: direction,
		defaultMatch: match,
		defaultResultDisplay: resultDisplay,
		maxInitialResultsPerCell: numberValue(
			stored.maxInitialResultsPerCell,
			DEFAULT_SETTINGS.maxInitialResultsPerCell,
			1,
			500,
		),
		showContextNotes: booleanValue(stored.showContextNotes, DEFAULT_SETTINGS.showContextNotes),
		creationLinkProperty: stringValue(
			stored.creationLinkProperty,
			DEFAULT_SETTINGS.creationLinkProperty,
		).trim() || DEFAULT_SETTINGS.creationLinkProperty,
		newNoteFolder: stringValue(stored.newNoteFolder, DEFAULT_SETTINGS.newNoteFolder),
		openCreatedNote: booleanValue(stored.openCreatedNote, DEFAULT_SETTINGS.openCreatedNote),
		confirmBeforeUnlink: booleanValue(stored.confirmBeforeUnlink, DEFAULT_SETTINGS.confirmBeforeUnlink),
		allowInlineBasicEdits: booleanValue(
			stored.allowInlineBasicEdits,
			DEFAULT_SETTINGS.allowInlineBasicEdits,
		),
		propertyChangeDebounce: numberValue(
			stored.propertyChangeDebounce,
			DEFAULT_SETTINGS.propertyChangeDebounce,
			0,
			5000,
		),
		freezeFirstColumn: booleanValue(stored.freezeFirstColumn, DEFAULT_SETTINGS.freezeFirstColumn),
		compactMarkdownPreviews: booleanValue(
			stored.compactMarkdownPreviews,
			DEFAULT_SETTINGS.compactMarkdownPreviews,
		),
		deferredCellRendering: booleanValue(
			stored.deferredCellRendering,
			DEFAULT_SETTINGS.deferredCellRendering,
		),
		indexUpdateBatchWindow: numberValue(
			stored.indexUpdateBatchWindow,
			DEFAULT_SETTINGS.indexUpdateBatchWindow,
			0,
			2000,
		),
		showPerformanceDiagnostics: booleanValue(
			stored.showPerformanceDiagnostics,
			DEFAULT_SETTINGS.showPerformanceDiagnostics,
		),
		saveExpansionLocally: booleanValue(
			stored.saveExpansionLocally,
			DEFAULT_SETTINGS.saveExpansionLocally,
		),
	};
};

export const normalizeExpansion = (
	value: unknown,
): Record<string, StoredExpansionState> => {
	if (!isRecord(value)) {
		return {};
	}

	const expansion = createNullRecord<StoredExpansionState>();
	for (const [path, state] of Object.entries(value)) {
		if (!isRecord(state)) {
			continue;
		}
		expansion[path] = {
			rows: stringArray(state.rows, []),
			columns: stringArray(state.columns, []),
		};
	}
	return expansion;
};

export const normalizeWriteJournals = (value: unknown): Array<DirectedWriteJournal> => {
	if (!Array.isArray(value)) {
		return [];
	}
	const journals: Array<DirectedWriteJournal> = [];
	const ids = new Set<string>();
	for (const candidate of value) {
		if (
			!isRecord(candidate) ||
			typeof candidate.id !== "string" ||
			!candidate.id ||
			ids.has(candidate.id) ||
			typeof candidate.documentPath !== "string" ||
			!candidate.documentPath ||
			typeof candidate.resultPath !== "string" ||
			!candidate.resultPath ||
			typeof candidate.property !== "string" ||
			!candidate.property ||
			(candidate.operation !== "create" && candidate.operation !== "link" && candidate.operation !== "unlink") ||
			typeof candidate.created !== "boolean" ||
			!isStringArray(candidate.createTargets) ||
			!isStringArray(candidate.completedSources) ||
			!isUnknownArray(candidate.changes)
		) {
			continue;
		}
		const changes = candidate.changes.flatMap((change) => {
			if (
				!isRecord(change) ||
				typeof change.sourcePath !== "string" ||
				!change.sourcePath ||
				!isStringArray(change.targetPaths) ||
				!change.targetPaths.every((path) => path.length > 0)
			) {
				return [];
			}
			return [{ sourcePath: change.sourcePath, targetPaths: [...change.targetPaths] }];
		});
		if (changes.length !== candidate.changes.length) {
			continue;
		}
		journals.push({
			id: candidate.id,
			documentPath: candidate.documentPath,
			operation: candidate.operation,
			resultPath: candidate.resultPath,
			property: candidate.property,
			created: candidate.created,
			createTargets: [...candidate.createTargets],
			changes,
			completedSources: [...candidate.completedSources],
			...(typeof candidate.lastError === "string" ? { lastError: candidate.lastError } : {}),
		});
		ids.add(candidate.id);
	}
	return journals;
};

export const splitList = (value: string): Array<string> => [
	...new Set(
		value
			.split(/[\n,]/)
			.map((item) => item.trim())
			.filter(Boolean),
	),
];
