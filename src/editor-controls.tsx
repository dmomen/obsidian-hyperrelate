import { setIcon, setTooltip } from "obsidian";
import { useEffect, useId, useRef, useState } from "react";
import type {
	ButtonHTMLAttributes,
	KeyboardEvent as ReactKeyboardEvent,
	MouseEvent as ReactMouseEvent,
	PointerEvent as ReactPointerEvent,
	ReactNode,
	SelectHTMLAttributes,
} from "react";

export const EditorIcon = ({ icon }: { icon: string }) => {
	const iconRef = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		if (iconRef.current) {
			setIcon(iconRef.current, icon);
		}
	}, [icon]);
	return <span ref={iconRef} className="hyperrelate-editor-icon" aria-hidden="true" />;
};

interface EditorLabelProps {
	label: string;
	description?: string;
}

const EditorInfoIcon = ({ label, description }: Required<EditorLabelProps>) => {
	const ref = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		if (ref.current) {
			setTooltip(ref.current, description, { placement: "top" });
		}
	}, [description]);
	return (
		<span
			ref={ref}
			className="hyperrelate-editor-info"
			tabIndex={0}
			role="img"
			aria-label={`${label}: ${description}`}
		>
			<EditorIcon icon="info" />
		</span>
	);
};

export const EditorLabel = ({ label, description }: EditorLabelProps) => (
	<span className="hyperrelate-editor-label">
		<span>{label}</span>
		{description && <EditorInfoIcon label={label} description={description} />}
	</span>
);

interface EditorSelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
	label: string;
}

export const EditorSelect = ({ label, children, className, ...props }: EditorSelectProps) => {
	const labelId = useId();
	return (
		<>
			<span id={labelId} className="hyperrelate-sr-only">{label}</span>
			<select {...props} className={className ? `dropdown ${className}` : "dropdown"} aria-labelledby={labelId}>{children}</select>
		</>
	);
};

interface EditorTextButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	label: string;
}

export const EditorTextButton = ({ label, children, ...props }: EditorTextButtonProps) => {
	const labelId = useId();
	return (
		<>
			<span id={labelId} className="hyperrelate-sr-only">{label}</span>
			<button {...props} aria-labelledby={labelId}>{children}</button>
		</>
	);
};

interface EditorIconButtonProps {
	icon: string;
	label: string;
	onClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
	onPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
	onPointerMove?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
	onPointerUp?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
	onPointerCancel?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
	onKeyDown?: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
	disabled?: boolean;
	className?: string;
}

export const EditorIconButton = ({
	icon,
	label,
	onClick,
	onPointerDown,
	onPointerMove,
	onPointerUp,
	onPointerCancel,
	onKeyDown,
	disabled = false,
	className = "",
}: EditorIconButtonProps) => {
	const labelId = useId();
	return (
		<button
			type="button"
			className={`hyperrelate-editor-icon-button ${className}`.trim()}
			aria-labelledby={labelId}
			disabled={disabled}
			onClick={onClick}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerCancel}
			onKeyDown={onKeyDown}
		>
			<span id={labelId} className="hyperrelate-sr-only">{label}</span>
			<EditorIcon icon={icon} />
		</button>
	);
};

export const focusMovedControl = (
	container: HTMLElement | null,
	labels: Array<string>,
): void => {
	window.setTimeout(() => {
		if (!container) {
			return;
		}
		const buttons = [...container.querySelectorAll("button")];
		for (const label of labels) {
			const target = buttons.find((button) => button.querySelector(".hyperrelate-sr-only")?.textContent === label);
			if (target && !target.disabled) {
				target.focus();
				return;
			}
		}
	}, 0);
};

export const useEditorItemIds = (length: number) => {
	const ids = useRef<Array<number>>([]);
	const nextId = useRef(0);
	if (ids.current.length > length) {
		ids.current.length = length;
	}
	while (ids.current.length < length) {
		ids.current.push(nextId.current);
		nextId.current += 1;
	}
	const move = (index: number, offset: number): void => {
		const target = index + offset;
		if (ids.current[index] === undefined || ids.current[target] === undefined) {
			return;
		}
		const [id] = ids.current.splice(index, 1);
		if (id !== undefined) {
			ids.current.splice(target, 0, id);
		}
	};
	const remove = (index: number): void => {
		if (ids.current[index] !== undefined) {
			ids.current.splice(index, 1);
		}
	};
	return { ids: [...ids.current], move, remove };
};

interface EditorFieldProps {
	label: string;
	description?: string;
	children: ReactNode;
	className?: string;
}

export const EditorField = ({
	label,
	description,
	children,
	className = "",
}: EditorFieldProps) => (
	<label className={`hyperrelate-editor-field ${className}`.trim()}>
		<EditorLabel label={label} description={description} />
		{children}
	</label>
);

