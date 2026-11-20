/**
 * Трекинг визитов тепловой карты на уровне плагина: засев на первом запуске,
 * зачёт папки при открытии файла, окно дедупа, выключенная фича, rename/delete.
 */
import { describe, expect, test } from "vitest";
import { TFile } from "obsidian";
import ColumnExplorerPlugin from "../src/main";
import { ColumnExplorerSettings } from "../src/settings";
import { makeVault } from "./setup/vault";
import { makeApp } from "./setup/app";

async function loadPlugin(data: Partial<ColumnExplorerSettings> | null, paths: string[]) {
	const vault = makeVault(paths);
	const app = makeApp(vault);
	Object.assign(app.workspace, {
		getLastOpenFiles: () => ["Projects/x.md", "Projects/y.md"],
		getLeavesOfType: () => [],
		getLeftLeaf: () => null,
		revealLeaf: () => Promise.resolve(),
		onLayoutReady: () => { /* no-op */ },
	});
	const PluginCtor = ColumnExplorerPlugin as unknown as new () => ColumnExplorerPlugin;
	const plugin = new PluginCtor();
	(plugin as unknown as { app: unknown }).app = app;
	(plugin as unknown as { loadDataResult: unknown }).loadDataResult = data;
	await plugin.onload();
	return { plugin, app, vault };
}

const PATHS = ["Projects/x.md", "Projects/y.md", "Projects/Sub/z.md", "root.md"];

describe("usage tracking", () => {
	test("first run seeds folders of recent files", async () => {
		const { plugin } = await loadPlugin(null, PATHS);
		expect(Object.keys(plugin.settings.usageStats)).toEqual(["Projects"]);
	});

	test("an existing (even empty) statistic is not reseeded", async () => {
		const { plugin } = await loadPlugin({ usageStats: {} }, PATHS);
		expect(plugin.settings.usageStats).toEqual({});
	});

	test("opening a file counts a visit to its folder once per window", async () => {
		const { plugin, app, vault } = await loadPlugin({ usageStats: {} }, PATHS);
		const file = vault.getAbstractFileByPath("Projects/Sub/z.md") as TFile;

		app.workspace.trigger("file-open", file);
		app.workspace.trigger("file-open", file);

		expect(plugin.settings.usageStats["Projects/Sub"].s).toBe(1);
	});

	test("files in the vault root are not counted", async () => {
		const { plugin, app, vault } = await loadPlugin({ usageStats: {} }, PATHS);
		app.workspace.trigger("file-open", vault.getAbstractFileByPath("root.md") as TFile);
		expect(plugin.settings.usageStats).toEqual({});
	});

	test("a disabled feature records nothing", async () => {
		const { plugin, app, vault } = await loadPlugin({ usageStats: {}, showMostUsed: false }, PATHS);
		app.workspace.trigger("file-open", vault.getAbstractFileByPath("Projects/x.md") as TFile);
		expect(plugin.settings.usageStats).toEqual({});
	});

	test("rename and delete keep the statistic in sync", async () => {
		const { plugin, app, vault } = await loadPlugin(
			{ usageStats: { "Projects/Sub": { s: 3, t: 1000 }, Projects: { s: 1, t: 1000 } } }, PATHS,
		);
		const renamed = vault.rename("Projects", "Work");
		app.vault.trigger("rename", renamed, "Projects");
		expect(Object.keys(plugin.settings.usageStats).sort()).toEqual(["Work", "Work/Sub"]);

		app.vault.trigger("delete", vault.getAbstractFileByPath("Work/Sub"));
		expect(Object.keys(plugin.settings.usageStats)).toEqual(["Work"]);
	});
});
