import { describe, expect, it } from "vitest";
import { App } from "obsidian";
import type HyperRelatePlugin from "../main";
import type { HyperRelateSettings } from "../src/model";
import { HyperRelateSettingTab } from "../src/settings-tab";
import { DEFAULT_SETTINGS, normalizeSettings } from "../src/settings";

interface UpdateCall {
	settings: Partial<HyperRelateSettings>;
	rebuild: boolean;
}

const makeTab = () => {
	const updates: Array<UpdateCall> = [];
	const plugin: {
		settings: HyperRelateSettings;
		updateSettings: (settings: Partial<HyperRelateSettings>, rebuild?: boolean) => void;
	} = {
		settings: normalizeSettings(DEFAULT_SETTINGS),
		updateSettings: (settings, rebuild = false): void => {
			plugin.settings = { ...plugin.settings, ...settings };
			updates.push({ settings, rebuild });
		},
	};
	return {
		tab: new HyperRelateSettingTab(new App(), plugin as unknown as HyperRelatePlugin),
		updates,
	};
};

describe("HyperRelateSettingTab declarative settings", () => {
	it("exposes every setting to settings search in its existing group order", () => {
		const { tab } = makeTab();
		const definitions = tab.getSettingDefinitions();
		const items = definitions.flatMap((definition) =>
			"items" in definition ? definition.items ?? [] : [definition],
		);
		const keys = items.flatMap((definition) =>
			"control" in definition && definition.control ? [definition.control.key] : [],
		);
		expect(keys).toEqual(Object.keys(DEFAULT_SETTINGS));
	});

	it("converts list controls and requests graph rebuilds", () => {
		const { tab, updates } = makeTab();
		tab.setControlValue("includedFolders", "People\nProjects,People");
		expect(updates[0]?.settings.includedFolders).toEqual(["People", "Projects"]);
		expect(updates[0]?.rebuild).toBe(true);
		expect(tab.getControlValue("includedFolders")).toBe("People\nProjects");
	});

	it("routes ordinary toggles without rebuilding and ignores unknown controls", () => {
		const { tab, updates } = makeTab();
		tab.setControlValue("showIndexDiagnostics", true);
		expect(updates[0]?.settings.showIndexDiagnostics).toBe(true);
		expect(updates[0]?.rebuild).toBe(false);
		tab.setControlValue("unknown", true);
		expect(updates).toHaveLength(1);
		expect(tab.getControlValue("unknown")).toBeUndefined();
	});
});
