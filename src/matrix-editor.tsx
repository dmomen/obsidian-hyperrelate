import { useId, useMemo, useState, useSyncExternalStore } from "react";
import {
	addMatrixColumn,
	changeMatrixColumnType,
	getColumnLabel,
	getColumnLabelWithoutName,
	moveMatrixColumn,
	removeMatrixColumn,
	renameMatrixColumn,
} from "./document";
import { DraftTextControl, EditorField, EditorIcon, EditorIconButton, EditorLabel, EditorSelect, focusMovedControl, NumberField, StringListEditor, useEditorItemIds } from "./editor-controls";
import { FilterEditor } from "./filter-editor";
import type { FilterEditorLists } from "./filter-editor";
import type { VaultGraphStore } from "./graph";
import { createNullRecord, FILE_PROPERTIES } from "./model";
import type {
	FileColumn,
	HyperRelateSettings,
	MatrixColumn,
	MatrixDocument,
	RelationColumn,
	RelationPropagation,
	ResultDisplay,
	RowSort,
	RowSource,
} from "./model";

interface EditorLists extends FilterEditorLists {
	noteListId: string;
}

type RowMode = "folder" | "query" | "placed-query";

const rowMode = (rows: RowSource): RowMode => {
	if (rows.query === undefined) {
		return "folder";
	}
	return rows.root === undefined ? "query" : "placed-query";
};

interface RowsEditorProps {
	rows: RowSource;
	onChange: (rows: RowSource) => void;
	disabled: boolean;
	lists: EditorLists;
}

