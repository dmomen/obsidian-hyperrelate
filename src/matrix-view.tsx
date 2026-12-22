import {
	App,
	Component,
	Keymap,
	MarkdownRenderer,
	Notice,
	normalizePath,
	setIcon,
	TFile,
	TFolder,
} from "obsidian";
import {
	ColumnDef,
	flexRender,
	tableFeatures,
	useTable,
} from "@tanstack/react-table";
import {
	KeyboardEvent as ReactKeyboardEvent,
	MouseEvent as ReactMouseEvent,
	PointerEvent as ReactPointerEvent,
	Fragment,
	ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { addMatrixNoteColumn, extractLinkpath, resolveDocumentLinks } from "./document";
import { matrixToHtml, matrixToMarkdown } from "./export";
import { isUnknownArray } from "./model";
import type { VaultGraphStore } from "./graph";
import { collectRowDescendantKeys, MatrixEngine, reorderCustomOrder } from "./matrix";
import type { RowDropPosition } from "./matrix";
import type {
	MatrixCell,
	MatrixHeaderNode,
	MatrixLeafColumn,
	MatrixResult,
	MatrixRow,
} from "./matrix";
import type {
	HyperRelateSettings,
	DirectedWriteResult,
	MatrixDocument,
	ResolvedColumnLinks,
	ResultDisplay,
	RowSource,
	StoredExpansionState,
} from "./model";
import { chooseNativeOrder, chooseNote, confirmNoteAction, promptForName, showNoteActions } from "./note-actions";
import type { BulkWriteOperation, BulkWriteResult, NoteWriter, RelationWriteInput } from "./note-writer";
import { hasConsistentDateValues, PropertyEditor } from "./property-editor";

const features = tableFeatures({});
type MatrixColumnDef = ColumnDef<typeof features, MatrixRow, unknown>;

const columnDefinition = (node: MatrixHeaderNode): MatrixColumnDef => {
	if (node.leaf) {
		const leaf = node.leaf;
		return {
			id: leaf.id,
			header: node.label,
			accessorFn: (row) => row.cells[leaf.id],
		};
	}
	return {
		id: node.id,
		header: node.label,
		columns: node.children.map(columnDefinition),
	};
};

const collectHeaderNodes = (
	nodes: Array<MatrixHeaderNode>,
	target: Map<string, MatrixHeaderNode>,
): void => {
	for (const node of nodes) {
		target.set(node.id, node);
		collectHeaderNodes(node.children, target);
	}
};

const scalarText = (value: unknown): string => {
	if (value === undefined || value === null) {
		return "";
	}
	if (typeof value === "string") {
		return value;
	}
	if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
		return String(value);
	}
	if (Array.isArray(value)) {
		return value.map(scalarText).join(", ");
	}
	try {
		return JSON.stringify(value);
	} catch {
		return "Unsupported value";
	}
};

interface NoteLinkProps {
	app: App;
	hoverParent: Component;
	sourcePath: string;
	path: string;
	label: string;
}

const NoteLink = ({ app, hoverParent, sourcePath, path, label }: NoteLinkProps) => {
	const open = (event: ReactMouseEvent<HTMLAnchorElement>): void => {
		event.preventDefault();
		const newLeaf = Keymap.isModEvent(event.nativeEvent);
		void app.workspace.openLinkText(path, sourcePath, newLeaf);
	};
	return (
		<a
			className="internal-link"
			href={path}
			data-href={path}
			onClick={open}
			onMouseOver={(event) => {
				app.workspace.trigger("hover-link", {
					event: event.nativeEvent,
					source: "hyperrelate-matrix",
					hoverParent,
					targetEl: event.currentTarget,
					linktext: path,
					sourcePath,
				});
			}}
		>
			{label}
		</a>
	);
};

interface NoteMenuButtonProps {
	app: App;
	writer: NoteWriter;
	path: string;
	sourcePath: string;
	variant?: "row" | "result";
	onUnlink?: () => void;
	onAddColumn?: (path: string) => void;
}

const NoteMenuButton = ({ app, writer, path, sourcePath, variant = "row", onUnlink, onAddColumn }: NoteMenuButtonProps) => {
	const buttonRef = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (buttonRef.current) {
			setIcon(buttonRef.current, "more-vertical");
		}
	}, []);
	return (
		<button
			ref={buttonRef}
			type="button"
			className={`hyperrelate-note-actions hyperrelate-${variant}-note-actions`}
			aria-label={`Actions for ${path}`}
			title="Note actions"
			onClick={(event) => showNoteActions(app, writer, path, sourcePath, event.nativeEvent, onUnlink, onAddColumn)}
		/>
	);
};

const propertyTypeIcon = (property: string, value: unknown): string => {
	if (property === "tags") {
		return "tags";
	}
	if (typeof value === "boolean") {
		return "check-square";
	}
	if (typeof value === "number") {
		return "binary";
	}
	if (Array.isArray(value)) {
		return "list";
	}
	if (typeof value === "string") {
		if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
			return "calendar";
		}
		if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
			return "clock";
		}
	}
	return "text";
};

interface PropertyTypeIconProps {
	property: string;
	value: unknown;
}

const PropertyTypeIcon = ({ property, value }: PropertyTypeIconProps) => {
	const iconRef = useRef<HTMLSpanElement>(null);
	const icon = propertyTypeIcon(property, value);
	useEffect(() => {
		if (iconRef.current) {
			setIcon(iconRef.current, icon);
		}
	}, [icon]);
	return <span ref={iconRef} className="hyperrelate-result-property-icon" aria-hidden="true" />;
};

interface NativeValueProps extends Omit<NoteLinkProps, "path" | "label"> {
	value: unknown;
}

const NativeValue = ({ app, hoverParent, sourcePath, value }: NativeValueProps) => {
	if (isUnknownArray(value)) {
		return (
			<span className="hyperrelate-scalar">
				{value.map((item, index) => (
					<span key={index}>
						{index > 0 ? ", " : ""}
						<NativeValue app={app} hoverParent={hoverParent} sourcePath={sourcePath} value={item} />
					</span>
				))}
			</span>
		);
	}
	if (typeof value === "string" && /^!?\[\[[^\]]+\]\]$/.test(value.trim())) {
		const linkpath = extractLinkpath(value);
		const destination = app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath);
		if (destination instanceof TFile && destination.extension === "md") {
			return (
				<NoteLink
					app={app}
					hoverParent={hoverParent}
					sourcePath={sourcePath}
					path={destination.path}
					label={destination.basename}
				/>
			);
		}
	}
	return <span className="hyperrelate-scalar">{scalarText(value)}</span>;
};

interface MarkdownPreviewProps {
	app: App;
	path: string;
	full?: boolean;
}

const MarkdownPreview = ({ app, path, full = false }: MarkdownPreviewProps) => {
	const elementRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = elementRef.current;
		if (!element) {
			return;
		}
		let active = true;
		const component = new Component();
		component.load();
		const render = async (): Promise<void> => {
			const file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) {
				return;
			}
			try {
				const source = await app.vault.cachedRead(file);
				if (!active) {
					return;
				}
				const body = source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
				const preview = full ? body : body.slice(0, 600);
				if (preview) {
					await MarkdownRenderer.render(app, preview, element, path, component);
				}
			} catch {
				if (active) {
					element.textContent = "Preview unavailable.";
				}
			}
		};
		void render();
		return () => {
			active = false;
			component.unload();
			element.replaceChildren();
		};
	}, [app, full, path]);
	return <div className={`hyperrelate-result-preview${full ? " hyperrelate-result-preview-full" : ""}`} ref={elementRef} />;
};

const resultSelectionKey = (cellKey: string, resultPath: string): string =>
	JSON.stringify([cellKey, resultPath]);

interface MatrixSelection {
	enabled: boolean;
	selectedCells: ReadonlySet<string>;
	selectedResults: ReadonlySet<string>;
	onToggleCell: (cellKey: string) => void;
	onToggleResult: (cellKey: string, resultPath: string) => void;
}

