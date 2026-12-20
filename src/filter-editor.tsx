import { parseYaml, stringifyYaml } from "obsidian";
import { useEffect, useId, useRef, useState } from "react";
import { DraftTextControl, EditorField, EditorSelect, EditorTextButton, StringListEditor } from "./editor-controls";
import { FILE_PROPERTIES } from "./model";
import type { CandidateFilter, PropertyCondition, PropertyOperator } from "./model";

export interface FilterEditorLists {
	folderListId: string;
	propertyListId: string;
}

interface YamlValueControlProps {
	value: unknown;
	onChange: (value: unknown) => void;
	ariaLabel: string;
	disabled: boolean;
}

const YamlValueControl = ({ value, onChange, ariaLabel, disabled }: YamlValueControlProps) => {
	const labelId = useId();
	const formatted = stringifyYaml(value).trim();
	const [draft, setDraft] = useState(formatted);
	const [error, setError] = useState(false);
	const committedText = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (committedText.current === formatted) {
			committedText.current = undefined;
			return;
		}
		committedText.current = undefined;
		setDraft(formatted);
	}, [formatted]);
	const update = (next: string): void => {
		setDraft(next);
		try {
			const parsed: unknown = parseYaml(next);
			if (parsed === undefined) {
				throw new Error("Missing YAML value");
			}
			setError(false);
			committedText.current = stringifyYaml(parsed).trim();
			onChange(parsed);
		} catch {
			setError(true);
		}
	};
	return (
		<span className="hyperrelate-editor-draft">
			<span id={labelId} className="hyperrelate-sr-only">{ariaLabel}</span>
			<textarea
				className="hyperrelate-editor-input hyperrelate-editor-yaml-value"
				aria-labelledby={labelId}
				aria-invalid={error}
				disabled={disabled}
				placeholder="reviewed, 3, true, or [one, two]"
				rows={2}
				value={draft}
				onBlur={() => {
					committedText.current = undefined;
					setDraft(formatted);
					setError(false);
				}}
				onChange={(event) => update(event.currentTarget.value)}
			/>
			{error && (
				<span className="hyperrelate-editor-error" role="alert">
					Enter one complete YAML value. Quote text if it contains YAML punctuation.
				</span>
			)}
		</span>
	);
};

const OPERATORS: ReadonlyArray<{ value: PropertyOperator; label: string }> = [
	{ value: "eq", label: "Equals" },
	{ value: "neq", label: "Does not equal" },
	{ value: "lt", label: "Less than" },
	{ value: "lte", label: "At most" },
	{ value: "gt", label: "Greater than" },
	{ value: "gte", label: "At least" },
	{ value: "contains", label: "Contains" },
	{ value: "exists", label: "Exists" },
	{ value: "not-exists", label: "Does not exist" },
];

interface ConditionListProps {
	label: string;
	field: "properties" | "file";
	values: Array<PropertyCondition> | undefined;
	onChange: (values: Array<PropertyCondition>) => void;
	disabled: boolean;
	propertyListId: string;
}

