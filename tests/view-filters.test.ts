import { beforeEach, describe, expect, test, vi } from "vitest";
import { Menu, Platform, TFile, TFolder } from "obsidian";
import { ColumnExplorerView } from "../src/view";
import type ColumnExplorerPlugin from "../src/main";
import { BOOKMARKS_PATH, CALENDAR_PATH, DAY_PATH_PREFIX, RECENTS_PATH, dayKey } from "../src/pure";
import type { ColumnExplorerSettings } from "../src/settings";
import { FolderNavigationModal, VaultFileSearchModal } from "../src/search";
import { t } from "../src/i18n";
import { makeApp, makePlugin } from "./setup/app";
import { resetObservers } from "./setup/obsidian-dom";
import { makeVault } from "./setup/vault";

async function mountView(
	paths: string[],
	settings: Partial<ColumnExplorerSettings> = {},
	prepare?: (vault: ReturnType<typeof makeVault>) => void,
) {
	const vault = makeVault(paths);
	prepare?.(vault);
	const app = makeApp(vault);
	const plugin = makePlugin(app, {
		showRecents: false, showBookmarks: false, showCalendar: false, showStorage: false, showMostUsed: false,
		unreadBaseline: 100, ...settings,
	});
	const leaf = { getRoot: () => ({}) };
	const view = new ColumnExplorerView(leaf as never, plugin as unknown as ColumnExplorerPlugin);
	(view as unknown as { app: unknown }).app = app;
	document.body.appendChild(view.contentEl);
	await view.onOpen();
	return { view, app, vault, plugin };
}

function fileAt(vault: ReturnType<typeof makeVault>, path: string, ctime: number, mtime = ctime) {
	const file = vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile)) throw new Error(`not a file: ${path}`);
	file.stat = { ...file.stat, ctime, mtime };
	return file;
}

function addFile(vault: ReturnType<typeof makeVault>, path: string, ctime: number, mtime = ctime) {
	const slash = path.lastIndexOf("/");
	const parentPath = slash < 0 ? "/" : path.slice(0, slash);
	const parent = vault.getAbstractFileByPath(parentPath);
	if (!(parent instanceof TFolder)) throw new Error(`not a folder: ${parentPath}`);
	const name = path.slice(slash + 1);
	const dot = name.lastIndexOf(".");
	const file = new TFile();
	file.path = path;
	file.name = name;
	file.basename = dot > 0 ? name.slice(0, dot) : name;
	file.extension = dot > 0 ? name.slice(dot + 1) : "";
	file.stat = { ctime, mtime, size: 0 };
	file.parent = parent;
	parent.children.push(file);
	vault.index.set(path, file);
	return file;
}

function moveFile(vault: ReturnType<typeof makeVault>, oldPath: string, newPath: string) {
	const file = vault.getAbstractFileByPath(oldPath);
	if (!(file instanceof TFile) || !(file.parent instanceof TFolder)) throw new Error(`not a file: ${oldPath}`);
	const oldParent = file.parent;
	const slash = newPath.lastIndexOf("/");
	const newParentPath = slash < 0 ? "/" : newPath.slice(0, slash);
	const newParent = vault.getAbstractFileByPath(newParentPath);
	if (!(newParent instanceof TFolder)) throw new Error(`not a folder: ${newParentPath}`);
	oldParent.children.splice(oldParent.children.indexOf(file), 1);
	vault.index.delete(oldPath);
	file.path = newPath;
	file.name = newPath.slice(slash + 1);
	file.basename = file.name.slice(0, file.name.lastIndexOf("."));
	file.parent = newParent;
	newParent.children.push(file);
	vault.index.set(newPath, file);
	return file;
}

function removeFile(vault: ReturnType<typeof makeVault>, path: string) {
	const file = vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile) || !(file.parent instanceof TFolder)) throw new Error(`not a file: ${path}`);
	file.parent.children.splice(file.parent.children.indexOf(file), 1);
	vault.index.delete(path);
	return file;
}

function unreadCount(view: ColumnExplorerView, folderPath: string) {
	return view.contentEl.querySelector<HTMLElement>(
		`.column-explorer-item[data-path="${CSS.escape(folderPath)}"] .column-explorer-unread-count`,
	);
}