interface ResultListProps {
	app: App;
	hoverParent: Component;
	sourcePath: string;
	graph: VaultGraphStore;
	writer: NoteWriter;
	cell: MatrixCell;
	settings: HyperRelateSettings;
	documentSettings: MatrixDocument["settings"];
	selection: MatrixSelection;
	onCreate?: () => void;
	onLink?: () => void;
	onUnlink: (path: string) => void;
}

const ResultList = ({
	app,
	hoverParent,
	sourcePath,
	graph,
	writer,
	cell,
	settings,
	documentSettings,
	selection,
	onCreate,
	onLink,
	onUnlink,
}: ResultListProps) => {
	const [showAll, setShowAll] = useState(false);
	const visibleResults = showAll
		? cell.results
		: cell.results.slice(0, settings.maxInitialResultsPerCell);
	const showContextNotes = documentSettings?.showContextNotes ?? settings.showContextNotes;
	return (
		<div className="hyperrelate-results">
			{visibleResults.map((result) => (
				<ResultCard
					key={result.path}
					result={result}
					app={app}
					hoverParent={hoverParent}
					sourcePath={sourcePath}
					graph={graph}
					writer={writer}
					settings={settings}
					display={result.display ?? settings.defaultResultDisplay}
					showContextNotes={showContextNotes && (result.display ?? settings.defaultResultDisplay) !== "property-only"}
					showPreview={cell.kind === "relation" && (
						result.display === "full" ||
						((result.display ?? settings.defaultResultDisplay) === "compact" && settings.compactMarkdownPreviews)
					)}
					selected={selection.selectedResults.has(resultSelectionKey(cell.key, result.path))}
					selectionEnabled={selection.enabled}
					onSelect={() => selection.onToggleResult(cell.key, result.path)}
					onUnlink={() => onUnlink(result.path)}
				/>
			))}
			<div className="hyperrelate-cell-actions">
				{onCreate && <button type="button" onClick={onCreate}>Add note</button>}
				{onLink && <button type="button" onClick={onLink}>Link note</button>}
			</div>
			{cell.results.length > settings.maxInitialResultsPerCell && (
				<button className="hyperrelate-show-all" type="button" onClick={() => setShowAll((value) => !value)}>
					{showAll
						? "Show fewer"
						: `Show all ${cell.results.length}`}
				</button>
			)}
		</div>
	);
};

interface ResultCardProps {
	app: App;
	hoverParent: Component;
	sourcePath: string;
	graph: VaultGraphStore;
	writer: NoteWriter;
	settings: HyperRelateSettings;
	result: MatrixResult;
	display: ResultDisplay;
	showContextNotes: boolean;
	showPreview: boolean;
	selected: boolean;
	selectionEnabled: boolean;
	onSelect: () => void;
	onUnlink: () => void;
}

const ResultCard = ({
	app,
	hoverParent,
	sourcePath,
	graph,
	writer,
	settings,
	result,
	display,
	showContextNotes,
	showPreview,
	selected,
	selectionEnabled,
	onSelect,
	onUnlink,
}: ResultCardProps) => {
	const snapshot = graph.read();
	const note = snapshot.note(result.path);
	if (!note) {
		return <div className="hyperrelate-diagnostic">Missing note: {result.path}</div>;
	}
	const connected = showContextNotes
		? [...new Set([
				...snapshot.outgoing(result.path).map((link) => link.path),
				...snapshot.incoming(result.path).map((link) => link.sourcePath),
			])]
		: [];
	const provenance = result.provenance ?? [];
	const showProvenance = provenance.length > 1 || provenance.some((item) => item.rowDepth > 0 || item.columnDepth > 0);
	return (
		<article className={`hyperrelate-result-card${selected ? " hyperrelate-selected-result" : ""}`} aria-label={`Result ${note.name}`}>
			<div className="hyperrelate-result-card-header">
				{selectionEnabled && (
					<input
						type="checkbox"
						className="hyperrelate-result-select"
						checked={selected}
						onChange={onSelect}
						aria-label={`Select result ${note.name}`}
					/>
				)}
				<NoteLink
					app={app}
					hoverParent={hoverParent}
					sourcePath={sourcePath}
					path={result.path}
					label={note.name}
				/>
				<NoteMenuButton app={app} writer={writer} path={result.path} sourcePath={sourcePath} variant="result" onUnlink={onUnlink} />
			</div>
			{result.displayProperties.length > 0 && (
				<dl className="hyperrelate-result-properties">
					{result.displayProperties.map((property) => {
						const value = Object.prototype.hasOwnProperty.call(note.frontmatter, property)
							? note.frontmatter[property]
							: undefined;
						return (
							<Fragment key={property}>
								<dt>
									<PropertyTypeIcon property={property} value={value} />
									<span>{property}</span>
								</dt>
								<dd>
									<PropertyEditor
										key={`${result.path}:${property}`}
										app={app}
										writer={writer}
										path={result.path}
										property={property}
										value={value}
										settings={settings}
									>
										<NativeValue app={app} hoverParent={hoverParent} sourcePath={result.path} value={value} />
									</PropertyEditor>
								</dd>
							</Fragment>
						);
					})}
				</dl>
			)}
			{connected.length > 0 && (
				<div className="hyperrelate-result-context">
					{connected.map((path) => {
						const linked = snapshot.note(path);
						return linked ? (
							<NoteLink
								key={path}
								app={app}
								hoverParent={hoverParent}
								sourcePath={sourcePath}
								path={path}
								label={linked.name}
							/>
						) : null;
					})}
				</div>
			)}
			{showProvenance && (
				<details className="hyperrelate-result-provenance">
					<summary>Provenance ({provenance.length})</summary>
					<ul>
						{provenance.map((item) => (
							<li key={`${item.rowPath}:${item.columnPath ?? ""}:${item.rowDepth}:${item.columnDepth}`}>
								<span>Row </span>
								<NoteLink app={app} hoverParent={hoverParent} sourcePath={sourcePath} path={item.rowPath} label={snapshot.note(item.rowPath)?.name ?? item.rowPath} />
								{item.columnPath && (
									<>
										<span>, column </span>
										<NoteLink app={app} hoverParent={hoverParent} sourcePath={sourcePath} path={item.columnPath} label={snapshot.note(item.columnPath)?.name ?? item.columnPath} />
									</>
								)}
								<span>{`, row depth ${item.rowDepth}, column depth ${item.columnDepth}`}</span>
							</li>
						))}
					</ul>
				</details>
			)}
			{showPreview && <MarkdownPreview app={app} path={result.path} full={display === "full"} />}
		</article>
	);
};

interface DeferredCellProps {
	cell: MatrixCell;
	activated: boolean;
	onActivate: (key: string) => void;
	children: ReactNode;
}

const DeferredCell = ({ cell, activated, onActivate, children }: DeferredCellProps) => {
	const elementRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = elementRef.current;
		if (!element || !cell.pending || activated) {
			return;
		}
		if (typeof IntersectionObserver === "undefined") {
			onActivate(cell.key);
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					onActivate(cell.key);
					observer.disconnect();
				}
			},
			{ rootMargin: "200px" },
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, [activated, cell.key, cell.pending, onActivate]);
	if (cell.pending && !activated) {
		return (
			<div
				ref={elementRef}
				className="hyperrelate-deferred-cell"
				aria-label="Cell content is deferred until visible"
			/>
		);
	}
	return <>{children}</>;
};

interface RowDragPreview {
	sourceKey: string;
	parentKey: string;
	targetKey?: string;
	position?: RowDropPosition;
}

interface RowOrderControls {
	enabled: boolean;
	canEdit: boolean;
	siblings: Array<MatrixRow>;
	onReorder: (sourceKey: string, targetKey: string, position: RowDropPosition) => void;
	onPreview: (preview: RowDragPreview | undefined) => void;
	onAnnounce: (message: string) => void;
}

