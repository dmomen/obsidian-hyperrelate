import { App, PluginSettingTab } from "obsidian";
import type { SettingDefinition, SettingDefinitionItem } from "obsidian";
import type HyperRelatePlugin from "../main";
import type { HyperRelateSettings } from "./model";
import { DEFAULT_SETTINGS, normalizeSettings, splitList } from "./settings";

type SettingKey = keyof HyperRelateSettings;
type SettingKeyForValue<TValue> = {
	[TKey in SettingKey]: HyperRelateSettings[TKey] extends TValue ? TKey : never
}[SettingKey];
type BooleanSettingKey = SettingKeyForValue<boolean>;
type NumberSettingKey = SettingKeyForValue<number>;
type StringSettingKey = SettingKeyForValue<string>;
type ListSettingKey = SettingKeyForValue<Array<string>>;

const SETTING_KEYS = new Set<string>(Object.keys(DEFAULT_SETTINGS));
const REBUILD_SETTING_KEYS = new Set<SettingKey>([
	"includedFolders",
	"excludedFolders",
	"indexOnWorkspaceReady",
	"includeBodyLinks",
	"includeFrontmatterLinks",
	"includeEmbeds",
	"includedFrontmatterProperties",
	"excludedFrontmatterProperties",
	"frontmatterBeforeBody",
	"includeDirectSelfLinks",
]);
const LIST_SETTING_KEYS = new Set<SettingKey>([
	"includedFolders",
	"excludedFolders",
	"includedFrontmatterProperties",
	"excludedFrontmatterProperties",
]);

const isSettingKey = (key: string): key is SettingKey => SETTING_KEYS.has(key);

const toggleDefinition = (key: BooleanSettingKey, name: string, desc: string): SettingDefinition => ({
	name,
	desc,
	control: { type: "toggle", key },
});

const listDefinition = (key: ListSettingKey, name: string, desc: string): SettingDefinition => ({
	name,
	desc,
	control: { type: "textarea", key, rows: 3 },
});

const textDefinition = (key: StringSettingKey, name: string, desc: string): SettingDefinition => ({
	name,
	desc,
	control: { type: "text", key },
});

const numberDefinition = (
	key: NumberSettingKey,
	name: string,
	desc: string,
	min: number,
	max: number,
): SettingDefinition => ({
	name,
	desc,
	control: { type: "number", key, min, max, step: 1 },
});

const dropdownDefinition = (
	key: StringSettingKey,
	name: string,
	desc: string,
	options: Record<string, string>,
): SettingDefinition => ({
	name,
	desc,
	control: { type: "dropdown", key, options },
});