function stateFilterButton(view: ColumnExplorerView) {
	const button = view.contentEl.querySelector<HTMLButtonElement>('[data-action="search-options"]');
	if (!button) throw new Error("search options missing");
	return button;
}

type TestMenu = { items: { title: string | DocumentFragment; callback?: () => void }[] };

function chooseState(view: ColumnExplorerView, value: "all" | "new" | "modified" | "unread") {
	const title = t({ all: "filterAll", new: "filterNew", modified: "filterModified", unread: "filterUnread" }[value]);
	const shown = vi.spyOn(Menu.prototype, "showAtPosition");
	stateFilterButton(view).click();
	const menu = shown.mock.instances[shown.mock.instances.length - 1] as unknown as TestMenu | undefined;
	const item = menu?.items.find((candidate) => candidate.title === title);
	shown.mockRestore();
	if (!item?.callback) throw new Error(`state option missing: ${value}`);
	item.callback();
}

function visiblePaths(view: ColumnExplorerView, folderPath = "/") {
	const column = view.contentEl.querySelector<HTMLElement>(
		`.column-explorer-column[data-folder-path="${CSS.escape(folderPath)}"]`,
	);
	return Array.from(column?.querySelectorAll<HTMLElement>(".column-explorer-item[data-path]") ?? [])
		.map((item) => item.dataset.path ?? "");
}