const RowsEditor = ({ rows, onChange, disabled, lists }: RowsEditorProps) => {
	const sortIdentity = useEditorItemIds(rows.sort?.length ?? 0);
	const changeMode = (mode: RowMode): void => {
		const next = { ...rows };
		if (mode === "folder") {
			delete next.query;
			next.root = rows.root ?? "/";
		} else {
			next.query = rows.query ?? {};
			if (mode === "query") {
				delete next.root;
			} else {
				next.root = rows.root ?? "/";
			}
		}
		onChange(next);
	};
	const updateSort = (index: number, sort: RowSort): void => {
		onChange({
			...rows,
			sort: (rows.sort ?? []).map((value, valueIndex) => valueIndex === index ? sort : value),
		});
	};
	const moveSort = (index: number, offset: number, container: HTMLElement | null): void => {
		const sort = [...(rows.sort ?? [])];
		const target = index + offset;
		if (!sort[target]) {
			return;
		}
		const [value] = sort.splice(index, 1);
		if (value) {
			sortIdentity.move(index, offset);
			sort.splice(target, 0, value);
			onChange({ ...rows, sort });
			const direction = offset < 0 ? "up" : "down";
			const reverse = offset < 0 ? "down" : "up";
			focusMovedControl(container, [
				`Move sort ${target + 1} ${direction}`,
				`Move sort ${target + 1} ${reverse}`,
			]);
		}
	};
	return (
		<>
			<div className="hyperrelate-editor-grid hyperrelate-editor-grid-two">
				<EditorField label="Row selection" description="Use a folder, a flat query, or a query placed in a folder hierarchy.">
					<EditorSelect label="Row selection" disabled={disabled} value={rowMode(rows)} onChange={(event) => changeMode(event.currentTarget.value as RowMode)}>
						<option value="folder">Folder hierarchy</option>
						<option value="query">Flat query</option>
						<option value="placed-query">Query placed in hierarchy</option>
					</EditorSelect>
				</EditorField>
				{rowMode(rows) !== "query" && (
					<EditorField label="Root folder" description="Use / for the vault root.">
						<DraftTextControl
							text={rows.root ?? "/"}
							ariaLabel="Row root folder"
							disabled={disabled}
							list={lists.folderListId}
							validate={(text) => text.trim().length > 0}
							errorMessage="Choose a root folder or switch to a flat query."
							onCommit={(root) => onChange({ ...rows, root })}
						/>
					</EditorField>
				)}
			</div>
			{rows.query !== undefined && (
				<FilterEditor
					label="Row query"
					value={rows.query}
					disabled={disabled}
					lists={lists}
					onChange={(query) => onChange({ ...rows, query })}
				/>
			)}
			{rows.filters === undefined ? (
				<button type="button" className="mod-cta hyperrelate-editor-add-button" disabled={disabled} onClick={() => onChange({ ...rows, filters: {} })}>
					Add top-level row filter
				</button>
			) : (
				<FilterEditor
					label="Top-level row filter"
					value={rows.filters}
					disabled={disabled}
					lists={lists}
					onChange={(filters) => onChange({ ...rows, filters })}
					onRemove={() => {
						const next = { ...rows };
						delete next.filters;
						onChange(next);
					}}
				/>
			)}
			<div className="hyperrelate-editor-sort">
				<div className="hyperrelate-editor-list-header">
					<h3><EditorLabel label="Sort rows" description="Sort definitions apply per sibling group in order." /></h3>
					<button type="button" className="mod-cta hyperrelate-editor-add-button" disabled={disabled} onClick={() => onChange({ ...rows, sort: [...(rows.sort ?? []), { property: "name" }] })}>
						Add sort
					</button>
				</div>
				{(rows.sort ?? []).map((sort, index) => {
					const fileProperty = sort.type === "file";
					return (
						<div className="hyperrelate-editor-sort-row" key={sortIdentity.ids[index]}>
							{fileProperty ? (
								<EditorField label={`Sort property ${index + 1}`}>
									<EditorSelect label={`Sort property ${index + 1}`} disabled={disabled} value={sort.property} onChange={(event) => updateSort(index, { ...sort, property: event.currentTarget.value })}>
										{FILE_PROPERTIES.map((property) => <option key={property} value={property}>{property}</option>)}
									</EditorSelect>
								</EditorField>
							) : (
								<EditorField label={`Sort property ${index + 1}`}>
									<DraftTextControl
										text={sort.property}
										ariaLabel={`Sort property ${index + 1}`}
										disabled={disabled}
										list={lists.propertyListId}
										validate={(text) => text.trim().length > 0}
										errorMessage="Sort property is required."
										onCommit={(property) => updateSort(index, { ...sort, property })}
									/>
								</EditorField>
							)}
							<EditorField label="Property type">
								<EditorSelect
									label={`Sort property type ${index + 1}`}
									disabled={disabled}
									value={sort.type ?? ""}
									onChange={(event) => {
										const type = event.currentTarget.value;
										const next = { ...sort };
										if (type) {
											next.type = type as RowSort["type"];
											if (type === "file" && !FILE_PROPERTIES.some((property) => property === sort.property)) {
												next.property = "name";
											}
										} else {
											delete next.type;
										}
										updateSort(index, next);
									}}
								>
									<option value="">Automatic</option>
									<option value="file">File attribute</option>
									<option value="property">Frontmatter property</option>
								</EditorSelect>
							</EditorField>
							<EditorField label="Direction">
								<EditorSelect label={`Sort direction ${index + 1}`} disabled={disabled} value={sort.direction ?? ""} onChange={(event) => {
									const next = { ...sort };
									if (event.currentTarget.value) {
										next.direction = event.currentTarget.value as RowSort["direction"];
									} else {
										delete next.direction;
									}
									updateSort(index, next);
								}}>
									<option value="">Ascending (default)</option>
									<option value="asc">Ascending</option>
									<option value="desc">Descending</option>
								</EditorSelect>
							</EditorField>
							<EditorField label="Missing values">
								<EditorSelect label={`Sort missing values ${index + 1}`} disabled={disabled} value={sort.missing ?? ""} onChange={(event) => {
									const next = { ...sort };
									if (event.currentTarget.value) {
										next.missing = event.currentTarget.value as RowSort["missing"];
									} else {
										delete next.missing;
									}
									updateSort(index, next);
								}}>
									<option value="">Last (default)</option>
									<option value="first">First</option>
									<option value="last">Last</option>
								</EditorSelect>
							</EditorField>
							<div className="hyperrelate-editor-item-actions">
								<EditorIconButton icon="arrow-up" label={`Move sort ${index + 1} up`} disabled={disabled || index === 0} onClick={(event) => moveSort(index, -1, event.currentTarget.closest(".hyperrelate-editor-sort-row"))} />
								<EditorIconButton icon="arrow-down" label={`Move sort ${index + 1} down`} disabled={disabled || index === (rows.sort?.length ?? 0) - 1} onClick={(event) => moveSort(index, 1, event.currentTarget.closest(".hyperrelate-editor-sort-row"))} />
								<EditorIconButton icon="trash-2" label={`Remove sort ${index + 1}`} disabled={disabled} onClick={() => {
									sortIdentity.remove(index);
									onChange({ ...rows, sort: (rows.sort ?? []).filter((_, valueIndex) => valueIndex !== index) });
								}} />
							</div>
						</div>
					);
				})}
			</div>
			{rows.orderMode === "custom" && <p className="hyperrelate-editor-note">Custom row order is active. Reorder row siblings in Matrix mode.</p>}
		</>
	);
};