interface RowReorderHandleProps {
	row: MatrixRow;
	controls: RowOrderControls;
}

const RowReorderHandle = ({ row, controls }: RowReorderHandleProps) => {
	const iconRef = useRef<HTMLSpanElement>(null);
	const pointerId = useRef<number | undefined>(undefined);
	const drop = useRef<{ targetKey: string; position: RowDropPosition } | undefined>(undefined);
	useEffect(() => {
		if (iconRef.current) {
			setIcon(iconRef.current, "grip-vertical");
		}
	}, []);
	const parentKey = row.parentKey ?? "";
	const canReorder = controls.enabled && controls.canEdit && controls.siblings.length > 1;
	const clearPreview = (): void => {
		pointerId.current = undefined;
		drop.current = undefined;
		controls.onPreview(undefined);
	};
	const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
		if (pointerId.current !== event.pointerId) {
			return;
		}
		const element = event.currentTarget.ownerDocument.elementFromPoint(event.clientX, event.clientY);
		const targetRowElement = element?.closest<HTMLElement>("[data-hyperrelate-row]");
		const targetKey = targetRowElement?.dataset.hyperrelateRow;
		const target = controls.siblings.find((sibling) => sibling.key === targetKey);
		if (!target || target.key === row.key || !targetRowElement) {
			drop.current = undefined;
			controls.onPreview({ sourceKey: row.key, parentKey });
			return;
		}
		const bounds = targetRowElement.getBoundingClientRect();
		const position: RowDropPosition = event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
		drop.current = { targetKey: target.key, position };
		controls.onPreview({ sourceKey: row.key, parentKey, targetKey: target.key, position });
	};
	return (
		<button
			type="button"
			className="hyperrelate-row-reorder"
			disabled={!canReorder}
			aria-label={`Reorder ${row.label}`}
			title={canReorder
				? "Drag before or after a sibling. Use Up and Down Arrow keys as an alternative."
				: controls.enabled
					? "Custom order cannot be edited while the document has an external-change conflict."
					: "Enable custom row order to reorder siblings."}
			onPointerDown={(event) => {
				if (!canReorder || event.button !== 0) {
					return;
				}
				event.preventDefault();
				event.stopPropagation();
				pointerId.current = event.pointerId;
				event.currentTarget.setPointerCapture(event.pointerId);
				controls.onPreview({ sourceKey: row.key, parentKey });
				controls.onAnnounce(`Moving ${row.label}. Choose before or after another row in the same sibling group.`);
			}}
			onPointerMove={onPointerMove}
			onPointerUp={(event) => {
				if (pointerId.current !== event.pointerId) {
					return;
				}
				const completedDrop = drop.current;
				if (event.currentTarget.hasPointerCapture(event.pointerId)) {
					event.currentTarget.releasePointerCapture(event.pointerId);
				}
				clearPreview();
				if (completedDrop) {
					controls.onReorder(row.key, completedDrop.targetKey, completedDrop.position);
				}
			}}
			onPointerCancel={clearPreview}
			onKeyDown={(event) => {
				if (!canReorder || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) {
					return;
				}
				event.preventDefault();
				const index = controls.siblings.findIndex((sibling) => sibling.key === row.key);
				const target = controls.siblings[index + (event.key === "ArrowUp" ? -1 : 1)];
				if (!target) {
					controls.onAnnounce(`${row.label} is already ${event.key === "ArrowUp" ? "first" : "last"} in its sibling group.`);
					return;
				}
				controls.onReorder(row.key, target.key, event.key === "ArrowUp" ? "before" : "after");
			}}
		>
			<span ref={iconRef} aria-hidden="true" />
		</button>
	);
};

interface CellContentProps {
	cell: MatrixCell;
	row: MatrixRow;
	column: MatrixLeafColumn;
	property?: string;
	dateProperty?: boolean;
	links?: ResolvedColumnLinks;
	app: App;
	hoverParent: Component;
	sourcePath: string;
	graph: VaultGraphStore;
	writer: NoteWriter;
	settings: HyperRelateSettings;
	documentSettings: MatrixDocument["settings"];
	selection: MatrixSelection;
	activated: boolean;
	onActivate: (key: string) => void;
	onToggleRow: (key: string, recursive?: boolean) => void;
	onWriteReport: (results: Array<BulkWriteResult>) => void;
	onAddColumn?: (path: string, name: string) => void;
	orderControls?: RowOrderControls;
}

const resolvedPaths = (links: Array<{ path?: string }>): Array<string> =>
	links.flatMap((link) => link.path ? [link.path] : []);

interface RelationWriteOptions {
	documentPath: string;
	rowPath: string;
	columnPath?: string;
	column: MatrixLeafColumn;
	links: ResolvedColumnLinks;
	settings: HyperRelateSettings;
	resultPath?: string;
	title?: string;
}

const makeRelationWriteInput = (options: RelationWriteOptions): RelationWriteInput => {
	const relation = options.column.column;
	if (relation.type !== "relation") {
		throw new Error("This operation requires a relation column.");
	}
	const direction = relation.direction ?? options.settings.defaultDirection;
	return {
		documentPath: options.documentPath,
		resultPath: options.resultPath,
		title: options.title,
		direction,
		sourcePaths: direction === "directed"
			? [options.rowPath, ...resolvedPaths(options.links.requiredSources)]
			: [],
		targetPaths: direction === "directed"
			? [...(options.columnPath ? [options.columnPath] : []), ...resolvedPaths(options.links.requiredTargets)]
			: [],
		contextPaths: direction === "undirected"
			? [options.rowPath, ...(options.columnPath ? [options.columnPath] : []), ...resolvedPaths(options.links.required)]
			: [],
		property: options.settings.creationLinkProperty,
		newNoteFolder: options.settings.newNoteFolder,
	};
};

