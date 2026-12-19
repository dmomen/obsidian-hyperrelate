export type UnknownRecord = Record<string, unknown>;

export const createNullRecord = <TValue>(): Record<string, TValue> =>
	Object.create(null) as Record<string, TValue>;

export const isUnknownArray = (value: unknown): value is Array<unknown> => Array.isArray(value);

export const FILE_PROPERTIES = [
	"name",
	"path",
	"folder",
	"extension",
	"ctime",
	"mtime",
	"size",
	"tags",
	"links",
	"backlinks",
] as const;

export type FileProperty = (typeof FILE_PROPERTIES)[number];

export type LinkedNotesDirection = "incoming" | "outgoing";
export type RelationDirection = "directed" | "undirected";
export type RelationMatch = "contains" | "exact";
export type RowOrderMode = "native" | "custom";
export type ResultDisplay = "full" | "compact" | "property-only";
export type PropertyOperator =
	| "eq"
	| "neq"
	| "lt"
	| "lte"
	| "gt"
	| "gte"
	| "contains"
	| "exists"
	| "not-exists";

export interface PropertyCondition {
	property: string;
	operator: PropertyOperator;
	value?: unknown;
}

export interface CandidateFilter {
	includedFolders?: Array<string>;
	excludedFolders?: Array<string>;
	requiredTags?: Array<string>;
	excludedTags?: Array<string>;
	requiredProperties?: Array<string>;
	excludedProperties?: Array<string>;
	properties?: Array<PropertyCondition>;
	file?: Array<PropertyCondition>;
	pathContains?: string;
	nameContains?: string;
	and?: Array<CandidateFilter>;
	or?: Array<CandidateFilter>;
	not?: CandidateFilter;
}

export interface StoredLinkReference {
	sourcePath: string;
	original: string;
	linkpath: string;
	position?: number;
	frontmatterKey?: string;
}

export interface LinkedNote extends StoredLinkReference {
	path: string;
}

export type UnresolvedLink = StoredLinkReference;

export interface FolderRecord {
	path: string;
	name: string;
}

export interface FolderHierarchyEntry extends FolderRecord {
	kind: "folder";
}

export interface NoteHierarchyEntry {
	kind: "note";
	path: string;
	name: string;
}

export type HierarchyEntry = FolderHierarchyEntry | NoteHierarchyEntry;

export interface NoteRecord {
	path: string;
	name: string;
	folder: string;
	extension: string;
	ctime: number;
	mtime: number;
	size: number;
	tags: ReadonlyArray<string>;
	frontmatter: Readonly<UnknownRecord>;
}

export interface GraphSnapshot {
	readonly revision: number;
	readonly ready: boolean;
	readonly error?: string;
	readonly noteCount: number;
	readonly linkCount: number;
	note(path: string): NoteRecord | undefined;
	notes(): ReadonlyArray<NoteRecord>;
	folder(path: string): FolderRecord | undefined;
	children(folderPath: string): ReadonlyArray<HierarchyEntry>;
	outgoing(path: string): ReadonlyArray<LinkedNote>;
	incoming(path: string): ReadonlyArray<LinkedNote>;
	unresolved(path: string): ReadonlyArray<UnresolvedLink>;
	select(filter?: CandidateFilter): ReadonlyArray<NoteRecord>;
}

export interface GraphChange {
	revision: number;
	affectedPaths: ReadonlySet<string>;
	rebuild: boolean;
}

export interface RowSort {
	property: string;
	type?: "file" | "property";
	direction?: "asc" | "desc";
	missing?: "first" | "last";
}

export interface RowSource {
	root?: string;
	query?: CandidateFilter;
	filters?: CandidateFilter;
	sort?: Array<RowSort>;
	orderMode?: RowOrderMode;
	customOrder?: Array<string>;
	[key: string]: unknown;
}

interface ColumnBase {
	key: string;
	type: string;
	name?: string;
	[key: string]: unknown;
}

export interface FileColumn extends ColumnBase {
	type: "file";
	property: FileProperty;
}

export interface PropertyColumn extends ColumnBase {
	type: "property";
	property: string;
}

export interface LinkedNotesColumn extends ColumnBase {
	type: "linked-notes";
	direction: LinkedNotesDirection;
	filters?: CandidateFilter;
}