interface RelationEditorProps {
	column: RelationColumn;
	onChange: (column: RelationColumn) => void;
	disabled: boolean;
	lists: EditorLists;
}

const RelationEditor = ({ column, onChange, disabled, lists }: RelationEditorProps) => {
	const removeField = (field: "root" | "direction" | "match" | "filters" | "presentation"): void => {
		const next = { ...column };
		delete next[field];
		onChange(next);
	};
	const setPropagation = (propagation: RelationPropagation): void => onChange({ ...column, propagation });
	const propagation = column.propagation ?? {};
	const presentation = column.presentation;
	return (
		<>
			<div className="hyperrelate-editor-grid hyperrelate-editor-grid-two">
				<EditorField label="Context root folder" description="Optional. Without a root, only explicit context notes are used.">
					<DraftTextControl
						text={column.root ?? ""}
						ariaLabel={`${getColumnLabelWithoutName(column)} context root folder`}
						disabled={disabled}
						list={lists.folderListId}
						placeholder="/ or a folder path"
						onCommit={(root) => {
							if (root.trim()) {
								onChange({ ...column, root });
							} else {
								removeField("root");
							}
						}}
					/>
				</EditorField>
				<EditorField label="Relation direction">
					<EditorSelect label={`${getColumnLabelWithoutName(column)} direction`} disabled={disabled} value={column.direction ?? ""} onChange={(event) => {
						if (event.currentTarget.value) {
							onChange({ ...column, direction: event.currentTarget.value as RelationColumn["direction"] });
						} else {
							removeField("direction");
						}
					}}>
						<option value="">Use global default</option>
						<option value="directed">Directed</option>
						<option value="undirected">Undirected</option>
					</EditorSelect>
				</EditorField>
				<EditorField label="Match mode">
					<EditorSelect label={`${getColumnLabelWithoutName(column)} match mode`} disabled={disabled} value={column.match ?? ""} onChange={(event) => {
						if (event.currentTarget.value) {
							onChange({ ...column, match: event.currentTarget.value as RelationColumn["match"] });
						} else {
							removeField("match");
						}
					}}>
						<option value="">Use global default</option>
						<option value="contains">Containment</option>
						<option value="exact">Exact</option>
					</EditorSelect>
				</EditorField>
			</div>
			<StringListEditor label="Required undirected context" values={column.required ?? []} onChange={(required) => onChange({ ...column, required })} itemLabel={`${getColumnLabelWithoutName(column)} required context`} addLabel="Add context note" disabled={disabled} list={lists.noteListId} placeholder="[[Note]]" />
			<StringListEditor label="Required sources" values={column.requiredSources ?? []} onChange={(requiredSources) => onChange({ ...column, requiredSources })} itemLabel={`${getColumnLabelWithoutName(column)} required source`} addLabel="Add source note" disabled={disabled} list={lists.noteListId} placeholder="[[Source note]]" />
			<StringListEditor label="Required targets" values={column.requiredTargets ?? []} onChange={(requiredTargets) => onChange({ ...column, requiredTargets })} itemLabel={`${getColumnLabelWithoutName(column)} required target`} addLabel="Add target note" disabled={disabled} list={lists.noteListId} placeholder="[[Target note]]" />
			{column.filters === undefined ? (
				<button type="button" className="mod-cta hyperrelate-editor-add-button" disabled={disabled} onClick={() => onChange({ ...column, filters: {} })}>Add candidate filter</button>
			) : (
				<FilterEditor label={`${getColumnLabelWithoutName(column)} candidate filter`} value={column.filters} disabled={disabled} lists={lists} onChange={(filters) => onChange({ ...column, filters })} onRemove={() => removeField("filters")} />
			)}
			<StringListEditor label="Result card properties" values={column.displayProperties ?? []} onChange={(displayProperties) => onChange({ ...column, displayProperties })} itemLabel={`${getColumnLabelWithoutName(column)} display property`} addLabel="Add display property" dragToReorder disabled={disabled} list={lists.propertyListId} />
			<details className="hyperrelate-editor-advanced">
				<summary>Propagation and presentation</summary>
				<div className="hyperrelate-editor-advanced-content">
					<div className="hyperrelate-editor-grid hyperrelate-editor-grid-two">
						{(["rows", "columns"] as const).map((axis) => (
							<div className="hyperrelate-editor-axis" key={axis}>
								<label className="hyperrelate-editor-checkbox">
									<input
										type="checkbox"
										checked={propagation[axis] !== undefined}
										disabled={disabled}
										onChange={(event) => {
											const next = { ...propagation };
											if (event.currentTarget.checked) {
												next[axis] = { ...propagation[axis] };
											} else {
												delete next[axis];
											}
											setPropagation(next);
										}}
									/>
									<span>Propagate through {axis}</span>
								</label>
								{propagation[axis] !== undefined && (
									<NumberField
										label={`${axis === "rows" ? "Row" : "Column"} propagation depth`}
										value={propagation[axis]?.depth}
										min={1}
										max={64}
										description="Default: 1"
										disabled={disabled}
										onChange={(depth) => {
											const settings = { ...propagation[axis] };
											if (depth === undefined) {
												delete settings.depth;
											} else {
												settings.depth = depth;
											}
											setPropagation({ ...propagation, [axis]: settings });
										}}
									/>
								)}
							</div>
						))}
					</div>
					<NumberField
						label="Maximum propagation evaluations"
						value={propagation.maxEvaluations}
						min={1}
						max={1000}
						description="Default: 100"
						disabled={disabled}
						onChange={(maxEvaluations) => {
							const next = { ...propagation };
							if (maxEvaluations === undefined) {
								delete next.maxEvaluations;
							} else {
								next.maxEvaluations = maxEvaluations;
							}
							setPropagation(next);
						}}
					/>
					<EditorField label="Result display">
						<EditorSelect label={`${getColumnLabelWithoutName(column)} result display`} disabled={disabled} value={presentation?.display ?? ""} onChange={(event) => {
							const next = { ...presentation };
							if (event.currentTarget.value) {
								next.display = event.currentTarget.value as ResultDisplay;
							} else {
								delete next.display;
							}
							onChange({ ...column, presentation: next });
						}}>
							<option value="">Use global default</option>
							<option value="full">Full Markdown</option>
							<option value="compact">Compact preview</option>
							<option value="property-only">Properties only</option>
						</EditorSelect>
					</EditorField>
					{presentation?.query === undefined ? (
						<button type="button" className="mod-cta hyperrelate-editor-add-button" disabled={disabled} onClick={() => onChange({ ...column, presentation: { ...presentation, query: {} } })}>
							Add presentation query
						</button>
					) : (
						<FilterEditor
							label={`${getColumnLabelWithoutName(column)} presentation query`}
							value={presentation.query}
							disabled={disabled}
							lists={lists}
							onChange={(query) => onChange({ ...column, presentation: { ...presentation, query } })}
							onRemove={() => {
								const next = { ...presentation };
								delete next.query;
								onChange({ ...column, presentation: next });
							}}
						/>
					)}
				</div>
			</details>
		</>
	);
};