export class HyperRelateSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: HyperRelatePlugin) {
		super(app, plugin);
	}

	override getSettingDefinitions(): Array<SettingDefinitionItem> {
		return [
			{
				type: "group",
				heading: "Index scope",
				items: [
					listDefinition("includedFolders", "Included folders", "One folder per line. Empty indexes the whole vault."),
					listDefinition("excludedFolders", "Excluded folders", "Excluded folders take precedence over included folders."),
					toggleDefinition("indexOnWorkspaceReady", "Index on workspace ready", "Wait for Obsidian layout and initial metadata before indexing."),
					toggleDefinition("showIndexDiagnostics", "Show index diagnostics", "Show local note, link, and timing counts in the status bar."),
				],
			},
			{
				type: "group",
				heading: "Link selection",
				items: [
					toggleDefinition("includeBodyLinks", "Include body links", "Index native links in note bodies."),
					toggleDefinition("includeFrontmatterLinks", "Include frontmatter links", "Index native links in YAML frontmatter."),
					toggleDefinition("includeEmbeds", "Include embeds", "Treat embeds of Markdown notes as outgoing links."),
					listDefinition("includedFrontmatterProperties", "Included frontmatter properties", "Empty includes all link-valued properties."),
					listDefinition("excludedFrontmatterProperties", "Excluded frontmatter properties", "Exclusion wins over inclusion."),
					toggleDefinition("frontmatterBeforeBody", "Frontmatter before body", "Use frontmatter link order before body link order."),
					toggleDefinition("includeDirectSelfLinks", "Include direct self-links", "Keep self-links in relation evaluation."),
				],
			},
			{
				type: "group",
				heading: "Hierarchy",
				items: [
					numberDefinition("maxHierarchyDepth", "Maximum hierarchy depth", "Limits nested folder expansion.", 1, 256),
				],
			},
			{
				type: "group",
				heading: "Relations",
				items: [
					dropdownDefinition("defaultDirection", "Default direction", "Supply the direction for relation columns without an override.", {
						undirected: "Undirected",
						directed: "Directed",
					}),
					dropdownDefinition("defaultMatch", "Default match", "Supply the match mode for relation columns without an override.", {
						contains: "Containment",
						exact: "Exact",
					}),
					dropdownDefinition("defaultResultDisplay", "Default result display", "Relation documents can override full, compact, or property-only cards.", {
						compact: "Compact",
						full: "Full",
						"property-only": "Property only",
					}),
					numberDefinition("maxInitialResultsPerCell", "Maximum initial results per cell", "Limits display only, not which notes match.", 1, 500),
					toggleDefinition("showContextNotes", "Show context notes", "Show linked context in compact result cards."),
				],
			},
			{
				type: "group",
				heading: "Note creation and linking",
				items: [
					textDefinition("creationLinkProperty", "Creation link property", "Frontmatter property used for new native links."),
					textDefinition("newNoteFolder", "New-note folder", "Optional existing folder. Empty follows Obsidian's new-note location."),
					toggleDefinition("openCreatedNote", "Open created note", "Open the standard note editor after successful creation."),
					toggleDefinition("confirmBeforeUnlink", "Confirm before unlink", "Require confirmation before removing native links."),
				],
			},
			{
				type: "group",
				heading: "Properties",
				items: [
					toggleDefinition("allowInlineBasicEdits", "Allow inline basic edits", "Edit unambiguous native values in matrix cells."),
					numberDefinition("propertyChangeDebounce", "Property change debounce", "Milliseconds before text-like edits are saved.", 0, 5000),
				],
			},
			{
				type: "group",
				heading: "Display and performance",
				items: [
					toggleDefinition("freezeFirstColumn", "Freeze first column", "Default for matrix documents without an override."),
					toggleDefinition("compactMarkdownPreviews", "Compact Markdown previews", "Render bounded previews for visible relation results."),
					toggleDefinition("deferredCellRendering", "Deferred cell rendering", "Resolve linked-note and relation cells near the viewport."),
					numberDefinition("indexUpdateBatchWindow", "Index update batch window", "Milliseconds used to coalesce metadata events.", 0, 2000),
					toggleDefinition("showPerformanceDiagnostics", "Show performance diagnostics", "Show local projection counts and timing below matrices."),
					toggleDefinition("saveExpansionLocally", "Save expansion locally", "Persist expansion by document path on this device."),
				],
			},
		];
	}

	override getControlValue(key: string): unknown {
		if (!isSettingKey(key)) {
			return undefined;
		}
		const value = this.plugin.settings[key];
		return Array.isArray(value) ? value.join("\n") : value;
	}

	override setControlValue(key: string, value: unknown): void {
		if (!isSettingKey(key)) {
			return;
		}
		if (LIST_SETTING_KEYS.has(key) && typeof value !== "string") {
			return;
		}
		const nextValue = LIST_SETTING_KEYS.has(key) && typeof value === "string" ? splitList(value) : value;
		const settings = normalizeSettings({ ...this.plugin.settings, [key]: nextValue });
		this.updateSettings(settings, REBUILD_SETTING_KEYS.has(key));
	}

	private updateSettings(settings: Parameters<HyperRelatePlugin["updateSettings"]>[0], rebuild = false): void {
		this.plugin.updateSettings(settings, rebuild);
	}
}