interface DraftTextControlProps {
	text: string;
	onCommit: (text: string) => void;
	ariaLabel: string;
	disabled?: boolean;
	list?: string;
	placeholder?: string;
	multiline?: boolean;
	type?: "text" | "number";
	validate?: (text: string) => boolean;
	errorMessage?: string;
	min?: number;
	max?: number;
	step?: number;
}

export const DraftTextControl = ({
	text,
	onCommit,
	ariaLabel,
	disabled = false,
	list,
	placeholder,
	multiline = false,
	type = "text",
	validate = () => true,
	errorMessage = "Enter a valid value.",
	min,
	max,
	step,
}: DraftTextControlProps) => {
	const labelId = useId();
	const [draft, setDraft] = useState(text);
	const committedText = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (committedText.current === text) {
			committedText.current = undefined;
			return;
		}
		committedText.current = undefined;
		setDraft(text);
	}, [text]);
	const valid = validate(draft);
	const update = (next: string): void => {
		setDraft(next);
		if (validate(next)) {
			committedText.current = next;
			onCommit(next);
		}
	};
	const finish = (): void => {
		committedText.current = undefined;
		setDraft(text);
	};
	const shared = {
		"aria-labelledby": labelId,
		"aria-invalid": !valid,
		className: "hyperrelate-editor-input",
		disabled,
		placeholder,
		value: draft,
		onBlur: finish,
	};
	return (
		<span className="hyperrelate-editor-draft">
			<span id={labelId} className="hyperrelate-sr-only">{ariaLabel}</span>
			{multiline ? (
				<textarea
					{...shared}
					rows={3}
					onChange={(event) => update(event.currentTarget.value)}
				/>
			) : (
				<input
					{...shared}
					list={list}
					type={type}
					min={min}
					max={max}
					step={step}
					onChange={(event) => update(event.currentTarget.value)}
				/>
			)}
			{!valid && <span className="hyperrelate-editor-error" role="alert">{errorMessage}</span>}
		</span>
	);
};

interface NumberFieldProps {
	label: string;
	value: number | undefined;
	onChange: (value: number | undefined) => void;
	min: number;
	max: number;
	description?: string;
	disabled?: boolean;
}

export const NumberField = ({
	label,
	value,
	onChange,
	min,
	max,
	description,
	disabled = false,
}: NumberFieldProps) => (
	<EditorField label={label} description={description}>
		<DraftTextControl
			text={value === undefined ? "" : String(value)}
			ariaLabel={label}
			type="number"
			min={min}
			max={max}
			step={1}
			disabled={disabled}
			validate={(text) => {
				if (!text.trim()) {
					return true;
				}
				const parsed = Number(text);
				return Number.isInteger(parsed) && parsed >= min && parsed <= max;
			}}
			errorMessage={`Use a whole number from ${min} through ${max}, or leave it empty.`}
			onCommit={(text) => onChange(text.trim() ? Number(text) : undefined)}
		/>
	</EditorField>
);

interface StringListEditorProps {
	label: string;
	values: Array<string>;
	onChange: (values: Array<string>) => void;
	itemLabel: string;
	addLabel: string;
	description?: string;
	dragToReorder?: boolean;
	disabled?: boolean;
	list?: string;
	placeholder?: string;
}

interface DropTarget {
	index: number;
	position: "before" | "after";
}