interface ColumnEditorProps {
	document: MatrixDocument;
	index: number;
	onDocumentChange: (document: MatrixDocument) => void;
	onMove: (index: number, offset: number) => void;
	onRemove: (index: number) => void;
	disabled: boolean;
	lists: EditorLists;
}

const ColumnEditor = ({ document, index, onDocumentChange, onMove, onRemove, disabled, lists }: ColumnEditorProps) => {
	const [expanded, setExpanded] = useState(true);
	const column = document.columns[index];
	if (!column) {
		return null;
	}
	const update = (next: MatrixColumn): void => {
		onDocumentChange({
			...document,
			columns: document.columns.map((value, valueIndex) => valueIndex === index ? next : value),
		});
	};
	const label = getColumnLabelWithoutName(column);
	const headerLabel = getColumnLabel(column);
	const move = (offset: number, container: HTMLElement | null): void => {
		onMove(index, offset);
		const direction = offset < 0 ? "up" : "down";
		const reverse = offset < 0 ? "down" : "up";
		focusMovedControl(container, [
			`Move ${label} column ${direction}`,
			`Move ${label} column ${reverse}`,
		]);
	};
	const keyError = "Use a non-empty key that is unique in this document.";
	return (
		<article className="hyperrelate-editor-column">
			<div className="hyperrelate-editor-column-header">
				<button type="button" className="hyperrelate-editor-column-disclosure" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
					<EditorIcon icon={expanded ? "chevron-down" : "chevron-right"} />
					<span className="hyperrelate-editor-column-label">{headerLabel}</span>
					<span className="hyperrelate-editor-column-type">{column.type}</span>
				</button>
				<div className="hyperrelate-editor-item-actions">
					<EditorIconButton icon="arrow-up" label={`Move ${label} column up`} disabled={disabled || index === 0} onClick={(event) => move(-1, event.currentTarget.closest(".hyperrelate-editor-column"))} />
					<EditorIconButton icon="arrow-down" label={`Move ${label} column down`} disabled={disabled || index === document.columns.length - 1} onClick={(event) => move(1, event.currentTarget.closest(".hyperrelate-editor-column"))} />
					<EditorIconButton icon="trash-2" label={`Remove ${label} column`} disabled={disabled} onClick={() => onRemove(index)} />
				</div>
			</div>
			{expanded && (
				<div className="hyperrelate-editor-column-body">
					<div className="hyperrelate-editor-grid hyperrelate-editor-grid-three">
						<EditorField label="Display name">
							<DraftTextControl text={column.name ?? ""} ariaLabel={`${label} display name`} disabled={disabled} onCommit={(name) => {
								const next = { ...column };
								if (name) {
									next.name = name;
								} else {
									delete next.name;
								}
								update(next);
							}} />
						</EditorField>
						<EditorField label="Column key" description="Stable identifier used by saved widths and expansion.">
							<DraftTextControl
								text={column.key}
								ariaLabel={`${label} column key`}
								disabled={disabled}
								validate={(text) => text.trim().length > 0 && !document.columns.some((candidate, candidateIndex) => candidateIndex !== index && candidate.key === text.trim())}
								errorMessage={keyError}
								onCommit={(key) => onDocumentChange(renameMatrixColumn(document, index, key))}
							/>
						</EditorField>
						<EditorField label="Column type">
							<EditorSelect label={`${label} column type`} disabled={disabled} value={column.type} onChange={(event) => onDocumentChange(changeMatrixColumnType(document, index, event.currentTarget.value as MatrixColumn["type"]))}>
								<option value="file">File metadata</option>
								<option value="property">Frontmatter property</option>
								<option value="linked-notes">Linked notes</option>
								<option value="relation">Relation</option>
							</EditorSelect>
						</EditorField>
					</div>
					{column.type === "file" && (
						<EditorField label="File attribute">
							<EditorSelect label={`${label} file attribute`} disabled={disabled} value={column.property} onChange={(event) => update({ ...column, property: event.currentTarget.value as FileColumn["property"] })}>
								{FILE_PROPERTIES.map((property) => <option key={property} value={property}>{property}</option>)}
							</EditorSelect>
						</EditorField>
					)}
					{column.type === "property" && (
						<EditorField label="Frontmatter property">
							<DraftTextControl text={column.property} ariaLabel={`${label} frontmatter property`} disabled={disabled} list={lists.propertyListId} validate={(text) => text.trim().length > 0} errorMessage="Property name is required." onCommit={(property) => update({ ...column, property })} />
						</EditorField>
					)}
					{column.type === "linked-notes" && (
						<>
							<EditorField label="Link direction">
								<EditorSelect label={`${label} link direction`} disabled={disabled} value={column.direction} onChange={(event) => update({ ...column, direction: event.currentTarget.value as "incoming" | "outgoing" })}>
									<option value="outgoing">Outgoing</option>
									<option value="incoming">Incoming</option>
								</EditorSelect>
							</EditorField>
							{column.filters === undefined ? (
								<button type="button" className="mod-cta hyperrelate-editor-add-button" disabled={disabled} onClick={() => update({ ...column, filters: {} })}>Add linked-notes filter</button>
							) : (
								<FilterEditor label={`${label} linked-notes filter`} value={column.filters} disabled={disabled} lists={lists} onChange={(filters) => update({ ...column, filters })} onRemove={() => {
									const next = { ...column };
									delete next.filters;
									update(next);
								}} />
							)}
						</>
					)}
					{column.type === "relation" && <RelationEditor column={column} onChange={update} disabled={disabled} lists={lists} />}
					<EditorField label="Column width (pixels)" description="Optional. Matrix resizing uses 96 through 640 pixels.">
						<DraftTextControl
							text={document.settings?.columnWidths?.[column.key]?.toString() ?? ""}
							ariaLabel={`${label} column width`}
							type="number"
							disabled={disabled}
							validate={(text) => !text.trim() || (Number.isFinite(Number(text)) && Number(text) > 0)}
							errorMessage="Use a positive number or leave the width empty."
							onCommit={(text) => {
								const columnWidths = createNullRecord<number>();
								for (const [key, width] of Object.entries(document.settings?.columnWidths ?? {})) {
									columnWidths[key] = width;
								}
								if (text.trim()) {
									columnWidths[column.key] = Number(text);
								} else {
									delete columnWidths[column.key];
								}
								onDocumentChange({
									...document,
									settings: { ...document.settings, columnWidths },
								});
							}}
						/>
					</EditorField>
				</div>
			)}
		</article>
	);
};

