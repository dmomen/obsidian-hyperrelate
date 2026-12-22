import { Notice, parseYaml, stringifyYaml, TextFileView, WorkspaceLeaf } from "obsidian";
import { useId, useSyncExternalStore } from "react";
import { createRoot, Root } from "react-dom/client";
import { HrDocumentStore } from "./document";
import { MatrixEditor } from "./matrix-editor";
import { MatrixView } from "./matrix-view";
import type {
	DocumentDiagnostic,
	DocumentParseResult,
	HyperRelateSettings,
	MatrixDocument,
	RowSource,
	StoredExpansionState,
} from "./model";
import type HyperRelatePlugin from "../main";

export const HYPERRELATE_VIEW_TYPE = "hyperrelate-matrix";

type ViewMode = "matrix" | "editor" | "source";

interface HrViewState {
	data: string;
	parsed: DocumentParseResult;
	mode: ViewMode;
	dirty: boolean;
	externalData?: string;
	settings: HyperRelateSettings;
	expansion: StoredExpansionState;
}

const diagnosticsText = (diagnostic: DocumentDiagnostic): string => {
	const location = diagnostic.line === undefined
		? ""
		: `Line ${diagnostic.line}${diagnostic.column === undefined ? "" : `, column ${diagnostic.column}`}: `;
	return `${location}${diagnostic.message}`;
};

const HrViewRoot = ({ view }: { view: HrTextFileView }) => {
	const modeLabelId = useId();
	const sourceLabelId = useId();
	const state = useSyncExternalStore(view.subscribe, view.getSnapshot);
	const documentPath = view.file?.path ?? "";
	const validDocument = state.parsed.status === "valid" ? state.parsed.document : undefined;
	const title = validDocument?.name || view.file?.basename || "HyperRelate";
	const documentControls = (
		<div className="hyperrelate-document-controls">
			<div className="hyperrelate-title">
				{title}
			</div>
			<div className="hyperrelate-mode-buttons" role="group" aria-labelledby={modeLabelId}>
				<span id={modeLabelId} className="hyperrelate-sr-only">Document mode</span>
				<button
					type="button"
					className={state.mode === "matrix" ? "is-active" : ""}
					aria-pressed={state.mode === "matrix"}
					disabled={!validDocument}
					onClick={() => view.setMode("matrix")}
				>
					Matrix
				</button>
				<button
					type="button"
					className={state.mode === "editor" ? "is-active" : ""}
					aria-pressed={state.mode === "editor"}
					disabled={!validDocument}
					onClick={() => view.setMode("editor")}
				>
					Editor
				</button>
				<button
					type="button"
					className={state.mode === "source" ? "is-active" : ""}
					aria-pressed={state.mode === "source"}
					onClick={() => view.setMode("source")}
				>
					YAML source
				</button>
			</div>
			<span className="hyperrelate-save-state">{state.dirty ? "Unsaved changes" : "Saved"}</span>
		</div>
	);
	const showMatrix = state.mode === "matrix" && validDocument !== undefined;
	return (
		<div className="hyperrelate-view">
			{!showMatrix && <div className="hyperrelate-toolbar">{documentControls}</div>}
			{state.externalData !== undefined && (
				<div className="hyperrelate-conflict" role="alert">
					<span>The file changed externally. Your unsaved changes are still here.</span>
					<button type="button" onClick={() => void view.reloadExternal()}>Reload external changes</button>
					<button type="button" onClick={() => void view.keepLocalChanges()}>Keep my changes</button>
				</div>
			)}
			{state.parsed.status !== "valid" && (
				<div className="hyperrelate-diagnostics" role="alert">
					{state.parsed.diagnostics.map((diagnostic) => (
						<div key={`${diagnostic.line ?? 0}:${diagnostic.column ?? 0}:${diagnostic.message}`}>
							{diagnosticsText(diagnostic)}
						</div>
					))}
				</div>
			)}
			{state.parsed.status === "unsupported" && (
				<div className="hyperrelate-readonly">This document is read-only because its version or type is not supported.</div>
			)}
			<span id={sourceLabelId} className="hyperrelate-sr-only">YAML source</span>
			{state.mode === "source" || !validDocument ? (
				<textarea
					className="hyperrelate-source"
					aria-labelledby={sourceLabelId}
					spellCheck={false}
					readOnly={state.parsed.status === "unsupported"}
					value={state.data}
					onChange={(event) => view.changeSource(event.currentTarget.value)}
				/>
			) : state.mode === "editor" ? (
				<MatrixEditor
					key={documentPath}
					document={validDocument}
					graph={view.plugin.graph}
					settings={state.settings}
					canEdit={state.externalData === undefined}
					onChange={(document) => view.changeDocument(document)}
				/>
			) : (
				<MatrixView
					key={documentPath}
					documentControls={documentControls}
					app={view.app}
					hoverParent={view}
					document={validDocument}
					documentPath={documentPath}
					graph={view.plugin.graph}
					writer={view.plugin.noteWriter}
					settings={state.settings}
					expansion={state.expansion}
					onExpansionChange={(expansion) => view.changeExpansion(expansion)}
					onColumnWidthChange={(key, width) => view.changeColumnWidth(key, width)}
					canEditDocument={state.externalData === undefined}
					onDocumentChange={(document) => view.changeDocument(document)}
					onRowsChange={(rows) => view.changeRows(rows)}
				/>
			)}
		</div>
	);
};