const CellContent = (props: CellContentProps) => {
	const { cell, row, activated, onActivate } = props;
	if (cell.kind === "empty") {
		return null;
	}
	const rowName = props.column.column.type === "file" && props.property === "name";
	if (cell.kind === "error" && !rowName) {
		return (
			<div className="hyperrelate-diagnostics">
				{cell.diagnostics.map((diagnostic) => <div key={diagnostic}>{diagnostic}</div>)}
			</div>
		);
	}
	if (cell.kind === "file" || cell.kind === "property" || rowName) {
		if (rowName) {
			return (
				<div className="hyperrelate-row-note" style={{ paddingInlineStart: `${row.depth * 1.25}rem` }}>
					{props.orderControls?.enabled && <RowReorderHandle row={row} controls={props.orderControls} />}
					{row.hasChildren && (
						<button
							type="button"
							className="hyperrelate-expansion"
							aria-label={row.expanded ? `Collapse ${row.label}` : `Expand ${row.label}`}
							aria-expanded={row.expanded}
							title="Click to expand or collapse. Alt-click to include descendants."
							onClick={(event) => props.onToggleRow(row.key, event.altKey)}
						>
							{row.expanded ? "▾" : "▸"}
						</button>
					)}
					{!row.hasChildren && <span className="hyperrelate-expansion-spacer" />}
					{row.notePath ? (
						<NoteLink
							app={props.app}
							hoverParent={props.hoverParent}
							sourcePath={props.sourcePath}
							path={row.notePath}
							label={row.label}
						/>
					) : <span>{row.label}</span>}
					{row.diagnostics.length > 0 && (
						<span className="hyperrelate-row-warning" title={row.diagnostics.join("\n")}>!</span>
					)}
					{row.notePath && (
						<NoteMenuButton
							app={props.app}
							writer={props.writer}
							path={row.notePath}
							sourcePath={props.sourcePath}
							onAddColumn={props.onAddColumn ? (path) => props.onAddColumn?.(path, row.label) : undefined}
						/>
					)}
				</div>
			);
		}
		if ((props.property === "ctime" || props.property === "mtime") && typeof cell.value === "number") {
			return <>{new Date(cell.value).toLocaleString()}</>;
		}
		const nativeValue = (
			<NativeValue app={props.app} hoverParent={props.hoverParent} sourcePath={row.notePath ?? props.sourcePath} value={cell.value} />
		);
		if (cell.kind === "property" && row.notePath && props.property) {
			return (
				<PropertyEditor
					key={`${row.notePath}:${props.property}`}
					app={props.app}
					writer={props.writer}
					path={row.notePath}
					property={props.property}
					value={cell.value}
					dateProperty={props.dateProperty}
					settings={props.settings}
				>
					{nativeValue}
				</PropertyEditor>
			);
		}
		return nativeValue;
	}

	const relationBase = (resultPath?: string): RelationWriteInput | undefined => {
		if (!row.notePath || props.column.column.type !== "relation" || !props.links || props.column.folderPath ||
			(props.column.column.root !== undefined && !props.column.contextPath)) {
			return undefined;
		}
		return makeRelationWriteInput({
			documentPath: props.sourcePath,
			rowPath: row.notePath,
			columnPath: props.column.contextPath,
			column: props.column,
			links: props.links,
			settings: props.settings,
			resultPath,
		});
	};
	const reportWrite = (result: DirectedWriteResult): void => {
		if (result.status === "partial") {
			new Notice(`The write is incomplete: ${result.error ?? "Unknown error"}. Recovery is available above the matrix.`);
		}
	};
	const runWrite = async (operation: () => Promise<DirectedWriteResult>): Promise<DirectedWriteResult | undefined> => {
		try {
			const result = await operation();
			reportWrite(result);
			return result;
		} catch (error) {
			new Notice(error instanceof Error ? error.message : String(error));
			return undefined;
		}
	};
	const confirmUnlink = async (path: string): Promise<boolean> => {
		if (!props.settings.confirmBeforeUnlink) {
			return true;
		}
		return confirmNoteAction(
			props.app,
			"Unlink note",
			`Remove the native links that connect ${path} to this cell context? This can affect other matrices. The note will not be deleted.`,
			"Unlink",
		);
	};
	const createResult = relationBase() ? (): void => {
		promptForName(props.app, {
			title: "Create relation result",
			confirmLabel: "Create",
			onSubmit: (title) => {
				const input = relationBase();
				if (!input) {
					return;
				}
				void runWrite(() => props.writer.createRelation({ ...input, title })).then((result) => {
					if (result?.status === "complete" && props.settings.openCreatedNote) {
						void props.app.workspace.openLinkText(result.resultPath, props.sourcePath, false);
					}
				});
			},
		});
	} : undefined;
	const linkExisting = (): void => {
		chooseNote(props.app, (path) => {
			const relation = relationBase(path);
			if (relation) {
				void runWrite(() => props.writer.linkRelation(relation));
				return;
			}
			if (!row.notePath || props.column.column.type !== "linked-notes") {
				return;
			}
			const sourcePath = props.column.column.direction === "outgoing" ? row.notePath : path;
			const targetPath = props.column.column.direction === "outgoing" ? path : row.notePath;
			void props.writer.linkDirect(sourcePath, targetPath, props.settings.creationLinkProperty)
				.catch((error: unknown) => new Notice(error instanceof Error ? error.message : String(error)));
		});
	};
	const unlink = (path: string): void => {
		void (async () => {
			if (!await confirmUnlink(path)) {
				return;
			}
			if (props.column.column.type === "relation" && props.links) {
				const relationLinks = props.links;
				const result = cell.results.find((candidate) => candidate.path === path);
				const provenance = result?.provenance?.length
					? result.provenance
					: row.notePath
						? [{ rowPath: row.notePath, columnPath: props.column.contextPath, rowDepth: 0, columnDepth: 0 }]
						: [];
				const operations: Array<BulkWriteOperation> = provenance.map((item, index) => ({
					key: `${cell.key}:${index}`,
					label: `${row.label} / ${props.column.label}: ${path}`,
					type: "unlink-relation",
					input: makeRelationWriteInput({
						documentPath: props.sourcePath,
						rowPath: item.rowPath,
						columnPath: item.columnPath,
						column: props.column,
						links: relationLinks,
						settings: props.settings,
						resultPath: path,
					}),
				}));
				if (!operations.length) {
					new Notice("The result no longer has a resolved relation context.");
					return;
				}
				try {
					const results = await props.writer.writeBatch(operations);
					props.onWriteReport(results);
					const incomplete = results.filter((item) => item.status !== "complete").length;
					if (incomplete) {
						new Notice(`${incomplete} unlink ${incomplete === 1 ? "step needs" : "steps need"} attention. See the write operation report.`);
					}
				} catch (error) {
					new Notice(error instanceof Error ? error.message : String(error));
				}
				return;
			}
			if (!row.notePath || props.column.column.type !== "linked-notes") {
				return;
			}
			const sourcePath = props.column.column.direction === "outgoing" ? row.notePath : path;
			const targetPath = props.column.column.direction === "outgoing" ? path : row.notePath;
			try {
				await props.writer.unlinkDirect(sourcePath, targetPath);
			} catch (error) {
				new Notice(error instanceof Error ? error.message : String(error));
			}
		})();
	};
	return (
		<div className="hyperrelate-cell-content">
			{props.selection.enabled && (
				<div className="hyperrelate-cell-select">
					<input
						type="checkbox"
						checked={props.selection.selectedCells.has(cell.key)}
						onChange={() => props.selection.onToggleCell(cell.key)}
						aria-label={`Select cell at ${row.label}, ${props.column.label}`}
					/>
				</div>
			)}
			<DeferredCell cell={cell} activated={activated} onActivate={onActivate}>
				{cell.diagnostics.length > 0 && (
					<div className="hyperrelate-diagnostics">
						{cell.diagnostics.map((diagnostic) => <div key={diagnostic}>{diagnostic}</div>)}
					</div>
				)}
				{!cell.pending && (
					<ResultList
						app={props.app}
						hoverParent={props.hoverParent}
						sourcePath={props.sourcePath}
						graph={props.graph}
						writer={props.writer}
						cell={cell}
						settings={props.settings}
						documentSettings={props.documentSettings}
						selection={props.selection}
						onCreate={createResult}
							onLink={props.column.column.type === "linked-notes" || relationBase() ? linkExisting : undefined}
						onUnlink={unlink}
					/>
				)}
			</DeferredCell>
		</div>
	);
};

const WriteRecovery = ({ app, writer, documentPath }: { app: App; writer: NoteWriter; documentPath: string }) => {
	const [busy, setBusy] = useState<string | undefined>();
	const journals = writer.listJournals().filter((journal) => journal.documentPath === documentPath);
	if (!journals.length) {
		return null;
	}
	return (
		<div className="hyperrelate-recovery" role="alert">
			{journals.map((journal) => (
				<div key={journal.id}>
					<strong>Incomplete {journal.operation} operation</strong>
					<span>{journal.resultPath}</span>
					<span>{journal.completedSources.length} of {journal.changes.length} source steps saved.</span>
					{journal.lastError && <span>{journal.lastError}</span>}
					<div className="hyperrelate-recovery-actions">
						<button
							type="button"
							disabled={busy === journal.id}
							onClick={() => {
								setBusy(journal.id);
								void writer.retryJournal(journal.id).then((result) => {
									reportRecoveryResult(result);
								}).catch((error: unknown) => {
									new Notice(error instanceof Error ? error.message : String(error));
								}).finally(() => setBusy(undefined));
							}}
						>
							{busy === journal.id ? "Retrying..." : "Retry remaining steps"}
						</button>
						<button type="button" onClick={() => void app.workspace.openLinkText(journal.resultPath, documentPath, false)}>
							Open result
						</button>
						<button
							type="button"
							onClick={() => {
								void (async () => {
									const confirmed = await confirmNoteAction(
										app,
										"Discard recovery journal",
										"Keep every note change and discard only this recovery journal?",
										"Discard journal",
									);
									if (confirmed) {
										await writer.discardJournal(journal.id).catch((error: unknown) => {
											new Notice(error instanceof Error ? error.message : String(error));
										});
									}
								})();
							}}
						>
							Discard journal
						</button>
					</div>
				</div>
			))}
		</div>
	);
};