function keydown(view: ColumnExplorerView, key: string) {
	view.columnsEl.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

beforeEach(() => {
	document.body.innerHTML = "";
	resetObservers();
	Platform.isMobile = false;
});

describe("state filter", () => {
	test("keeps advanced search actions in a compact menu", async () => {
		const { view } = await mountView(["folder/a.md"]);
		const input = view.contentEl.querySelector<HTMLInputElement>(".column-explorer-search")!;
		expect(input.placeholder).toBe(t("filterColumns"));
		expect(view.contentEl.querySelector<HTMLElement>(".column-explorer-filter-info")?.hidden).toBe(true);
		const options = stateFilterButton(view);
		expect(options.getAttribute("aria-label")).toBe(t("searchOptions"));
		input.value = "folder";
		const open = vi.spyOn(FolderNavigationModal.prototype, "open").mockImplementation(() => undefined);
		vi.spyOn(options, "getBoundingClientRect").mockReturnValue({ left: 24, bottom: 48, width: 30 } as DOMRect);
		const shown = vi.spyOn(Menu.prototype, "showAtPosition");
		options.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
		const menu = shown.mock.instances[shown.mock.instances.length - 1] as unknown as TestMenu | undefined;
		menu?.items.find((candidate) => candidate.title === t("goToFolder"))?.callback?.();

		expect(shown).toHaveBeenCalledWith({ x: 24, y: 48, width: 30 }, document);
		expect(open).toHaveBeenCalledOnce();
		const modal = open.mock.instances[0] as unknown as { query: string };
		expect(modal.query).toBe("folder");
		shown.mockRestore();
		open.mockRestore();
	});

	test("anchors search options to the mobile row button", async () => {
		Platform.isMobile = true;
		try {
			const { view } = await mountView(["a.md"]);
			view.toggleMobileSearch();
			const options = stateFilterButton(view);
			vi.spyOn(options, "getBoundingClientRect").mockReturnValue({ left: 12, bottom: 64, width: 44 } as DOMRect);
			const shown = vi.spyOn(Menu.prototype, "showAtPosition");

			options.click();

			expect(view.contentEl.querySelector<HTMLElement>(".column-explorer-search-row")?.style.display).toBe("");
			expect(shown).toHaveBeenCalledWith({ x: 12, y: 64, width: 44 }, document);
			shown.mockRestore();
		} finally {
			Platform.isMobile = false;
		}
	});

	test("offers vault search only when a non-empty query has no visible files", async () => {
		const { view, vault } = await mountView(["alpha.md", "folder/beta.md"]);
		const input = view.contentEl.querySelector<HTMLInputElement>(".column-explorer-search")!;
		const info = view.contentEl.querySelector<HTMLElement>(".column-explorer-filter-info")!;
		expect(info.hidden).toBe(true);

		input.value = "alpha";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		expect(info.hidden).toBe(true);

		input.value = "missing";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		expect(info.hidden).toBe(false);
		view.selectItem(vault.getAbstractFileByPath("folder") as TFolder, 0, new MouseEvent("click"));
		expect(input.value).toBe("missing");
		expect(info.hidden).toBe(false);
		const search = info.querySelector<HTMLButtonElement>("button");
		expect(search?.textContent).toBe(t("searchVault"));
		const open = vi.spyOn(VaultFileSearchModal.prototype, "open").mockImplementation(() => undefined);
		search?.click();
		expect(open).toHaveBeenCalledOnce();
		expect((open.mock.instances[0] as unknown as { query: string }).query).toBe("missing");
		open.mockRestore();

		search?.focus();
		search?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		expect(input.value).toBe("");
		expect(info.hidden).toBe(true);
		expect(document.activeElement).toBe(view.columnsEl);
	});

	test("does not offer vault search when a matching file is beyond the mounted chunk", async () => {
		const folders = Array.from({ length: 301 }, (_, index) => `big/folder-${String(index).padStart(3, "0")}/`);
		const { view } = await mountView(["root-match.md", ...folders, "big/deep-match.md"], { lockedColumnCount: 1 });
		view.selection = ["big"];
		view.render();
		const input = view.contentEl.querySelector<HTMLInputElement>(".column-explorer-search")!;
		const info = view.contentEl.querySelector<HTMLElement>(".column-explorer-filter-info")!;

		input.value = "deep-match";
		input.dispatchEvent(new Event("input", { bubbles: true }));

		expect(view.columnsEl.querySelector('.column-explorer-item[data-path="big/deep-match.md"]')).toBeNull();
		expect(view.columnsEl.querySelector(".column-explorer-load-more")).not.toBeNull();
		expect(info.hidden).toBe(true);

		input.value = "root-match";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		expect(info.hidden).toBe(false);
	});

	test("checks recents and favorites in a single virtual column", async () => {
		const { view } = await mountView(["recent.md", "favorite.md"], {
			lockedColumnCount: 1,
			showRecents: true,
			recentFiles: ["recent.md"],
			showFavorites: true,
			favorites: ["favorite.md"],
		});
		const input = view.contentEl.querySelector<HTMLInputElement>(".column-explorer-search")!;
		const info = view.contentEl.querySelector<HTMLElement>(".column-explorer-filter-info")!;

		view.selection = [RECENTS_PATH];
		view.render();
		input.value = "recent";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		expect(info.hidden).toBe(true);

		view.selection = [BOOKMARKS_PATH];
		view.render();
		input.value = "favorite";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		expect(info.hidden).toBe(true);

		input.value = "missing";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		expect(info.hidden).toBe(false);
	});

	test("defaults to all and combines file state with the name filter while folders stay navigable", async () => {
		const { view, vault } = await mountView([
			"folder/inside.md", "new-match.md", "new-other.md", "modified-match.md", "seen-match.md",
		], { seenAt: { "modified-match.md": 1000, "seen-match.md": 5000 } });
		fileAt(vault, "new-match.md", 200);
		fileAt(vault, "new-other.md", 300);
		fileAt(vault, "modified-match.md", 50, 4001);
		fileAt(vault, "seen-match.md", 50, 5000);
		view.render();

		expect(stateFilterButton(view).dataset.stateFilter).toBe("all");
		chooseState(view, "unread");
		expect(visiblePaths(view)).toEqual(expect.arrayContaining(["folder", "new-match.md", "new-other.md", "modified-match.md"]));
		expect(visiblePaths(view)).not.toContain("seen-match.md");

		const input = view.contentEl.querySelector<HTMLInputElement>(".column-explorer-search")!;
		input.value = "match";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		expect(visiblePaths(view)).toEqual(expect.arrayContaining(["folder", "new-match.md", "modified-match.md"]));
		expect(visiblePaths(view)).not.toContain("new-other.md");
		expect(view.contentEl.querySelector<HTMLElement>(".column-explorer-filter-info")?.hidden).toBe(true);
		expect(stateFilterButton(view).classList.contains("is-active")).toBe(true);
		expect(view.getState()).not.toHaveProperty("stateFilter");
	});

	test("clear and Escape reset both filters after clearing multi-selection", async () => {
		const { view, vault } = await mountView(["new.md", "seen.md"], { seenAt: { "seen.md": 5000 } });
		fileAt(vault, "new.md", 200);
		fileAt(vault, "seen.md", 50, 5000);
		view.render();
		chooseState(view, "new");
		const input = view.contentEl.querySelector<HTMLInputElement>(".column-explorer-search")!;
		input.value = "new";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		view.toggleMulti(vault.getAbstractFileByPath("new.md")!, 0);

		keydown(view, "Escape");
		expect(view.multiSel.size).toBe(0);
		expect(view.hasFilter()).toBe(true);
		keydown(view, "Escape");
		expect(view.hasFilter()).toBe(false);
		expect(input.value).toBe("");
		expect(stateFilterButton(view).dataset.stateFilter).toBe("all");

		chooseState(view, "new");
		input.value = "new";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		view.contentEl.querySelector<HTMLButtonElement>(".column-explorer-clear-filter")?.click();
		expect(view.hasFilter()).toBe(false);
		expect(input.value).toBe("");
		expect(stateFilterButton(view).dataset.stateFilter).toBe("all");
	});

	test("Escape from search options clears multi-selection before both filters", async () => {
		const { view, vault } = await mountView(["new.md"], { unreadBaseline: 100 });
		const fresh = fileAt(vault, "new.md", 200);
		view.render();
		chooseState(view, "new");
		view.toggleMulti(fresh, 0);
		const button = stateFilterButton(view);
		button.focus();

		button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		expect(view.multiSel.size).toBe(0);
		expect(button.dataset.stateFilter).toBe("new");
		expect(view.hasFilter()).toBe(true);

		button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		expect(view.hasFilter()).toBe(false);
		expect(stateFilterButton(view).dataset.stateFilter).toBe("all");
		expect(document.activeElement).toBe(view.columnsEl);
	});

	test("keyboard navigation and Quick Look use the state-filtered order", async () => {
		const { view, vault } = await mountView(["new-a.md", "seen.md", "new-b.md"], {
			seenAt: { "seen.md": 5000 }, sortMode: "name-asc",
		});
		const a = fileAt(vault, "new-a.md", 200);
		fileAt(vault, "seen.md", 50, 5000);
		fileAt(vault, "new-b.md", 300);
		view.selection = ["new-a.md"];
		view.render();
		chooseState(view, "new");

		expect(view.quickLookFiles(a).map((file) => file.path)).toEqual(["new-a.md", "new-b.md"]);
		keydown(view, "ArrowDown");
		expect(view.selection).toEqual(["new-b.md"]);
	});

	test("applies the same state predicate to recents, Quick access and a calendar day", async () => {
		const now = Date.now();
		const day = dayKey(now);
		const { view, vault } = await mountView(["new.md", "seen.md"], {
			unreadBaseline: now - 1000,
			seenAt: { "seen.md": now + 5000 },
			showRecents: true,
			recentFiles: ["new.md", "seen.md"],
			showFavorites: true,
			favorites: ["new.md", "seen.md"],
			showBookmarks: false,
			showCalendar: true,
		});
		fileAt(vault, "new.md", now, now);
		fileAt(vault, "seen.md", now, now + 5000);
		view.render();
		chooseState(view, "new");

		view.selection = [RECENTS_PATH]; view.render();
		expect(visiblePaths(view, RECENTS_PATH)).toEqual(["new.md"]);
		view.selection = [BOOKMARKS_PATH]; view.render();
		expect(visiblePaths(view, BOOKMARKS_PATH)).toEqual(["new.md"]);
		view.selection = [CALENDAR_PATH, DAY_PATH_PREFIX + day]; view.render();
		expect(visiblePaths(view, DAY_PATH_PREFIX + day)).toEqual(["new.md"]);
	});

	test("read and modify events update filtered lists and remove stale preview and multi-selection", async () => {
		const { view, app, vault, plugin } = await mountView(["new.md", "modified.md"], {
			seenAt: { "modified.md": 1000 }, showPreview: true,
		});
		const fresh = fileAt(vault, "new.md", 200);
		const modified = fileAt(vault, "modified.md", 50, 1000);
		view.selection = [fresh.path];
		view.render();
		chooseState(view, "new");
		view.toggleMulti(fresh, 0);

		plugin.settings.seenAt = { ...plugin.settings.seenAt, [fresh.path]: 5000 };
		view.updateUnreadMarker(fresh.path);
		expect(visiblePaths(view)).not.toContain(fresh.path);
		expect(view.selection).toEqual([]);
		expect(view.multiSel.size).toBe(0);
		expect(view.contentEl.querySelector(".column-explorer-preview")).toBeNull();

		chooseState(view, "modified");
		modified.stat = { ...modified.stat, mtime: 4001 };
		app.vault.trigger("modify", modified);
		expect(visiblePaths(view)).toContain(modified.path);
	});

	test("updates a closed folder count after create, repeated edits, and read", async () => {
		const { view, app, vault, plugin } = await mountView(["closed/"]);
		expect(unreadCount(view, "closed")).toBeNull();

		const fresh = addFile(vault, "closed/new.md", 200);
		app.vault.trigger("create", fresh);
		expect(unreadCount(view, "closed")?.textContent).toBe("1");

		fresh.stat = { ...fresh.stat, mtime: 300 };
		view.updateUnreadMarker(fresh.path);
		fresh.stat = { ...fresh.stat, mtime: 400 };
		view.updateUnreadMarker(fresh.path);
		expect(unreadCount(view, "closed")?.textContent).toBe("1");

		plugin.settings.seenAt = { ...plugin.settings.seenAt, [fresh.path]: 500 };
		view.updateUnreadMarker(fresh.path);
		expect(unreadCount(view, "closed")).toBeNull();

		fresh.stat = { ...fresh.stat, mtime: 3000 };
		view.updateUnreadMarker(fresh.path);
		expect(unreadCount(view, "closed")?.textContent).toBe("1");
	});

	test("moves and deletes unread counts between closed folders", async () => {
		const { view, app, vault } = await mountView(["left/new.md", "right/"], {}, (mountedVault) => {
			fileAt(mountedVault, "left/new.md", 200);
		});
		expect(unreadCount(view, "left")?.textContent).toBe("1");
		expect(unreadCount(view, "right")).toBeNull();

		const moved = moveFile(vault, "left/new.md", "right/new.md");
		app.vault.trigger("rename", moved, "left/new.md");
		expect(unreadCount(view, "left")).toBeNull();
		expect(unreadCount(view, "right")?.textContent).toBe("1");

		const removed = removeFile(vault, "right/new.md");
		app.vault.trigger("delete", removed);
		expect(unreadCount(view, "right")).toBeNull();
	});

	test("folder count ignores UI filters and excluded files, and follows the marker setting", async () => {
		const { view, plugin } = await mountView([
			"notes/new-match.md", "notes/new-other.md", "notes/ignored.tmp",
		], { excludePatterns: "*.tmp" }, (mountedVault) => {
			fileAt(mountedVault, "notes/new-match.md", 200);
			fileAt(mountedVault, "notes/new-other.md", 300);
			fileAt(mountedVault, "notes/ignored.tmp", 400);
		});
		expect(unreadCount(view, "notes")?.textContent).toBe("2");

		chooseState(view, "new");
		const input = view.contentEl.querySelector<HTMLInputElement>(".column-explorer-search")!;
		input.value = "match";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		expect(unreadCount(view, "notes")?.textContent).toBe("2");

		plugin.settings.showUnreadMarkers = false;
		view.render();
		expect(unreadCount(view, "notes")).toBeNull();
		plugin.settings.showUnreadMarkers = true;
		view.render();
		expect(unreadCount(view, "notes")?.textContent).toBe("2");
	});
});
