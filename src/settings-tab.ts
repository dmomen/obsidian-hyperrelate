import { App, PluginSettingTab, Setting } from "obsidian";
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

	override display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl).setName("Index scope").setHeading();
		this.addList(
			"Included folders",
			"One folder per line. Empty indexes the whole vault.",
			this.plugin.settings.includedFolders,
			(value) => this.updateSettings({ includedFolders: value }, true),
		);
		this.addList(
			"Excluded folders",
			"Excluded folders take precedence over included folders.",
			this.plugin.settings.excludedFolders,
			(value) => this.updateSettings({ excludedFolders: value }, true),
		);
		this.addToggle(
			"Index on workspace ready",
			"Wait for Obsidian layout and initial metadata before indexing.",
			this.plugin.settings.indexOnWorkspaceReady,
			(value) => this.updateSettings({ indexOnWorkspaceReady: value }, true),
		);
		this.addToggle(
			"Show index diagnostics",
			"Show local note, link, and timing counts in the status bar.",
			this.plugin.settings.showIndexDiagnostics,
			(value) => this.updateSettings({ showIndexDiagnostics: value }),
		);

		new Setting(containerEl).setName("Link selection").setHeading();
		this.addToggle("Include body links", "Index native links in note bodies.", this.plugin.settings.includeBodyLinks, (value) => this.updateSettings({ includeBodyLinks: value }, true));
		this.addToggle("Include frontmatter links", "Index native links in YAML frontmatter.", this.plugin.settings.includeFrontmatterLinks, (value) => this.updateSettings({ includeFrontmatterLinks: value }, true));
		this.addToggle("Include embeds", "Treat embeds of Markdown notes as outgoing links.", this.plugin.settings.includeEmbeds, (value) => this.updateSettings({ includeEmbeds: value }, true));
		this.addList(
			"Included frontmatter properties",
			"Empty includes all link-valued properties.",
			this.plugin.settings.includedFrontmatterProperties,
			(value) => this.updateSettings({ includedFrontmatterProperties: value }, true),
		);
		this.addList(
			"Excluded frontmatter properties",
			"Exclusion wins over inclusion.",
			this.plugin.settings.excludedFrontmatterProperties,
			(value) => this.updateSettings({ excludedFrontmatterProperties: value }, true),
		);
		this.addToggle("Frontmatter before body", "Use frontmatter link order before body link order.", this.plugin.settings.frontmatterBeforeBody, (value) => this.updateSettings({ frontmatterBeforeBody: value }, true));
		this.addToggle("Include direct self-links", "Keep self-links in relation evaluation.", this.plugin.settings.includeDirectSelfLinks, (value) => this.updateSettings({ includeDirectSelfLinks: value }, true));

		new Setting(containerEl).setName("Hierarchy").setHeading();
		this.addNumber("Maximum hierarchy depth", "Limits nested folder expansion.", this.plugin.settings.maxHierarchyDepth, 1, 256, (value) => this.updateSettings({ maxHierarchyDepth: value }));

		new Setting(containerEl).setName("Relations").setHeading();
		new Setting(containerEl).setName("Default direction").addDropdown((dropdown) => {
			dropdown.addOption("undirected", "Undirected")
				.addOption("directed", "Directed")
				.setValue(this.plugin.settings.defaultDirection)
				.onChange((value) => {
					if (value === "directed" || value === "undirected") {
						this.updateSettings({ defaultDirection: value });
					}
				});
		});
		new Setting(containerEl).setName("Default match").addDropdown((dropdown) => {
			dropdown.addOption("contains", "Containment")
				.addOption("exact", "Exact")
				.setValue(this.plugin.settings.defaultMatch)
				.onChange((value) => {
					if (value === "contains" || value === "exact") {
						this.updateSettings({ defaultMatch: value });
					}
				});
		});
		new Setting(containerEl).setName("Default result display").setDesc("Relation documents can override full, compact, or property-only cards.").addDropdown((dropdown) => {
			dropdown.addOption("compact", "Compact")
				.addOption("full", "Full")
				.addOption("property-only", "Property only")
				.setValue(this.plugin.settings.defaultResultDisplay)
				.onChange((value) => {
					if (value === "full" || value === "compact" || value === "property-only") {
						this.updateSettings({ defaultResultDisplay: value });
					}
				});
		});
		this.addNumber("Maximum initial results per cell", "Limits display only, not which notes match.", this.plugin.settings.maxInitialResultsPerCell, 1, 500, (value) => this.updateSettings({ maxInitialResultsPerCell: value }));
		this.addToggle("Show context notes", "Show linked context in compact result cards.", this.plugin.settings.showContextNotes, (value) => this.updateSettings({ showContextNotes: value }));

		new Setting(containerEl).setName("Note creation and linking").setHeading();
		new Setting(containerEl).setName("Creation link property").setDesc("Frontmatter property used for new native links.").addText((text) => {
			text.setValue(this.plugin.settings.creationLinkProperty).onChange((value) => {
				this.updateSettings({ creationLinkProperty: value.trim() || "related" });
			});
		});
		new Setting(containerEl).setName("New-note folder").setDesc("Optional existing folder. Empty follows Obsidian's new-note location.").addText((text) => {
			text.setValue(this.plugin.settings.newNoteFolder).onChange((value) => {
				this.updateSettings({ newNoteFolder: value.trim() });
			});
		});
		this.addToggle("Open created note", "Open the standard note editor after successful creation.", this.plugin.settings.openCreatedNote, (value) => this.updateSettings({ openCreatedNote: value }));
		this.addToggle("Confirm before unlink", "Require confirmation before removing native links.", this.plugin.settings.confirmBeforeUnlink, (value) => this.updateSettings({ confirmBeforeUnlink: value }));

		new Setting(containerEl).setName("Properties").setHeading();
		this.addToggle("Allow inline basic edits", "Edit unambiguous native values in matrix cells.", this.plugin.settings.allowInlineBasicEdits, (value) => this.updateSettings({ allowInlineBasicEdits: value }));
		this.addNumber("Property change debounce", "Milliseconds before text-like edits are saved.", this.plugin.settings.propertyChangeDebounce, 0, 5000, (value) => this.updateSettings({ propertyChangeDebounce: value }));

		new Setting(containerEl).setName("Display and performance").setHeading();
		this.addToggle("Freeze first column", "Default for matrix documents without an override.", this.plugin.settings.freezeFirstColumn, (value) => this.updateSettings({ freezeFirstColumn: value }));
		this.addToggle("Compact Markdown previews", "Render bounded previews for visible relation results.", this.plugin.settings.compactMarkdownPreviews, (value) => this.updateSettings({ compactMarkdownPreviews: value }));
		this.addToggle("Deferred cell rendering", "Resolve linked-note and relation cells near the viewport.", this.plugin.settings.deferredCellRendering, (value) => this.updateSettings({ deferredCellRendering: value }));
		this.addNumber("Index update batch window", "Milliseconds used to coalesce metadata events.", this.plugin.settings.indexUpdateBatchWindow, 0, 2000, (value) => this.updateSettings({ indexUpdateBatchWindow: value }));
		this.addToggle("Show performance diagnostics", "Show local projection counts and timing below matrices.", this.plugin.settings.showPerformanceDiagnostics, (value) => this.updateSettings({ showPerformanceDiagnostics: value }));
		this.addToggle("Save expansion locally", "Persist expansion by document path on this device.", this.plugin.settings.saveExpansionLocally, (value) => this.updateSettings({ saveExpansionLocally: value }));
	}

	private updateSettings(settings: Parameters<HyperRelatePlugin["updateSettings"]>[0], rebuild = false): void {
		this.plugin.updateSettings(settings, rebuild);
	}

	private addToggle(name: string, description: string, value: boolean, onChange: (value: boolean) => void): void {
		new Setting(this.containerEl).setName(name).setDesc(description).addToggle((toggle) => {
			toggle.setValue(value).onChange(onChange);
		});
	}

	private addList(name: string, description: string, value: Array<string>, onChange: (value: Array<string>) => void): void {
		new Setting(this.containerEl).setName(name).setDesc(description).addTextArea((text) => {
			text.setValue(value.join("\n")).onChange((source) => onChange(splitList(source)));
		});
	}

	private addNumber(name: string, description: string, value: number, minimum: number, maximum: number, onChange: (value: number) => void): void {
		new Setting(this.containerEl).setName(name).setDesc(description).addText((text) => {
			text.setValue(String(value)).onChange((source) => {
				const next = Number(source);
				if (Number.isFinite(next) && next >= minimum && next <= maximum) {
					onChange(Math.round(next));
				}
			});
		});
	}
}