const reportRecoveryResult = (result: DirectedWriteResult): void => {
	new Notice(result.status === "complete"
		? `Recovered ${result.resultPath}.`
		: `Recovery is still incomplete: ${result.error ?? "Unknown error"}.`);
};

const BulkOperationReport = ({ results, onDismiss }: { results: Array<BulkWriteResult>; onDismiss: () => void }) => {
	const complete = results.filter((result) => result.status === "complete").length;
	const partial = results.filter((result) => result.status === "partial").length;
	const failed = results.filter((result) => result.status === "failed").length;
	return (
		<section className="hyperrelate-bulk-report" aria-label="Bulk operation report">
			<div className="hyperrelate-bulk-summary" role="status" aria-live="polite">
				<strong>Write operation report</strong>
				<span>{complete} complete, {partial} partial, {failed} failed.</span>
				<button type="button" onClick={onDismiss}>Dismiss report</button>
			</div>
			<ul>
				{results.map((result, index) => (
					<li key={`${result.key}:${index}`} data-status={result.status}>
						<strong>{result.label}</strong>
						<span>{result.status}</span>
						{result.resultPath && <span>{result.resultPath}</span>}
						{result.error && <span>{result.error}</span>}
					</li>
				))}
			</ul>
		</section>
	);
};

const MIN_COLUMN_WIDTH = 96;
const MAX_COLUMN_WIDTH = 640;

const clampColumnWidth = (width: number): number =>
	Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(width)));

interface ColumnResizerProps {
	label: string;
	width: number;
	onPreview: (width: number | undefined) => void;
	onChange: (width: number) => void;
}

const ColumnResizer = ({ label, width, onPreview, onChange }: ColumnResizerProps) => {
	const drag = useRef<{
		pointerId: number;
		startX: number;
		startWidth: number;
		latestWidth: number;
	} | undefined>(undefined);
	const preview = (next: number): void => {
		if (drag.current) {
			drag.current.latestWidth = next;
		}
		onPreview(next);
	};
	const finish = (event: ReactPointerEvent<HTMLSpanElement>, cancelled: boolean): void => {
		const current = drag.current;
		if (!current || current.pointerId !== event.pointerId) {
			return;
		}
		drag.current = undefined;
		if (event.currentTarget.hasPointerCapture(event.pointerId)) {
			event.currentTarget.releasePointerCapture(event.pointerId);
		}
		if (cancelled) {
			onPreview(undefined);
		} else {
			onChange(current.latestWidth);
		}
	};
	const onKeyDown = (event: ReactKeyboardEvent<HTMLSpanElement>): void => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
			return;
		}
		event.preventDefault();
		const delta = event.key === "ArrowLeft" ? -16 : 16;
		const next = clampColumnWidth(width + delta);
		onPreview(next);
		onChange(next);
	};
	return (
		<span
			className="hyperrelate-column-resizer"
			role="separator"
			tabIndex={0}
			aria-label={`Resize ${label}`}
			aria-orientation="vertical"
			aria-valuemin={MIN_COLUMN_WIDTH}
			aria-valuemax={MAX_COLUMN_WIDTH}
			aria-valuenow={width}
			onKeyDown={onKeyDown}
			onPointerDown={(event) => {
				if (event.button !== 0) {
					return;
				}
				event.preventDefault();
				event.stopPropagation();
				event.currentTarget.setPointerCapture(event.pointerId);
				drag.current = {
					pointerId: event.pointerId,
					startX: event.clientX,
					startWidth: width,
					latestWidth: width,
				};
			}}
			onPointerMove={(event) => {
				const current = drag.current;
				if (current?.pointerId === event.pointerId) {
					preview(clampColumnWidth(current.startWidth + event.clientX - current.startX));
				}
			}}
			onPointerUp={(event) => finish(event, false)}
			onPointerCancel={(event) => finish(event, true)}
			onClick={(event) => event.stopPropagation()}
		/>
	);
};

export interface MatrixViewProps {
	documentControls: ReactNode;
	app: App;
	hoverParent: Component;
	document: MatrixDocument;
	documentPath: string;
	graph: VaultGraphStore;
	writer: NoteWriter;
	settings: HyperRelateSettings;
	expansion: StoredExpansionState;
	onExpansionChange: (state: StoredExpansionState) => void;
	onColumnWidthChange: (key: string, width: number) => void;
	canEditDocument: boolean;
	onDocumentChange: (document: MatrixDocument) => void;
	onRowsChange: (rows: RowSource) => void;
}