export interface PropagationAxis {
	depth?: number;
}

export interface RelationPropagation {
	rows?: PropagationAxis;
	columns?: PropagationAxis;
	maxEvaluations?: number;
}

export interface ResultPresentation {
	query?: CandidateFilter;
	display?: ResultDisplay;
}

export interface RelationColumn extends ColumnBase {
	type: "relation";
	root?: string;
	direction?: RelationDirection;
	match?: RelationMatch;
	required?: Array<string>;
	requiredSources?: Array<string>;
	requiredTargets?: Array<string>;
	filters?: CandidateFilter;
	displayProperties?: Array<string>;
	propagation?: RelationPropagation;
	presentation?: ResultPresentation;
}

export type MatrixColumn =
	| FileColumn
	| PropertyColumn
	| LinkedNotesColumn
	| RelationColumn;

export interface MatrixDisplaySettings {
	freezeFirstColumn?: boolean;
	showContextNotes?: boolean;
	columnWidths?: Record<string, number>;
	[key: string]: unknown;
}

export interface MatrixDocument extends UnknownRecord {
	version: 2;
	type: "matrix";
	name?: string;
	rows: RowSource;
	columns: Array<MatrixColumn>;
	settings?: MatrixDisplaySettings;
}

export interface LinkResolution {
	original: string;
	linkpath: string;
	path?: string;
}

export interface FolderResolution {
	original: string;
	folderPath: string;
	path?: string;
}

export interface ResolvedColumnLinks {
	root?: FolderResolution;
	required: Array<LinkResolution>;
	requiredSources: Array<LinkResolution>;
	requiredTargets: Array<LinkResolution>;
}

export interface ResolvedDocumentLinks {
	rowRoot?: FolderResolution;
	columns: Readonly<Record<string, ResolvedColumnLinks>>;
}

export interface DocumentDiagnostic {
	message: string;
	line?: number;
	column?: number;
}

export type DocumentParseResult =
	| { status: "valid"; document: MatrixDocument }
	| { status: "invalid" | "unsupported"; diagnostics: Array<DocumentDiagnostic> };

export type NativePropertyValue = string | number | boolean | Array<string | number | boolean>;

export interface NativeLinkChange {
	sourcePath: string;
	targetPaths: Array<string>;
}

export interface DirectedWriteJournal {
	id: string;
	documentPath: string;
	operation: "create" | "link" | "unlink";
	resultPath: string;
	property: string;
	created: boolean;
	createTargets: Array<string>;
	changes: Array<NativeLinkChange>;
	completedSources: Array<string>;
	lastError?: string;
}

export interface DirectedWriteResult {
	status: "complete" | "partial";
	resultPath: string;
	journalId?: string;
	error?: string;
}

export interface HyperRelateSettings {
	includedFolders: Array<string>;
	excludedFolders: Array<string>;
	indexOnWorkspaceReady: boolean;
	showIndexDiagnostics: boolean;
	includeBodyLinks: boolean;
	includeFrontmatterLinks: boolean;
	includeEmbeds: boolean;
	includedFrontmatterProperties: Array<string>;
	excludedFrontmatterProperties: Array<string>;
	frontmatterBeforeBody: boolean;
	includeDirectSelfLinks: boolean;
	maxHierarchyDepth: number;
	defaultDirection: RelationDirection;
	defaultMatch: RelationMatch;
	defaultResultDisplay: ResultDisplay;
	maxInitialResultsPerCell: number;
	showContextNotes: boolean;
	creationLinkProperty: string;
	newNoteFolder: string;
	openCreatedNote: boolean;
	confirmBeforeUnlink: boolean;
	allowInlineBasicEdits: boolean;
	propertyChangeDebounce: number;
	freezeFirstColumn: boolean;
	compactMarkdownPreviews: boolean;
	deferredCellRendering: boolean;
	indexUpdateBatchWindow: number;
	showPerformanceDiagnostics: boolean;
	saveExpansionLocally: boolean;
}

export interface StoredExpansionState {
	rows: Array<string>;
	columns: Array<string>;
}

export interface MatrixProjectionState {
	expandedRows: ReadonlySet<string>;
	expandedColumns: ReadonlySet<string>;
	visibleCells?: ReadonlySet<string>;
}