const ConditionList = ({
	label,
	field,
	values = [],
	onChange,
	disabled,
	propertyListId,
}: ConditionListProps) => {
	const update = (index: number, condition: PropertyCondition): void => {
		onChange(values.map((value, valueIndex) => valueIndex === index ? condition : value));
	};
	const add = (): void => {
		onChange([...values, {
			property: field === "file" ? "name" : "status",
			operator: "eq",
			value: "",
		}]);
	};
	return (
		<div className="hyperrelate-editor-conditions">
			<div className="hyperrelate-editor-list-header">
				<span className="hyperrelate-editor-label">{label}</span>
				<button type="button" className="mod-cta hyperrelate-editor-add-button" disabled={disabled} onClick={add}>Add condition</button>
			</div>
			{values.map((condition, index) => {
				const needsValue = condition.operator !== "exists" && condition.operator !== "not-exists";
				return (
					<div className="hyperrelate-editor-condition" key={index}>
						<div className="hyperrelate-editor-condition-row">
							{field === "file" ? (
								<EditorSelect
									label={`${label} file attribute ${index + 1}`}
									disabled={disabled}
									value={condition.property}
									onChange={(event) => update(index, {
										...condition,
										property: event.currentTarget.value,
									})}
								>
									{FILE_PROPERTIES.map((property) => <option key={property} value={property}>{property}</option>)}
								</EditorSelect>
							) : (
								<DraftTextControl
									text={condition.property}
									ariaLabel={`${label} property ${index + 1}`}
									disabled={disabled}
									list={propertyListId}
									validate={(text) => text.trim().length > 0}
									errorMessage="Property name is required."
									onCommit={(property) => update(index, { ...condition, property })}
								/>
							)}
							<EditorSelect
								label={`${label} operator ${index + 1}`}
								disabled={disabled}
								value={condition.operator}
								onChange={(event) => update(index, {
									...condition,
									operator: event.currentTarget.value as PropertyOperator,
								})}
							>
								{OPERATORS.map((operator) => (
									<option key={operator.value} value={operator.value}>{operator.label}</option>
								))}
							</EditorSelect>
							<EditorTextButton
								type="button"
								className="hyperrelate-editor-remove-condition"
								label={`Remove ${label} condition ${index + 1}`}
								disabled={disabled}
								onClick={() => onChange(values.filter((_, valueIndex) => valueIndex !== index))}
							>
								Remove
							</EditorTextButton>
						</div>
						{needsValue && (
							<EditorField label="Value (YAML)" description="Preserves strings, numbers, booleans, lists, and objects.">
								<YamlValueControl
									value={condition.value}
									ariaLabel={`${label} value ${index + 1}`}
									disabled={disabled}
									onChange={(value) => update(index, { ...condition, value })}
								/>
							</EditorField>
						)}
					</div>
				);
			})}
		</div>
	);
};

export interface FilterEditorProps {
	label: string;
	value: CandidateFilter;
	onChange: (value: CandidateFilter) => void;
	onRemove?: () => void;
	disabled?: boolean;
	depth?: number;
	lists: FilterEditorLists;
}