export const MatrixView = ({
	documentControls,
	app,
	hoverParent,
	document,
	documentPath,
	graph,
	writer,
	settings,
	expansion,
	onExpansionChange,
	onColumnWidthChange,
	canEditDocument,
	onDocumentChange,
	onRowsChange,
}: MatrixViewProps) => {
	const snapshot = useSyncExternalStore(graph.subscribe, graph.read);
	const [engine] = useState(() => new MatrixEngine());
	const [activeCells, setActiveCells] = useState<ReadonlySet<string>>(() => new Set());
	const [widthOverrides, setWidthOverrides] = useState<ReadonlyMap<string, number>>(() => new Map());
	const [exporting, setExporting] = useState<"markdown" | "html" | undefined>();
	const [dragPreview, setDragPreview] = useState<RowDragPreview | undefined>();
	const [announcement, setAnnouncement] = useState("");
	const [multiSelectEnabled, setMultiSelectEnabled] = useState(false);
	const [selectedCells, setSelectedCells] = useState<ReadonlySet<string>>(() => new Set());
	const [selectedResults, setSelectedResults] = useState<ReadonlySet<string>>(() => new Set());
	const [bulkRunning, setBulkRunning] = useState(false);
	const bulkLock = useRef(false);
	const [bulkReport, setBulkReport] = useState<Array<BulkWriteResult> | undefined>();
	useEffect(() => {
		setActiveCells(new Set());
		setWidthOverrides(new Map());
		setDragPreview(undefined);
		setMultiSelectEnabled(false);
		setSelectedCells(new Set());
		setSelectedResults(new Set());
		setBulkReport(undefined);
	}, [document, documentPath]);
	const previewColumnWidth = useCallback((key: string, width: number | undefined): void => {
		setWidthOverrides((current) => {
			const next = new Map(current);
			if (width === undefined) {
				next.delete(key);
			} else {
				next.set(key, width);
			}
			return next;
		});
	}, []);
	const onActivate = useCallback((key: string) => {
		setActiveCells((current) => {
			if (current.has(key)) {
				return current;
			}
			const next = new Set(current);
			next.add(key);
			return next;
		});
	}, []);
	const expandedRows = useMemo(() => new Set(expansion.rows), [expansion.rows]);
	const expandedColumns = useMemo(() => new Set(expansion.columns), [expansion.columns]);
	const links = useMemo(() => resolveDocumentLinks(document, {
		note: (linkpath) => {
			const destination = app.metadataCache.getFirstLinkpathDest(linkpath, documentPath);
			return destination instanceof TFile && destination.extension === "md" ? destination.path : undefined;
		},
		folder: (folderPath) => {
			const path = normalizePath(folderPath);
			const destination = path === "/"
				? app.vault.getRoot()
				: app.vault.getAbstractFileByPath(path);
			return destination instanceof TFolder ? destination.path : undefined;
		},
	}), [app, document, documentPath, snapshot.revision]);
	const projection = useMemo(() => engine.project({
		document,
		links,
		graph: snapshot,
		settings,
		viewState: {
			expandedRows,
			expandedColumns,
			visibleCells: settings.deferredCellRendering ? activeCells : undefined,
		},
	}), [activeCells, document, engine, expandedColumns, expandedRows, links, settings, snapshot]);
	const columns = useMemo(() => projection.headers.map(columnDefinition), [projection.headers]);
	const dateColumns = useMemo(() => {
		const keys = new Set<string>();
		for (const column of projection.leafColumns) {
			if (column.column.type === "property" && hasConsistentDateValues(
				projection.rows.map((row) => row.cells[column.id]?.value),
			)) {
				keys.add(column.id);
			}
		}
		return keys;
	}, [projection.leafColumns, projection.rows]);
	const table = useTable({
		features,
		columns,
		data: projection.rows,
		getRowId: (row) => row.key,
	});
	const headerNodes = useMemo(() => {
		const nodes = new Map<string, MatrixHeaderNode>();
		collectHeaderNodes(projection.headers, nodes);
		return nodes;
	}, [projection.headers]);
	const leafById = useMemo(
		() => new Map(projection.leafColumns.map((column) => [column.id, column])),
		[projection.leafColumns],
	);
	const rowsByParent = useMemo(() => {
		const groups = new Map<string, Array<MatrixRow>>();
		for (const row of projection.rows) {
			const parentKey = row.parentKey ?? "";
			const siblings = groups.get(parentKey) ?? [];
			siblings.push(row);
			groups.set(parentKey, siblings);
		}
		return groups;
	}, [projection.rows]);
	const validSelectionKeys = useMemo(() => {
		const cells = new Set<string>();
		const results = new Set<string>();
		for (const row of projection.rows) {
			for (const cell of Object.values(row.cells)) {
				if (cell.kind !== "relation" && cell.kind !== "linked-notes") {
					continue;
				}
				cells.add(cell.key);
				for (const result of cell.results) {
					results.add(resultSelectionKey(cell.key, result.path));
				}
			}
		}
		return { cells, results };
	}, [projection.rows]);
	useEffect(() => {
		setSelectedCells((current) => {
			const next = new Set([...current].filter((key) => validSelectionKeys.cells.has(key)));
			return next.size === current.size ? current : next;
		});
		setSelectedResults((current) => {
			const next = new Set([...current].filter((key) => validSelectionKeys.results.has(key)));
			return next.size === current.size ? current : next;
		});
	}, [validSelectionKeys]);
	const freezeFirstColumn = document.settings?.freezeFirstColumn ?? settings.freezeFirstColumn;
	const firstLeaf = projection.leafColumns[0];
	const frozenFirstColumnWidth = freezeFirstColumn && firstLeaf
		? widthOverrides.get(firstLeaf.key) ?? document.settings?.columnWidths?.[firstLeaf.key] ?? 224
		: 0;
	const exportDocument = async (format: "markdown" | "html"): Promise<void> => {
		if (exporting) {
			return;
		}
		setExporting(format);
		try {
			const exportProjection = engine.project({
				document,
				links,
				graph: snapshot,
				settings: { ...settings, deferredCellRendering: false },
				viewState: { expandedRows, expandedColumns },
			});
			const title = document.name ||
				(documentPath.split("/").pop() ?? "Matrix").replace(/\.hr$/, "");
			const content = format === "markdown"
				? matrixToMarkdown(exportProjection, title)
				: matrixToHtml(exportProjection, { title, vaultName: app.vault.getName() });
			const separator = documentPath.lastIndexOf("/");
			const folder = separator < 0 ? "" : documentPath.slice(0, separator);
			const safeTitle = title.replace(/[<>:"/\\|?*]/g, "-").replace(/\s+/g, " ").trim() || "Matrix";
			const base = `${safeTitle} export`;
			const extension = format === "markdown" ? "md" : "html";
			let filename = `${base}.${extension}`;
			let suffix = 2;
			while (app.vault.getAbstractFileByPath(normalizePath(folder ? `${folder}/${filename}` : filename))) {
				filename = `${base} ${suffix}.${extension}`;
				suffix += 1;
			}
			const path = normalizePath(folder ? `${folder}/${filename}` : filename);
			const exported = await app.vault.create(path, content);
			new Notice(`Exported ${exported.path}.`);
		} catch (error) {
			new Notice(`Export failed: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			setExporting(undefined);
		}
	};
	const onToggleRow = (key: string, recursive = false): void => {
		const next = new Set(expandedRows);
		const descendants = recursive
			? collectRowDescendantKeys(snapshot, key, settings)
			: [];
		if (next.has(key)) {
			next.delete(key);
			for (const descendant of descendants) {
				next.delete(descendant);
			}
		} else {
			next.add(key);
			for (const descendant of descendants) {
				next.add(descendant);
			}
		}
		onExpansionChange({ rows: [...next], columns: [...expandedColumns] });
	};
	const onToggleColumn = (key: string): void => {
		const next = new Set(expandedColumns);
		if (next.has(key)) {
			next.delete(key);
		} else {
			next.add(key);
		}
		onExpansionChange({ rows: [...expandedRows], columns: [...next] });
	};
	const addNoteColumn = (path: string, name: string): void => {
		if (!canEditDocument) {
			return;
		}
		const file = app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			new Notice(`The note does not exist: ${path}.`);
			return;
		}
		const targetLink = `[[${app.metadataCache.fileToLinktext(file, documentPath)}]]`;
		onDocumentChange(addMatrixNoteColumn(document, name, targetLink));
		setAnnouncement(`Added ${name} as a column.`);
	};
	const customOrderEnabled = document.rows.orderMode === "custom";
	const changeOrderMode = async (): Promise<void> => {
		if (!canEditDocument) {
			return;
		}
		if (!customOrderEnabled) {
			onRowsChange({
				...document.rows,
				orderMode: "custom",
				customOrder: document.rows.customOrder ?? projection.rows.map((row) => row.key),
			});
			setAnnouncement(document.rows.customOrder
				? "Retained custom row order resumed."
				: "Custom row order enabled from the current visible source order.");
			return;
		}
		const choice = await chooseNativeOrder(app);
		if (choice === "cancel") {
			return;
		}
		const rows: RowSource = { ...document.rows, orderMode: "native" };
		if (choice === "discard") {
			delete rows.customOrder;
		}
		onRowsChange(rows);
		setAnnouncement(choice === "discard"
			? "Native row order enabled. Custom order discarded."
			: "Native row order enabled. Custom order retained as inactive data.");
	};
	const reorderRow = (sourceKey: string, targetKey: string, position: RowDropPosition): void => {
		const source = projection.rows.find((row) => row.key === sourceKey);
		const target = projection.rows.find((row) => row.key === targetKey);
		if (!customOrderEnabled || !canEditDocument || !source || !target || source.parentKey !== target.parentKey) {
			setAnnouncement("Rows can only be reordered within one sibling group in editable custom order mode.");
			return;
		}
		onRowsChange({
			...document.rows,
			orderMode: "custom",
			customOrder: reorderCustomOrder(
				document.rows.customOrder ?? [],
				projection.rows.map((row) => row.key),
				sourceKey,
				targetKey,
				position,
			),
		});
		setAnnouncement(`Moved ${source.label} ${position} ${target.label}.`);
	};

	const toggleMultiSelect = (): void => {
		if (multiSelectEnabled) {
			setSelectedCells(new Set());
			setSelectedResults(new Set());
		}
		setMultiSelectEnabled(!multiSelectEnabled);
		setAnnouncement(multiSelectEnabled
			? "Multi-select disabled. Selection cleared."
			: "Multi-select enabled. Selection checkboxes are visible.");
	};
	const selection: MatrixSelection = {
		enabled: multiSelectEnabled,
		selectedCells,
		selectedResults,
		onToggleCell: (cellKey) => setSelectedCells((current) => {
			const next = new Set(current);
			if (next.has(cellKey)) {
				next.delete(cellKey);
			} else {
				next.add(cellKey);
			}
			return next;
		}),
		onToggleResult: (cellKey, resultPath) => setSelectedResults((current) => {
			const next = new Set(current);
			const key = resultSelectionKey(cellKey, resultPath);
			if (next.has(key)) {
				next.delete(key);
			} else {
				next.add(key);
			}
			return next;
		}),
	};
	const runBulk = async (operations: Array<BulkWriteOperation>, initial: Array<BulkWriteResult> = []): Promise<void> => {
		if (bulkLock.current || (!operations.length && !initial.length)) {
			return;
		}
		bulkLock.current = true;
		setBulkRunning(true);
		try {
			const results = [...initial, ...await writer.writeBatch(operations)];
			setBulkReport(results);
			const complete = results.filter((result) => result.status === "complete").length;
			const partial = results.length - complete - results.filter((result) => result.status === "failed").length;
			const failed = results.filter((result) => result.status === "failed").length;
			new Notice(`Bulk operation finished: ${complete} complete, ${partial} partial, ${failed} failed.`);
		} catch (error) {
			new Notice(`Bulk operation failed: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			bulkLock.current = false;
			setBulkRunning(false);
		}
	};
	const createInSelectedCells = (title: string): void => {
		const operations: Array<BulkWriteOperation> = [];
		const skipped: Array<BulkWriteResult> = [];
		for (const row of projection.rows) {
			for (const column of projection.leafColumns) {
				const cell = row.cells[column.id];
				if (!cell || !selectedCells.has(cell.key)) {
					continue;
				}
				const label = `${row.label} / ${column.label}`;
				const columnLinks = column.column.type === "relation" ? links.columns[column.key] : undefined;
				const directContext = column.column.type === "relation" &&
					!column.folderPath && (column.contextPath !== undefined || column.column.root === undefined);
				if (cell.kind !== "relation" || !row.notePath || !directContext || !columnLinks) {
					skipped.push({
						key: cell.key,
						label,
						status: "failed",
						error: "Bulk creation requires a relation cell with one direct row and column context.",
					});
					continue;
				}
				operations.push({
					key: cell.key,
					label,
					type: "create-relation",
					input: makeRelationWriteInput({
						documentPath,
						rowPath: row.notePath,
						columnPath: column.contextPath,
						column,
						links: columnLinks,
						settings,
						title,
					}),
				});
			}
		}
		void runBulk(operations, skipped).then(() => setSelectedCells(new Set()));
	};
	const promptBulkCreate = (): void => {
		if (!selectedCells.size || bulkRunning) {
			return;
		}
		promptForName(app, {
			title: `Create results in ${selectedCells.size} selected ${selectedCells.size === 1 ? "cell" : "cells"}`,
			confirmLabel: "Create all",
			onSubmit: createInSelectedCells,
		});
	};
	const trashSelected = async (): Promise<void> => {
		if (!selectedResults.size || bulkRunning) {
			return;
		}
		const paths = new Set<string>();
		for (const row of projection.rows) {
			for (const cell of Object.values(row.cells)) {
				for (const result of cell.results) {
					if (selectedResults.has(resultSelectionKey(cell.key, result.path))) {
						paths.add(result.path);
					}
				}
			}
		}
		if (!paths.size) {
			return;
		}
		const confirmed = await confirmNoteAction(
			app,
			"Move selected results to trash",
			`Move ${paths.size} selected ${paths.size === 1 ? "note" : "notes"} to Obsidian trash? Linked notes will not be deleted. This affects every matrix.`,
			"Move all to trash",
		);
		if (!confirmed) {
			return;
		}
		const operations: Array<BulkWriteOperation> = [...paths].map((path) => ({
			key: `trash:${path}`,
			label: path,
			type: "trash-note",
			path,
		}));
		await runBulk(operations);
		setSelectedResults(new Set());
	};
	const unlinkSelected = async (): Promise<void> => {
		if (!selectedResults.size || bulkRunning) {
			return;
		}
		const confirmed = !settings.confirmBeforeUnlink || await confirmNoteAction(
			app,
			"Unlink selected results",
			`Remove native links for ${selectedResults.size} selected ${selectedResults.size === 1 ? "result" : "results"}? Propagated results unlink every listed provenance context. Notes will not be deleted.`,
			"Unlink all",
		);
		if (!confirmed) {
			return;
		}
		const operations: Array<BulkWriteOperation> = [];
		const skipped: Array<BulkWriteResult> = [];
		for (const row of projection.rows) {
			for (const column of projection.leafColumns) {
				const cell = row.cells[column.id];
				if (!cell) {
					continue;
				}
				for (const result of cell.results) {
					const selectionKey = resultSelectionKey(cell.key, result.path);
					if (!selectedResults.has(selectionKey)) {
						continue;
					}
					const label = `${row.label} / ${column.label}: ${result.path}`;
					if (cell.kind === "linked-notes" && row.notePath) {
						const outgoing = column.column.type === "linked-notes" && column.column.direction === "outgoing";
						operations.push({
							key: selectionKey,
							label,
							type: "unlink-direct",
							sourcePath: outgoing ? row.notePath : result.path,
							targetPath: outgoing ? result.path : row.notePath,
						});
						continue;
					}
					const columnLinks = cell.kind === "relation" && column.column.type === "relation"
						? links.columns[column.key]
						: undefined;
					if (cell.kind !== "relation" || column.column.type !== "relation" || !columnLinks) {
						skipped.push({ key: selectionKey, label, status: "failed", error: "The selected result no longer has a writable cell context." });
						continue;
					}
					const provenance = result.provenance?.length
						? result.provenance
						: [{ rowPath: row.notePath ?? "", columnPath: column.contextPath, rowDepth: 0, columnDepth: 0 }];
					let added = false;
					provenance.forEach((item, index) => {
						if (!item.rowPath) {
							return;
						}
						added = true;
						operations.push({
							key: `${selectionKey}:${index}`,
							label: provenance.length > 1 ? `${label}, context ${index + 1}` : label,
							type: "unlink-relation",
							input: makeRelationWriteInput({
								documentPath,
								rowPath: item.rowPath,
								columnPath: item.columnPath,
								column,
								links: columnLinks,
								settings,
								resultPath: result.path,
							}),
						});
					});
					if (!added) {
						skipped.push({ key: selectionKey, label, status: "failed", error: "The selected result has no resolved row provenance." });
					}
				}
			}
		}
		await runBulk(operations, skipped);
		setSelectedResults(new Set());
	};

	if (snapshot.error || !snapshot.ready) {
		return (
			<div className="hyperrelate-matrix">
				<div className="hyperrelate-matrix-toolbar">{documentControls}</div>
				{snapshot.error
					? <div className="hyperrelate-diagnostics" role="alert">Vault indexing failed: {snapshot.error}</div>
					: <div className="hyperrelate-indexing" role="status">Indexing vault notes...</div>}
			</div>
		);
	}
	return (
		<div className="hyperrelate-matrix" aria-busy={bulkRunning}>
			<span className="hyperrelate-sr-only" role="status" aria-live="polite">{announcement}</span>
			<WriteRecovery app={app} writer={writer} documentPath={documentPath} />
			{bulkReport && <BulkOperationReport results={bulkReport} onDismiss={() => setBulkReport(undefined)} />}
			<div className="hyperrelate-matrix-toolbar">
				{documentControls}
				{projection.query && (
					<span className="hyperrelate-query-summary" role="status">
						{projection.query.matches} query {projection.query.matches === 1 ? "match" : "matches"}, {projection.query.placed} placed, {projection.query.rows} {projection.query.rows === 1 ? "row" : "rows"} after top-level filters
					</span>
				)}
				<button
					type="button"
					className={`hyperrelate-multi-select-toggle${multiSelectEnabled ? " is-active" : ""}`}
					aria-pressed={multiSelectEnabled}
					disabled={bulkRunning}
					title={multiSelectEnabled
						? "Hide selection checkboxes and clear the current selection."
						: "Show selection checkboxes."}
					onClick={toggleMultiSelect}
				>
					Multi-select
				</button>
				<div className="hyperrelate-order-actions" role="group" aria-label="Row order">
					<button
						type="button"
						disabled={!canEditDocument}
						title={!canEditDocument ? "Resolve the external-change conflict before changing row order." : undefined}
						onClick={() => void changeOrderMode()}
					>
						{customOrderEnabled
							? "Use native order"
							: document.rows.customOrder
								? "Resume custom order"
								: "Use custom order"}
					</button>
				</div>
				<div className="hyperrelate-export-actions" role="group" aria-label="Export matrix">
					<button type="button" disabled={exporting !== undefined} onClick={() => void exportDocument("markdown")}>
						{exporting === "markdown" ? "Exporting..." : "Export Markdown"}
					</button>
					<button type="button" disabled={exporting !== undefined} onClick={() => void exportDocument("html")}>
						{exporting === "html" ? "Exporting..." : "Export HTML"}
					</button>
				</div>
				{(selectedCells.size > 0 || selectedResults.size > 0) && (
					<div className="hyperrelate-bulk-actions" role="group" aria-label="Selected matrix operations">
						<span role="status">
							{selectedCells.size} {selectedCells.size === 1 ? "cell" : "cells"}, {selectedResults.size} {selectedResults.size === 1 ? "result" : "results"} selected
						</span>
						<button type="button" disabled={!selectedCells.size || bulkRunning} onClick={promptBulkCreate}>
							Create in selected cells
						</button>
						<button type="button" disabled={!selectedResults.size || bulkRunning} onClick={() => void unlinkSelected()}>
							Unlink selected results
						</button>
						<button type="button" disabled={!selectedResults.size || bulkRunning} onClick={() => void trashSelected()}>
							Move selected results to trash
						</button>
						<button
							type="button"
							disabled={bulkRunning}
							onClick={() => {
								setSelectedCells(new Set());
								setSelectedResults(new Set());
							}}
						>
							Clear selection
						</button>
					</div>
				)}
			</div>
			{projection.diagnostics.length > 0 && (
				<div className="hyperrelate-diagnostics" role="alert">
					{projection.diagnostics.map((diagnostic) => <div key={diagnostic}>{diagnostic}</div>)}
				</div>
			)}
			{projection.rows.length === 0 && projection.diagnostics.length === 0 && (
				<div className="hyperrelate-empty">{projection.query ? "The query returned no rows." : "The row hierarchy is empty."}</div>
			)}
			{projection.leafColumns.length > 0 && projection.rows.length > 0 && (
				<div className="hyperrelate-table-scroll">
					<table className={`hyperrelate-table${freezeFirstColumn ? " hyperrelate-freeze-first" : ""}`}>
						<caption className="hyperrelate-sr-only">{document.name || documentPath} matrix</caption>
						<colgroup>
							{projection.leafColumns.map((column) => {
								const width = widthOverrides.get(column.key) ?? document.settings?.columnWidths?.[column.key] ?? 224;
								return <col key={column.id} style={width ? { width: `${width}px` } : undefined} />;
							})}
						</colgroup>
						<thead>
							{table.getHeaderGroups().map((headerGroup) => (
								<tr key={headerGroup.id}>
									{headerGroup.headers.map((header) => {
										if (header.rowSpan === 0) {
											return null;
										}
										const node = headerNodes.get(header.column.id);
										const leaf = node?.leaf;
										const width = leaf
											? widthOverrides.get(leaf.key) ?? document.settings?.columnWidths?.[leaf.key] ?? 224
											: 224;
										const isNameColumn = leaf?.column.type === "file" && leaf.column.property === "name";
										const isFirstColumn = header.column.id === projection.leafColumns[0]?.id;
										const isStickyHeader = Boolean(node?.expansionKey || (node && node.children.length > 0));
										return (
											<th
												key={header.id}
												className={[
													isNameColumn ? "hyperrelate-name-column" : "",
													isFirstColumn ? "hyperrelate-frozen-column" : "",
												].filter(Boolean).join(" ") || undefined}
												colSpan={header.colSpan}
												rowSpan={header.rowSpan}
												style={{ top: `${headerGroup.depth * 2.25}rem` }}
												scope={header.colSpan > 1 ? "colgroup" : "col"}
											>
												<div
													className={`hyperrelate-column-header${isStickyHeader ? " hyperrelate-column-header--sticky" : ""}`}
													style={isStickyHeader
														? { insetInlineStart: `calc(${frozenFirstColumnWidth}px + var(--size-4-2))` }
														: undefined}
												>
													<span title={node?.diagnostics.join("\n")}>
														{flexRender(header.column.columnDef.header, header.getContext())}
													</span>
													{node?.expansionKey && (
														<button
															type="button"
															className="hyperrelate-expansion"
															aria-label={node.expanded ? `Collapse ${node.label}` : `Expand ${node.label}`}
															aria-expanded={node.expanded}
															onClick={() => onToggleColumn(node.expansionKey ?? "")}
														>
															{node.expanded ? "-" : "+"}
														</button>
													)}
												</div>
												{leaf && (
													<ColumnResizer
														label={leaf.label}
														width={width}
														onPreview={(next) => previewColumnWidth(leaf.key, next)}
														onChange={(next) => onColumnWidthChange(leaf.key, next)}
													/>
												)}
											</th>
										);
									})}
								</tr>
							))}
						</thead>
						<tbody>
							{table.getRowModel().rows.map((tableRow) => (
								<tr
									key={tableRow.id}
									data-hyperrelate-row={tableRow.original.key}
									className={[
										dragPreview?.sourceKey === tableRow.original.key ? "hyperrelate-order-dragging" : "",
										dragPreview?.targetKey === tableRow.original.key && dragPreview.position
											? `hyperrelate-drop-${dragPreview.position}`
											: "",
									].filter(Boolean).join(" ") || undefined}
								>
									{tableRow.getAllCells().map((tableCell) => {
										const cell = tableRow.original.cells[tableCell.column.id];
										const column = leafById.get(tableCell.column.id);
										if (!cell || !column) {
											return <td key={tableCell.id} />;
										}
										return (
											<td
											key={tableCell.id}
											data-cell-key={cell.key}
											className={selectedCells.has(cell.key) ? "hyperrelate-selected-cell" : undefined}
										>
												<CellContent
													cell={cell}
													row={tableRow.original}
													column={column}
													property={column.column.type === "file" || column.column.type === "property" ? column.column.property : undefined}
													dateProperty={dateColumns.has(column.id)}
													links={column.column.type === "relation" ? links.columns[column.key] : undefined}
													app={app}
													hoverParent={hoverParent}
													sourcePath={documentPath}
													graph={graph}
													writer={writer}
													settings={settings}
													documentSettings={document.settings}
												selection={selection}
												onWriteReport={setBulkReport}
												onAddColumn={canEditDocument ? addNoteColumn : undefined}
													activated={activeCells.has(cell.key)}
													onActivate={onActivate}
													onToggleRow={onToggleRow}
												orderControls={column.column.type === "file" && column.column.property === "name"
													? {
														enabled: customOrderEnabled,
														canEdit: canEditDocument,
														siblings: rowsByParent.get(tableRow.original.parentKey ?? "") ?? [],
														onReorder: reorderRow,
														onPreview: setDragPreview,
														onAnnounce: setAnnouncement,
													}
													: undefined}
												/>
											</td>
										);
									})}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			{settings.showPerformanceDiagnostics && (
				<div className="hyperrelate-performance">
					{snapshot.noteCount} notes, {snapshot.linkCount} links, {projection.rows.length} visible rows, {projection.leafColumns.length} leaf columns, {projection.resultCount} loaded results, projection {projection.duration.toFixed(1)} ms
				</div>
			)}
		</div>
	);
};
