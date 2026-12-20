import { App } from "obsidian";
import { ReactNode, useEffect, useRef, useState } from "react";
import type {
	HyperRelateSettings,
	NativePropertyValue,
} from "./model";
import {
	nativeValuesEqual,
	NoteWriter,
	PropertyConflictError,
} from "./note-writer";

type EditorKind =
	| "string"
	| "number"
	| "boolean"
	| "date"
	| "datetime"
	| "string-list"
	| "number-list"
	| "boolean-list"
	| "unsupported";

interface PropertyConflict {
	actual: unknown;
}

interface PropertyEditorProps {
	app: App;
	writer: NoteWriter;
	path: string;
	property: string;
	value: unknown;
	dateProperty?: boolean;
	settings: HyperRelateSettings;
	children: ReactNode;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/;

const isDate = (value: string): boolean => {
	const match = DATE_PATTERN.exec(value);
	if (!match) {
		return false;
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const date = new Date(Date.UTC(year, month - 1, day));
	return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === "";

export const hasConsistentDateValues = (values: Array<unknown>): boolean => {
	let foundDate = false;
	for (const value of values) {
		if (isEmpty(value)) {
			continue;
		}
		if (typeof value !== "string" || !isDate(value)) {
			return false;
		}
		foundDate = true;
	}
	return foundDate;
};

const editorKind = (value: unknown, dateProperty = false): EditorKind => {
	if (dateProperty && isEmpty(value)) {
		return "date";
	}
	if (typeof value === "boolean") {
		return "boolean";
	}
	if (typeof value === "number") {
		return Number.isFinite(value) ? "number" : "unsupported";
	}
	if (typeof value === "string") {
		if (isDate(value)) {
			return "date";
		}
		if (DATETIME_PATTERN.test(value) && !Number.isNaN(Date.parse(value))) {
			return "datetime";
		}
		return "string";
	}
	if (!Array.isArray(value) || value.length === 0) {
		return "unsupported";
	}
	if (value.every((item) => typeof item === "string" && !/[\r\n]/.test(item))) {
		return "string-list";
	}
	if (value.every((item) => typeof item === "number" && Number.isFinite(item))) {
		return "number-list";
	}
	if (value.every((item) => typeof item === "boolean")) {
		return "boolean-list";
	}
	return "unsupported";
};

const draftFor = (value: unknown, kind: EditorKind): string => {
	if (kind === "string" || kind === "date" || kind === "datetime") {
		return typeof value === "string" ? value : "";
	}
	if (kind === "number" || kind === "boolean") {
		return String(value);
	}
	if (Array.isArray(value)) {
		return value.map(String).join("\n");
	}
	return "";
};

const parseDraft = (draft: string, kind: EditorKind): NativePropertyValue => {
	if (kind === "string" || kind === "date" || kind === "datetime") {
		return draft;
	}
	if (kind === "number") {
		if (!draft.trim() || !Number.isFinite(Number(draft))) {
			throw new Error("Enter a finite number.");
		}
		return Number(draft);
	}
	if (kind === "boolean") {
		return draft === "true";
	}
	if (kind === "string-list") {
		return draft ? draft.split("\n") : [];
	}
	if (kind === "number-list") {
		const items = draft.split("\n").map((item) => item.trim()).filter(Boolean);
		if (items.some((item) => !Number.isFinite(Number(item)))) {
			throw new Error("Enter one finite number per line.");
		}
		return items.map(Number);
	}
	if (kind === "boolean-list") {
		const items = draft.split("\n").map((item) => item.trim()).filter(Boolean);
		if (items.some((item) => item !== "true" && item !== "false")) {
			throw new Error("Enter true or false on each line.");
		}
		return items.map((item) => item === "true");
	}
	throw new Error("This value must be edited in Obsidian Properties.");
};

export const PropertyEditor = ({
	app,
	writer,
	path,
	property,
	value,
	dateProperty = false,
	settings,
	children,
}: PropertyEditorProps) => {
	const [kind, setKind] = useState<EditorKind>(() => editorKind(value, dateProperty));
	const [draft, setDraft] = useState(() => draftFor(value, kind));
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState("");
	const [conflict, setConflict] = useState<PropertyConflict | undefined>();
	const baseline = useRef(value);
	const currentDraft = useRef(draft);
	const dirtyRef = useRef(false);
	const conflictRef = useRef<PropertyConflict | undefined>(undefined);
	const timer = useRef<number | undefined>(undefined);
	const savingRef = useRef(false);

	const updateConflict = (next: PropertyConflict | undefined): void => {
		if (next && timer.current !== undefined) {
			window.clearTimeout(timer.current);
			timer.current = undefined;
		}
		conflictRef.current = next;
		setConflict(next);
	};
	const updateDirty = (next: boolean): void => {
		dirtyRef.current = next;
	};
	const updateDraft = (next: string): void => {
		currentDraft.current = next;
		setDraft(next);
	};

	useEffect(() => {
		const nextKind = editorKind(value, dateProperty || kind === "date");
		if (nativeValuesEqual(value, baseline.current)) {
			if (!dirtyRef.current && !conflictRef.current) {
				setKind(nextKind);
				updateDraft(draftFor(value, nextKind));
			}
			return;
		}
		if (dirtyRef.current || conflictRef.current || savingRef.current) {
			updateConflict({ actual: value });
			return;
		}
		baseline.current = value;
		setKind(nextKind);
		updateDraft(draftFor(value, nextKind));
		setMessage("");
	}, [value, dateProperty, kind]);

	useEffect(() => () => {
		if (timer.current !== undefined) {
			window.clearTimeout(timer.current);
		}
	}, []);

	const save = async (submittedDraft: string, overwrite = false): Promise<void> => {
		if (conflictRef.current && !overwrite) {
			setMessage("Choose the external value or explicitly overwrite it.");
			return;
		}
		let submittedValue: NativePropertyValue;
		try {
			submittedValue = parseDraft(submittedDraft, kind);
		} catch (error) {
			setMessage(error instanceof Error ? error.message : String(error));
			return;
		}
		if (timer.current !== undefined) {
			window.clearTimeout(timer.current);
			timer.current = undefined;
		}
		savingRef.current = true;
		setSaving(true);
		setMessage("");
		const expected = overwrite ? conflictRef.current?.actual : baseline.current;
		try {
			await writer.editProperty({ path, property, expected, value: submittedValue });
			baseline.current = submittedValue;
			updateConflict(undefined);
			updateDirty(currentDraft.current !== submittedDraft);
			setMessage("Saved");
			if (currentDraft.current === submittedDraft && dirtyRef.current) {
				updateDraft(submittedDraft);
			}
		} catch (error) {
			if (error instanceof PropertyConflictError) {
				updateConflict({ actual: error.actual });
				setMessage("This property changed externally.");
			} else {
				setMessage(error instanceof Error ? error.message : String(error));
			}
		} finally {
			savingRef.current = false;
			setSaving(false);
		}
	};

	const scheduleSave = (next: string): void => {
		updateDraft(next);
		updateDirty(true);
		setMessage("");
		if (timer.current !== undefined) {
			window.clearTimeout(timer.current);
		}
		timer.current = window.setTimeout(() => {
			timer.current = undefined;
			void save(next);
		}, settings.propertyChangeDebounce);
	};

	const openNative = (): void => {
		void app.workspace.openLinkText(path, "", false);
	};

	if (!settings.allowInlineBasicEdits || kind === "unsupported") {
		return (
			<span className="hyperrelate-property-fallback">
				{children}
				<button type="button" onClick={openNative} title="Open the standard note editor and use Obsidian Properties.">
					Edit in Obsidian
				</button>
			</span>
		);
	}

	if (kind === "boolean") {
		return (
			<span className="hyperrelate-property-editor">
				<input
					type="checkbox"
					aria-label={`Edit ${property}`}
					checked={draft === "true"}
					disabled={saving}
					onChange={(event) => {
						const next = String(event.currentTarget.checked);
						updateDraft(next);
						updateDirty(false);
						void save(next);
					}}
				/>
				{message && <span className="hyperrelate-property-status">{message}</span>}
				{conflict && (
					<PropertyConflictControls
						onUseExternal={() => {
							const nextKind = editorKind(conflict.actual, dateProperty);
							baseline.current = conflict.actual;
							setKind(nextKind);
							updateDraft(draftFor(conflict.actual, nextKind));
							updateDirty(false);
							updateConflict(undefined);
						}}
						onOverwrite={() => void save(currentDraft.current, true)}
					/>
				)}
			</span>
		);
	}

	const multiline = kind.endsWith("-list") || (kind === "string" && /[\r\n]/.test(draft));
	const shared = {
		"aria-label": `Edit ${property}`,
		value: draft,
		onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => scheduleSave(event.currentTarget.value),
		onBlur: () => {
			if (dirtyRef.current) {
				void save(currentDraft.current);
			}
		},
	};
	return (
		<span className="hyperrelate-property-editor">
			{multiline ? (
				<textarea {...shared} rows={Math.min(6, Math.max(2, draft.split("\n").length))} />
			) : (
				<input
					{...shared}
					type={kind === "number" ? "number" : kind === "date" ? "date" : kind === "datetime" ? "datetime-local" : "text"}
					step={kind === "datetime" ? 1 : undefined}
					onKeyDown={(event) => {
						if (event.key === "Enter") {
							event.preventDefault();
							void save(currentDraft.current);
						}
					}}
				/>
			)}
			{(message || saving) && (
				<span className="hyperrelate-property-status" role={message && message !== "Saved" ? "alert" : undefined}>
					{saving ? "Saving..." : message}
				</span>
			)}
			{conflict && (
				<PropertyConflictControls
					onUseExternal={() => {
						const nextKind = editorKind(conflict.actual, dateProperty || kind === "date");
						baseline.current = conflict.actual;
						setKind(nextKind);
						updateDraft(draftFor(conflict.actual, nextKind));
						updateDirty(false);
						updateConflict(undefined);
						setMessage("");
					}}
					onOverwrite={() => void save(currentDraft.current, true)}
				/>
			)}
		</span>
	);
};

const PropertyConflictControls = ({
	onUseExternal,
	onOverwrite,
}: {
	onUseExternal: () => void;
	onOverwrite: () => void;
}) => (
	<span className="hyperrelate-property-conflict" role="alert">
		<span>External value available.</span>
		<button type="button" onClick={onUseExternal}>Use external value</button>
		<button type="button" onClick={onOverwrite}>Overwrite with my draft</button>
	</span>
);