export class HrTextFileView extends TextFileView {
	private readonly documentStore = new HrDocumentStore(parseYaml, stringifyYaml);
	private root: Root | undefined;
	private readonly listeners = new Set<() => void>();
	private unsubscribeSettings: (() => void) | undefined;
	private dirty = false;
	private sourceData = "";
	private externalData: string | undefined;
	private parsed: DocumentParseResult = {
		status: "invalid",
		diagnostics: [{ message: "No document is loaded." }],
	};
	private mode: ViewMode = "source";
	private expansion: StoredExpansionState = { rows: [], columns: [] };
	private state: HrViewState;

	constructor(leaf: WorkspaceLeaf, readonly plugin: HyperRelatePlugin) {
		super(leaf);
		this.data = "";
		this.state = {
			data: "",
			parsed: this.parsed,
			mode: "source",
			dirty: false,
			settings: plugin.settings,
			expansion: this.expansion,
		};
	}

	override getViewType(): string {
		return HYPERRELATE_VIEW_TYPE;
	}

	override getDisplayText(): string {
		if (this.parsed.status === "valid" && this.parsed.document.name) {
			return this.parsed.document.name;
		}
		return this.file?.basename ?? "HyperRelate";
	}

	override getIcon(): string {
		return "network";
	}

	override async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("hyperrelate-content");
		this.root = createRoot(this.contentEl);
		this.unsubscribeSettings = this.plugin.subscribeSettings(() => {
			if (this.plugin.settings.saveExpansionLocally && this.file) {
				this.expansion = this.plugin.getExpansion(this.file.path);
			}
			this.emit();
		});
		this.root.render(<HrViewRoot view={this} />);
	}

	override async onClose(): Promise<void> {
		this.unsubscribeSettings?.();
		this.unsubscribeSettings = undefined;
		this.root?.unmount();
		this.root = undefined;
		this.listeners.clear();
		this.contentEl.empty();
	}

	override getViewData(): string {
		return this.sourceData;
	}

	override setViewData(data: string, clear: boolean): void {
		if (this.dirty && data !== this.sourceData) {
			this.externalData = data;
			this.emit();
			return;
		}
		if (clear) {
			this.dirty = false;
			this.externalData = undefined;
			this.expansion = this.file
				? this.plugin.getExpansion(this.file.path)
				: { rows: [], columns: [] };
		}
		const previousMode = this.mode;
		this.data = data;
		this.sourceData = data;
		this.parsed = this.documentStore.parse(data);
		this.mode = this.parsed.status === "valid" && (clear || previousMode !== "source")
			? clear ? "matrix" : previousMode
			: "source";
		this.dirty = false;
		this.externalData = undefined;
		this.emit();
	}

	override clear(): void {
		this.data = "";
		this.sourceData = "";
		this.parsed = {
			status: "invalid",
			diagnostics: [{ message: "No document is loaded." }],
		};
		this.mode = "source";
		this.dirty = false;
		this.externalData = undefined;
		this.expansion = { rows: [], columns: [] };
		this.emit();
	}

	override async save(clear?: boolean): Promise<void> {
		if (this.dirty && this.externalData !== undefined) {
			this.emit();
			return;
		}
		const savedData = this.sourceData;
		await super.save(clear);
		if (this.sourceData === savedData) {
			this.dirty = false;
		}
		this.emit();
	}

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	getSnapshot = (): HrViewState => this.state;

	setMode(mode: ViewMode): void {
		if (mode !== "source" && this.parsed.status !== "valid") {
			return;
		}
		this.mode = mode;
		this.emit();
	}

	changeSource(data: string): void {
		if (this.parsed.status === "unsupported") {
			return;
		}
		this.data = data;
		this.sourceData = data;
		this.parsed = this.documentStore.parse(data);
		this.dirty = true;
		this.emit();
		if (this.externalData === undefined) {
			this.requestSave();
		}
	}

	async reloadExternal(): Promise<void> {
		if (this.externalData === undefined) {
			return;
		}
		try {
			const externalData = this.file
				? await this.app.vault.read(this.file)
				: this.externalData;
			const previousMode = this.mode;
			this.data = externalData;
			this.sourceData = externalData;
			this.parsed = this.documentStore.parse(externalData);
			this.mode = this.parsed.status === "valid" && previousMode !== "source" ? previousMode : "source";
			this.externalData = undefined;
			this.dirty = false;
			this.emit();
		} catch {
			new Notice("HyperRelate could not reload the external file. Your source is still here.");
		}
	}

	async keepLocalChanges(): Promise<void> {
		if (this.externalData === undefined) {
			return;
		}
		this.externalData = undefined;
		await this.save();
	}

	changeDocument(document: MatrixDocument): void {
		if (this.parsed.status !== "valid") {
			return;
		}
		this.updateDocument(document);
	}

	changeColumnWidth(key: string, width: number): void {
		if (this.parsed.status !== "valid" || !Number.isFinite(width) || width <= 0) {
			return;
		}
		this.updateDocument({
			...this.parsed.document,
			settings: {
				...this.parsed.document.settings,
				columnWidths: {
					...this.parsed.document.settings?.columnWidths,
					[key]: Math.round(width),
				},
			},
		});
	}

	changeRows(rows: RowSource): void {
		if (this.parsed.status !== "valid" || this.externalData !== undefined) {
			return;
		}
		this.updateDocument({ ...this.parsed.document, rows });
	}

	private updateDocument(document: MatrixDocument): void {
		if (this.externalData !== undefined) {
			return;
		}
		const data = this.documentStore.serialize(document);
		this.data = data;
		this.sourceData = data;
		this.parsed = this.documentStore.parse(data);
		this.dirty = true;
		this.emit();
		this.requestSave();
	}

	changeExpansion(expansion: StoredExpansionState): void {
		this.expansion = expansion;
		if (this.file) {
			this.plugin.setExpansion(this.file.path, expansion);
		}
		this.emit();
	}

	hasUnsavedChanges(): boolean {
		return this.dirty;
	}

	private emit(): void {
		this.state = {
			data: this.sourceData,
			parsed: this.parsed,
			mode: this.mode,
			dirty: this.dirty,
			externalData: this.externalData,
			settings: this.plugin.settings,
			expansion: this.expansion,
		};
		for (const listener of this.listeners) {
			listener();
		}
	}
}