interface BooleanOverrideProps {
	label: string;
	value: boolean | undefined;
	globalValue: boolean;
	onChange: (value: boolean | undefined) => void;
	disabled: boolean;
}

const BooleanOverride = ({ label, value, globalValue, onChange, disabled }: BooleanOverrideProps) => (
	<EditorField label={label}>
		<EditorSelect label={label} disabled={disabled} value={value === undefined ? "" : String(value)} onChange={(event) => {
			if (event.currentTarget.value) {
				onChange(event.currentTarget.value === "true");
			} else {
				onChange(undefined);
			}
		}}>
			<option value="">Use global default ({globalValue ? "on" : "off"})</option>
			<option value="true">On</option>
			<option value="false">Off</option>
		</EditorSelect>
	</EditorField>
);

export interface MatrixEditorProps {
	document: MatrixDocument;
	graph: VaultGraphStore;
	settings: HyperRelateSettings;
	canEdit: boolean;
	onChange: (document: MatrixDocument) => void;
}

export const MatrixEditor = ({ document, graph, settings, canEdit, onChange }: MatrixEditorProps) => {
	const snapshot = useSyncExternalStore(graph.subscribe, graph.read);
	const columnIdentity = useEditorItemIds(document.columns.length);
	const [newColumnType, setNewColumnType] = useState<MatrixColumn["type"]>("file");
	const editorId = useId();
	const lists: EditorLists = {
		folderListId: `${editorId}-folders`,
		noteListId: `${editorId}-notes`,
		propertyListId: `${editorId}-properties`,
	};
	const folders = useMemo(() => {
		const result: Array<string> = [];
		const pending = ["/"];
		const visited = new Set<string>();
		while (pending.length) {
			const path = pending.pop();
			if (path === undefined || visited.has(path)) {
				continue;
			}
			visited.add(path);
			result.push(path);
			for (const child of snapshot.children(path)) {
				if (child.kind === "folder") {
					pending.push(child.path);
				}
			}
		}
		return result.sort((left, right) => left.localeCompare(right));
	}, [snapshot]);
	const properties = useMemo(() => {
		const result = new Set<string>();
		for (const note of snapshot.notes()) {
			for (const property of Object.keys(note.frontmatter)) {
				result.add(property);
			}
		}
		return [...result].sort((left, right) => left.localeCompare(right));
	}, [snapshot]);
	const noteLinks = useMemo(() => snapshot.notes().map((note) => ({
		path: note.path,
		link: `[[${note.path.replace(/\.md$/, "")}]]`,
	})), [snapshot]);
	const changeDocument = (next: MatrixDocument): void => {
		if (canEdit) {
			onChange(next);
		}
	};
	const setRows = (rows: RowSource): void => changeDocument({ ...document, rows });
	const moveColumn = (index: number, offset: number): void => {
		columnIdentity.move(index, offset);
		changeDocument(moveMatrixColumn(document, index, offset));
	};
	const removeColumn = (index: number): void => {
		columnIdentity.remove(index);
		changeDocument(removeMatrixColumn(document, index));
	};
	return (
		<div className="hyperrelate-editor">
			<div className="hyperrelate-editor-scroll">
				<fieldset className="hyperrelate-editor-fields" disabled={!canEdit}>
					<section className="hyperrelate-editor-section">
						<h3>Document</h3>
						<EditorField label="Matrix name">
							<DraftTextControl text={document.name ?? ""} ariaLabel="Matrix name" disabled={!canEdit} onCommit={(name) => {
								const next = { ...document };
								if (name) {
									next.name = name;
								} else {
									delete next.name;
								}
								changeDocument(next);
							}} />
						</EditorField>
					</section>
					<section className="hyperrelate-editor-section">
						<h3>Rows</h3>
						<RowsEditor rows={document.rows} onChange={setRows} disabled={!canEdit} lists={lists} />
					</section>
					<section className="hyperrelate-editor-section">
						<div className="hyperrelate-editor-section-heading">
							<h3><EditorLabel label="Columns" description="Add, order, and configure the columns projected into the matrix." /></h3>
							<div className="hyperrelate-editor-add-column">
								<EditorSelect label="New column type" disabled={!canEdit} value={newColumnType} onChange={(event) => setNewColumnType(event.currentTarget.value as MatrixColumn["type"])}>
									<option value="file">File metadata</option>
									<option value="property">Frontmatter property</option>
									<option value="linked-notes">Linked notes</option>
									<option value="relation">Relation</option>
								</EditorSelect>
								<button type="button" className="mod-cta hyperrelate-editor-add-button" disabled={!canEdit} onClick={() => changeDocument(addMatrixColumn(document, newColumnType))}>Add column</button>
							</div>
						</div>
						{document.columns.length === 0 && <p className="hyperrelate-editor-empty">No authored columns. Matrix mode still shows the automatic Note column.</p>}
						<div className="hyperrelate-editor-columns">
							{document.columns.map((_, index) => (
								<ColumnEditor key={columnIdentity.ids[index]} document={document} index={index} onDocumentChange={changeDocument} onMove={moveColumn} onRemove={removeColumn} disabled={!canEdit} lists={lists} />
							))}
						</div>
					</section>
					<section className="hyperrelate-editor-section">
						<h3>Display</h3>
						<div className="hyperrelate-editor-grid hyperrelate-editor-grid-two">
							<BooleanOverride label="Freeze first column" value={document.settings?.freezeFirstColumn} globalValue={settings.freezeFirstColumn} disabled={!canEdit} onChange={(freezeFirstColumn) => {
								const next = { ...document.settings };
								if (freezeFirstColumn === undefined) {
									delete next.freezeFirstColumn;
								} else {
									next.freezeFirstColumn = freezeFirstColumn;
								}
								changeDocument({ ...document, settings: next });
							}} />
							<BooleanOverride label="Show context notes" value={document.settings?.showContextNotes} globalValue={settings.showContextNotes} disabled={!canEdit} onChange={(showContextNotes) => {
								const next = { ...document.settings };
								if (showContextNotes === undefined) {
									delete next.showContextNotes;
								} else {
									next.showContextNotes = showContextNotes;
								}
								changeDocument({ ...document, settings: next });
							}} />
						</div>
					</section>
				</fieldset>
				<datalist id={lists.folderListId}>{folders.map((folder) => <option key={folder} value={folder} />)}</datalist>
				<datalist id={lists.noteListId}>{noteLinks.map((note) => <option key={note.path} value={note.link} label={note.path} />)}</datalist>
				<datalist id={lists.propertyListId}>{properties.map((property) => <option key={property} value={property} />)}</datalist>
			</div>
		</div>
	);
};
