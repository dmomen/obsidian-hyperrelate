import { App, PluginSettingTab, Setting } from "obsidian";
import type HyperRelatePlugin from "../main";
import { splitList } from "./settings";

export class HyperRelateSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: HyperRelatePlugin) {
		super(app, plugin);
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