export const FilterEditor = ({
	label,
	value,
	onChange,
	onRemove,
	disabled = false,
	depth = 0,
	lists,
}: FilterEditorProps) => {
	const headingId = useId();
	const removeField = (field: keyof CandidateFilter): void => {
		const next = { ...value };
		delete next[field];
		onChange(next);
	};
	const setText = (field: "pathContains" | "nameContains", text: string): void => {
		if (text) {
			onChange({ ...value, [field]: text });
		} else {
			removeField(field);
		}
	};
	const setList = (field: "includedFolders" | "excludedFolders" | "requiredTags" | "excludedTags" | "requiredProperties" | "excludedProperties", values: Array<string>): void => {
		onChange({ ...value, [field]: values });
	};
	const setGroups = (field: "and" | "or", groups: Array<CandidateFilter>): void => {
		onChange({ ...value, [field]: groups });
	};
	return (
		<section className="hyperrelate-filter-editor" aria-labelledby={headingId}>
			<div className="hyperrelate-editor-subheading">
				<h4 id={headingId}>{label}</h4>
				{onRemove && (
					<EditorTextButton type="button" label={`Remove ${label}`} disabled={disabled} onClick={onRemove}>
						Remove filter
					</EditorTextButton>
				)}
			</div>
			<div className="hyperrelate-editor-grid hyperrelate-editor-grid-two">
				<EditorField label="Path contains">
					<DraftTextControl
						text={value.pathContains ?? ""}
						ariaLabel={`${label} path contains`}
						disabled={disabled}
						onCommit={(text) => setText("pathContains", text)}
					/>
				</EditorField>
				<EditorField label="Name contains">
					<DraftTextControl
						text={value.nameContains ?? ""}
						ariaLabel={`${label} name contains`}
						disabled={disabled}
						onCommit={(text) => setText("nameContains", text)}
					/>
				</EditorField>
			</div>
			<details className="hyperrelate-editor-advanced">
				<summary>Folder, tag, and property lists</summary>
				<div className="hyperrelate-editor-advanced-content">
					<StringListEditor label="Included folders" values={value.includedFolders ?? []} onChange={(values) => setList("includedFolders", values)} itemLabel={`${label} included folder`} addLabel="Add folder" disabled={disabled} list={lists.folderListId} />
					<StringListEditor label="Excluded folders" values={value.excludedFolders ?? []} onChange={(values) => setList("excludedFolders", values)} itemLabel={`${label} excluded folder`} addLabel="Add folder" disabled={disabled} list={lists.folderListId} />
					<StringListEditor label="Required tags" values={value.requiredTags ?? []} onChange={(values) => setList("requiredTags", values)} itemLabel={`${label} required tag`} addLabel="Add tag" disabled={disabled} placeholder="person or #person" />
					<StringListEditor label="Excluded tags" values={value.excludedTags ?? []} onChange={(values) => setList("excludedTags", values)} itemLabel={`${label} excluded tag`} addLabel="Add tag" disabled={disabled} placeholder="archived or #archived" />
					<StringListEditor label="Required properties" values={value.requiredProperties ?? []} onChange={(values) => setList("requiredProperties", values)} itemLabel={`${label} required property`} addLabel="Add property" disabled={disabled} list={lists.propertyListId} />
					<StringListEditor label="Excluded properties" values={value.excludedProperties ?? []} onChange={(values) => setList("excludedProperties", values)} itemLabel={`${label} excluded property`} addLabel="Add property" disabled={disabled} list={lists.propertyListId} />
				</div>
			</details>
			<ConditionList
				label={`${label} frontmatter conditions`}
				field="properties"
				values={value.properties}
				onChange={(properties) => onChange({ ...value, properties })}
				disabled={disabled}
				propertyListId={lists.propertyListId}
			/>
			<ConditionList
				label={`${label} file conditions`}
				field="file"
				values={value.file}
				onChange={(file) => onChange({ ...value, file })}
				disabled={disabled}
				propertyListId={lists.propertyListId}
			/>
			{depth < 32 ? (
				<details className="hyperrelate-editor-advanced">
					<summary>Boolean groups</summary>
					<div className="hyperrelate-editor-advanced-content">
						{(["and", "or"] as const).map((field) => {
							const groups = value[field] ?? [];
							const groupLabel = field === "and" ? "All of" : "Any of";
							return (
								<div className="hyperrelate-editor-boolean-list" key={field}>
									<div className="hyperrelate-editor-list-header">
										<span className="hyperrelate-editor-label">{groupLabel}</span>
										<button type="button" className="mod-cta hyperrelate-editor-add-button" disabled={disabled} onClick={() => setGroups(field, [...groups, {}])}>
											Add group
										</button>
									</div>
									{groups.map((group, index) => (
										<FilterEditor
											key={index}
											label={`${label} ${groupLabel.toLowerCase()} group ${index + 1}`}
											value={group}
											depth={depth + 1}
											disabled={disabled}
											lists={lists}
											onChange={(next) => setGroups(field, groups.map((group, groupIndex) =>
												groupIndex === index ? next : group,
											))}
											onRemove={() => setGroups(field, groups.filter((_, groupIndex) => groupIndex !== index))}
										/>
									))}
								</div>
							);
						})}
						{value.not === undefined ? (
							<button type="button" className="mod-cta hyperrelate-editor-add-button" disabled={disabled} onClick={() => onChange({ ...value, not: {} })}>
								Add NOT group
							</button>
						) : (
							<FilterEditor
								label={`${label} not group`}
								value={value.not}
								depth={depth + 1}
								disabled={disabled}
								lists={lists}
								onChange={(not) => onChange({ ...value, not })}
								onRemove={() => removeField("not")}
							/>
						)}
					</div>
				</details>
			) : (
				<p className="hyperrelate-editor-description">Maximum filter nesting reached.</p>
			)}
		</section>
	);
};
