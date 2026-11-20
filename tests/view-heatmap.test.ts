/**
 * Колонка «Часто посещаемые»: строка в корне, группы и плитки, цвет по
 * теплу, шаг внутрь по клику, Escape наружу, переход в обычные колонки и
 * зачёт остановки навигации.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ColumnExplorerView, NAV_VISIT_DWELL_MS } from "../src/view";
import type ColumnExplorerPlugin from "../src/main";
import { HEATMAP_PATH } from "../src/pure";
import { ColumnExplorerSettings } from "../src/settings";
import { makeVault } from "./setup/vault";
import { makeApp, makePlugin } from "./setup/app";
import { resetObservers } from "./setup/obsidian-dom";

const NOW = Date.now();
const PATHS = [
	"Projects/Plugins/ce/a.md", "Projects/Plugins/other/b.md", "Projects/Games/c.md",
	"Daily/2026/d.md", "Inbox/e.md", "root.md",
];

async function mountView(settings: Partial<ColumnExplorerSettings> = {}) {
	const vault = makeVault(PATHS);
	const app = makeApp(vault);
	const plugin = makePlugin(app, {
		showRecents: false, showBookmarks: false, showCalendar: false, showStorage: false,
		usageStats: {
			"Projects/Plugins/ce": { s: 20, t: NOW },
			"Daily/2026": { s: 3, t: NOW },
		},
		...settings,
	}) as ReturnType<typeof makePlugin> & { recordFolderVisit?: (p: string) => void };
	const view = new ColumnExplorerView({ getRoot: () => ({}) } as never, plugin as unknown as ColumnExplorerPlugin);
	(view as unknown as { app: unknown }).app = app;
	document.body.appendChild(view.contentEl);
	await view.onOpen();
	return { view, app, vault, plugin };
}

const q = (view: ColumnExplorerView, sel: string) => view.contentEl.querySelector<HTMLElement>(sel);
const qa = (view: ColumnExplorerView, sel: string) => Array.from(view.contentEl.querySelectorAll<HTMLElement>(sel));
const groupPaths = (view: ColumnExplorerView) => qa(view, ".ce-heat-group-header").map((e) => e.dataset.path);
const tile = (view: ColumnExplorerView, path: string) => q(view, `.ce-heat-tile[data-path="${path}"]`);

beforeEach(() => {
	document.body.innerHTML = "";
	resetObservers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("heatmap row", () => {
	test("appears among the tools and opens the column", async () => {
		const { view } = await mountView();
		const row = q(view, `.column-explorer-special[data-path="${HEATMAP_PATH}"]`);
		expect(row).not.toBeNull();

		view.selectSpecial(HEATMAP_PATH);
		expect(q(view, ".column-explorer-heatmap-column")).not.toBeNull();
	});

	test("is hidden when the feature is off", async () => {
		const { view } = await mountView({ showMostUsed: false });
		expect(q(view, `.column-explorer-special[data-path="${HEATMAP_PATH}"]`)).toBeNull();
		view.selectSpecial(HEATMAP_PATH);
		expect(q(view, ".column-explorer-heatmap-column")).toBeNull();
	});
});

describe("heatmap layout", () => {
	test("root folders are group headers sorted by heat, their subfolders are tiles", async () => {
		const { view } = await mountView();
		view.selectSpecial(HEATMAP_PATH);

		expect(groupPaths(view)).toEqual(["Projects", "Daily", "Inbox"]);
		expect(tile(view, "Projects/Plugins")?.classList.contains("ce-heat-5")).toBe(true);
		expect(tile(view, "Projects/Games")?.classList.contains("ce-heat-0")).toBe(true);
		expect(tile(view, "Daily/2026")).not.toBeNull();
		// Корневые папки плитками не бывают
		expect(tile(view, "Projects")).toBeNull();
	});

	test("an empty statistic shows the hint and a cold map", async () => {
		const { view } = await mountView({ usageStats: {} });
		view.selectSpecial(HEATMAP_PATH);
		expect(q(view, ".ce-heat-hint")).not.toBeNull();
		expect(qa(view, ".ce-heat-tile").every((t) => t.classList.contains("ce-heat-0"))).toBe(true);
	});

	test("the tooltip names the path and the visit count", async () => {
		const { view } = await mountView();
		view.selectSpecial(HEATMAP_PATH);
		expect(tile(view, "Projects/Plugins")?.getAttribute("aria-label")).toContain("Projects/Plugins - 20");
	});
});

describe("heatmap navigation", () => {
	test("clicking a tile with subfolders steps inside, Back returns", async () => {
		const { view } = await mountView();
		view.selectSpecial(HEATMAP_PATH);

		tile(view, "Projects/Plugins")?.click();
		expect(view.heatmapFocus).toBe("Projects/Plugins");
		expect(groupPaths(view)).toEqual(["Projects/Plugins/ce", "Projects/Plugins/other"]);

		q(view, ".ce-heat-back")?.click();
		expect(view.heatmapFocus).toBe("Projects");
		q(view, ".ce-heat-back")?.click();
		expect(view.heatmapFocus).toBe("");
	});

	test("Escape steps out one level", async () => {
		const { view } = await mountView();
		view.selectSpecial(HEATMAP_PATH);
		view.setHeatmapFocus("Projects/Plugins");

		q(view, ".column-explorer-columns")
			?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		expect(view.heatmapFocus).toBe("Projects");
	});

	test("a folder without subfolders opens in the regular columns", async () => {
		const { view } = await mountView();
		view.selectSpecial(HEATMAP_PATH);

		tile(view, "Projects/Games")?.click();
		expect(view.selection).toEqual(["Projects", "Projects/Games"]);
		expect(q(view, ".column-explorer-heatmap-column")).toBeNull();
	});

	test("the reveal button opens the focused folder in columns", async () => {
		const { view } = await mountView();
		view.selectSpecial(HEATMAP_PATH);
		view.setHeatmapFocus("Projects/Plugins");

		q(view, ".ce-heat-reveal")?.click();
		expect(view.selection).toEqual(["Projects", "Projects/Plugins"]);
	});

	test("reopening the row starts from the vault root", async () => {
		const { view } = await mountView();
		view.selectSpecial(HEATMAP_PATH);
		view.setHeatmapFocus("Projects/Plugins");
		view.revealFile(view.app.vault.getAbstractFileByPath("Inbox"));

		view.selectSpecial(HEATMAP_PATH);
		expect(view.heatmapFocus).toBe("");
	});

	test("a vanished focus folder falls back to the root", async () => {
		const { view } = await mountView();
		view.heatmapFocus = "Gone/Away";
		view.selectSpecial(HEATMAP_PATH);
		expect(groupPaths(view)).toEqual(["Projects", "Daily", "Inbox"]);
	});
});

describe("navigation dwell", () => {
	test("a folder you stay in is counted, a folder you pass through is not", async () => {
		vi.useFakeTimers();
		const { view, plugin } = await mountView();
		const visits: string[] = [];
		plugin.recordFolderVisit = (p) => visits.push(p);

		view.revealFile(view.app.vault.getAbstractFileByPath("Projects"));
		vi.advanceTimersByTime(NAV_VISIT_DWELL_MS / 2);
		view.revealFile(view.app.vault.getAbstractFileByPath("Projects/Plugins"));
		vi.advanceTimersByTime(NAV_VISIT_DWELL_MS + 10);

		expect(visits).toEqual(["Projects/Plugins"]);
	});

	test("nothing is scheduled while the feature is off", async () => {
		vi.useFakeTimers();
		const { view, plugin } = await mountView({ showMostUsed: false });
		const visits: string[] = [];
		plugin.recordFolderVisit = (p) => visits.push(p);

		view.revealFile(view.app.vault.getAbstractFileByPath("Projects"));
		vi.advanceTimersByTime(NAV_VISIT_DWELL_MS + 10);
		expect(visits).toEqual([]);
	});
});