export const StringListEditor = ({
	label,
	values,
	onChange,
	itemLabel,
	addLabel,
	description,
	dragToReorder = false,
	disabled = false,
	list,
	placeholder,
}: StringListEditorProps) => {
	const identity = useEditorItemIds(values.length);
	const dragSource = useRef<{
		pointerId: number;
		index: number;
		list: HTMLElement;
		container: HTMLElement | null;
	} | undefined>(undefined);
	const dropTarget = useRef<DropTarget | undefined>(undefined);
	const [dropPreview, setDropPreview] = useState<DropTarget | undefined>(undefined);
	const clearDrag = (): void => {
		dragSource.current = undefined;
		dropTarget.current = undefined;
		setDropPreview(undefined);
	};
	const moveTo = (index: number, target: number, container: HTMLElement | null, labels: Array<string>): void => {
		if (index === target || values[index] === undefined || values[target] === undefined) {
			return;
		}
		const next = [...values];
		const [value] = next.splice(index, 1);
		if (value === undefined) {
			return;
		}
		identity.move(index, target - index);
		next.splice(target, 0, value);
		onChange(next);
		focusMovedControl(container, labels);
	};
	const move = (index: number, offset: number, container: HTMLElement | null): void => {
		const target = index + offset;
		const direction = offset < 0 ? "up" : "down";
		const reverse = offset < 0 ? "down" : "up";
		moveTo(index, target, container, [
			`Move ${itemLabel} ${target + 1} ${direction}`,
			`Move ${itemLabel} ${target + 1} ${reverse}`,
		]);
	};
	const pointerMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
		const source = dragSource.current;
		if (!source || source.pointerId !== event.pointerId) {
			return;
		}
		const element = event.currentTarget.ownerDocument.elementFromPoint(event.clientX, event.clientY);
		const targetElement = element?.closest<HTMLElement>(".hyperrelate-editor-list-item");
		if (!targetElement || !source.list.contains(targetElement)) {
			dropTarget.current = undefined;
			setDropPreview(undefined);
			return;
		}
		const index = Number(targetElement.dataset.editorListIndex);
		if (!Number.isInteger(index)) {
			return;
		}
		const bounds = targetElement.getBoundingClientRect();
		const next: DropTarget = {
			index,
			position: event.clientY < bounds.top + bounds.height / 2 ? "before" : "after",
		};
		dropTarget.current = next;
		setDropPreview(next);
	};
	return (
		<div className="hyperrelate-editor-list">
			<div className="hyperrelate-editor-list-header">
				<EditorLabel
					label={label}
					description={description ?? (dragToReorder
						? "Drag properties to reorder them. Focus a drag handle and use Up or Down Arrow for keyboard ordering."
						: undefined)}
				/>
				<button type="button" className="mod-cta hyperrelate-editor-add-button" disabled={disabled} onClick={() => onChange([...values, ""])}>
					{addLabel}
				</button>
			</div>
			{values.map((value, index) => (
				<div
					className="hyperrelate-editor-list-item"
					key={identity.ids[index]}
					data-drop-position={dropPreview?.index === index ? dropPreview.position : undefined}
					data-editor-list-index={dragToReorder ? index : undefined}
				>
					{dragToReorder && (
						<EditorIconButton
							icon="grip-vertical"
							label={`Reorder ${itemLabel} ${index + 1}`}
							className="hyperrelate-editor-drag-handle"
							disabled={disabled}
							onPointerDown={(event) => {
								if (disabled || event.button !== 0) {
									return;
								}
								event.preventDefault();
								event.stopPropagation();
								const list = event.currentTarget.closest<HTMLElement>(".hyperrelate-editor-list");
								if (!list) {
									return;
								}
								dragSource.current = {
									pointerId: event.pointerId,
									index,
									list,
									container: event.currentTarget.closest(".hyperrelate-editor-list-item"),
								};
								event.currentTarget.setPointerCapture(event.pointerId);
							}}
							onPointerMove={pointerMove}
							onPointerUp={(event) => {
								const source = dragSource.current;
								if (!source || source.pointerId !== event.pointerId) {
									return;
								}
								const completed = dropTarget.current;
								if (event.currentTarget.hasPointerCapture(event.pointerId)) {
									event.currentTarget.releasePointerCapture(event.pointerId);
								}
								clearDrag();
								if (completed) {
									let target = completed.index + (completed.position === "after" ? 1 : 0);
									if (source.index < target) {
										target -= 1;
									}
									moveTo(source.index, target, source.container, [`Reorder ${itemLabel} ${target + 1}`]);
								}
							}}
							onPointerCancel={clearDrag}
							onKeyDown={(event) => {
								if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
									return;
								}
								event.preventDefault();
								const target = index + (event.key === "ArrowUp" ? -1 : 1);
								moveTo(index, target, event.currentTarget.closest(".hyperrelate-editor-list-item"), [
									`Reorder ${itemLabel} ${target + 1}`,
								]);
							}}
						>
						</EditorIconButton>
					)}
					<DraftTextControl
						text={value}
						ariaLabel={`${itemLabel} ${index + 1}`}
						disabled={disabled}
						list={list}
						placeholder={placeholder}
						onCommit={(next) => onChange(values.map((value, valueIndex) =>
							valueIndex === index ? next : value,
						))}
					/>
					<div className="hyperrelate-editor-item-actions">
						{!dragToReorder && (
							<>
								<EditorIconButton
									icon="arrow-up"
									label={`Move ${itemLabel} ${index + 1} up`}
									disabled={disabled || index === 0}
									onClick={(event) => move(index, -1, event.currentTarget.closest(".hyperrelate-editor-list-item"))}
								/>
								<EditorIconButton
									icon="arrow-down"
									label={`Move ${itemLabel} ${index + 1} down`}
									disabled={disabled || index === values.length - 1}
									onClick={(event) => move(index, 1, event.currentTarget.closest(".hyperrelate-editor-list-item"))}
								/>
							</>
						)}
						<EditorIconButton
							icon="trash-2"
							label={`Remove ${itemLabel} ${index + 1}`}
							disabled={disabled}
							onClick={() => {
								identity.remove(index);
								onChange(values.filter((_, valueIndex) => valueIndex !== index));
							}}
						/>
					</div>
				</div>
			))}
		</div>
	);
};
