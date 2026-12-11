import { beforeEach, describe, expect, test, vi } from "vitest";
import { TFile, TFolder } from "obsidian";
import { disconnectListObservers, refreshUnreadMarker, renderColumn, renderColumnList } from "../src/column";
import { CALENDAR_PATH, RECENTS_PATH } from "../src/pure";
import { t } from "../src/i18n";
import { makeVault } from "./setup/vault";
import { makeView } from "./setup/view";
import { observerRegistry, resetObservers, triggerIntersection } from "./setup/obsidian-dom";
import { VaultFileSearchModal } from "../src/search";

/** Корневой контейнер, куда рендерятся колонки — новый на каждый тест. */
function container(): HTMLElement {
	const el = document.createElement("div");
	document.body.appendChild(el);
	return el;
}

function folderOf(vault: ReturnType<typeof makeVault>, path: string): TFolder {
	const f = vault.getAbstractFileByPath(path);
	if (!(f instanceof TFolder)) throw new Error(`not a folder: ${path}`);
	return f;
}

function titles(list: HTMLElement): string[] {
	return Array.from(list.querySelectorAll(".column-explorer-item-title")).map((el) => el.textContent ?? "");
}

beforeEach(() => {
	document.body.innerHTML = "";
	resetObservers();
});

describe("renderColumnList", () => {
	test("renders one item per visible child, folders before files", () => {
		// Arrange
		const vault = makeVault(["notes/a.md", "notes/zsub/", "notes/b.md"]);
		const view = makeView(vault);
		const list = container();

		// Act
		renderColumnList(view, list, folderOf(vault, "notes"), 0);

		// Assert
		expect(titles(list)).toEqual(["zsub", "a", "b"]);
	});

	test("shows empty placeholder when folder has no children", () => {
		const vault = makeVault(["empty/"]);
		const list = container();

		renderColumnList(makeView(vault), list, folderOf(vault, "empty"), 0);

		expect(list.querySelector(".column-explorer-empty")).not.toBeNull();
		expect(list.querySelectorAll(".column-explorer-item")).toHaveLength(0);
	});

	test("marks selected item and its ancestors", () => {
		const vault = makeVault(["notes/sub/deep.md"]);
		const view = makeView(vault, { selection: ["notes", "notes/sub", "notes/sub/deep.md"] });
		const list = container();

		renderColumnList(view, list, vault.getRoot(), 0);

		const item = list.querySelector(".column-explorer-item");
		expect(item?.classList.contains("is-selected")).toBe(true);
		// Выделение продолжается глубже — предок цепочки, а не конечный выбор
		expect(item?.classList.contains("is-ancestor")).toBe(true);
		expect(item?.getAttribute("aria-selected")).toBe("true");
	});

	test("writes child count into the column header", () => {
		const vault = makeVault(["notes/a.md", "notes/b.md", "notes/c.md"]);
		const parent = container();

		renderColumn(makeView(vault), parent, folderOf(vault, "notes"), 0);

		expect(parent.querySelector(".column-explorer-column-count")?.textContent).toBe("3");
	});

	test("renders each item with its path in a data attribute", () => {
		const vault = makeVault(["notes/a.md"]);
		const list = container();

		renderColumnList(makeView(vault), list, folderOf(vault, "notes"), 0);

		expect(list.querySelector<HTMLElement>(".column-explorer-item")?.dataset.path).toBe("notes/a.md");
	});
});

describe("column sort button", () => {
	test("shows the effective global sort and marks it as inherited", () => {
		const vault = makeVault(["notes/a.md"]);
		const parent = container();

		renderColumn(makeView(vault, { settings: { sortMode: "mtime-desc" } }), parent, folderOf(vault, "notes"), 0);

		const button = parent.querySelector<HTMLButtonElement>(".column-explorer-sort-button");
		const description = t("sortInherited", { sort: t("sortMtimeDesc") });
		expect(button?.querySelector(".column-explorer-sort-label")?.textContent).toBe(`${t("modified")} ↓`);
		expect(button?.getAttribute("aria-label")).toBe(description);
		expect(button?.getAttribute("aria-haspopup")).toBe("menu");
		expect(button?.hasAttribute("title")).toBe(false);
		expect(button?.type).toBe("button");
	});

	test("shows a per-folder override and its direction", () => {
		const vault = makeVault(["notes/a.md"]);
		const parent = container();

		renderColumn(makeView(vault, {
			settings: { sortMode: "mtime-desc", columnSortModes: { notes: "name-asc" } },
		}), parent, folderOf(vault, "notes"), 0);

		const button = parent.querySelector<HTMLButtonElement>(".column-explorer-sort-button");
		expect(button?.querySelector(".column-explorer-sort-label")?.textContent).toBe(`${t("sortFieldName")} ↑`);
		expect(button?.getAttribute("aria-label")).toBe(t("sortFolder", { sort: t("sortNameAsc") }));
	});
});

describe("special items", () => {
	const specials = (path: string) => (path === RECENTS_PATH || path === CALENDAR_PATH ? path : null);

	test("appear only in the root column", () => {
		const vault = makeVault(["notes/a.md"]);
		const view = makeView(vault, { specialKind: specials });
		const rootList = container();
		const nestedList = container();

		renderColumnList(view, rootList, vault.getRoot(), 0);
		renderColumnList(view, nestedList, folderOf(vault, "notes"), 1);

		expect(rootList.querySelectorAll(".column-explorer-special")).toHaveLength(2);
		expect(nestedList.querySelectorAll(".column-explorer-special")).toHaveLength(0);
	});

	test("sit above regular items when configured to top", () => {
		const vault = makeVault(["notes/a.md"]);
		const view = makeView(vault, { specialKind: specials, settings: { specialItemsPosition: "top" } });
		const list = container();

		renderColumnList(view, list, vault.getRoot(), 0);

		const items = Array.from(list.querySelectorAll(".column-explorer-item"));
		expect(items[0].classList.contains("column-explorer-special")).toBe(true);
	});

	test("sit below regular items when configured to bottom", () => {
		const vault = makeVault(["notes/a.md"]);
		const view = makeView(vault, { specialKind: specials, settings: { specialItemsPosition: "bottom" } });
		const list = container();

		renderColumnList(view, list, vault.getRoot(), 0);

		const items = Array.from(list.querySelectorAll(".column-explorer-item"));
		expect(items[items.length - 1].classList.contains("column-explorer-special")).toBe(true);
	});
});

describe("incremental rendering of big folders", () => {
	/** 700 файлов — больше двух порций по RENDER_CHUNK = 300. */
	const bigVault = () => makeVault(Array.from({ length: 700 }, (_, i) => `big/f${String(i).padStart(3, "0")}.md`));

	test("renders only the first chunk plus a sentinel", () => {
		const vault = bigVault();
		const list = container();

		renderColumnList(makeView(vault), list, folderOf(vault, "big"), 0);

		expect(list.querySelectorAll(".column-explorer-item")).toHaveLength(300);
		expect(list.querySelector(".column-explorer-load-more")).not.toBeNull();
	});

	test("loads the next chunk when the sentinel becomes visible", () => {
		const vault = bigVault();
		const list = container();
		renderColumnList(makeView(vault), list, folderOf(vault, "big"), 0);

		triggerIntersection();

		expect(list.querySelectorAll(".column-explorer-item")).toHaveLength(600);
	});

	test("drops the sentinel and disconnects once everything is rendered", () => {
		const vault = bigVault();
		const list = container();
		renderColumnList(makeView(vault), list, folderOf(vault, "big"), 0);

		triggerIntersection();
		triggerIntersection();

		expect(list.querySelectorAll(".column-explorer-item")).toHaveLength(700);
		expect(list.querySelector(".column-explorer-load-more")).toBeNull();
		expect(observerRegistry.every((r) => r.disconnected)).toBe(true);
	});

	test("renders a bounded chunk around a far selected item", () => {
		const vault = bigVault();
		const view = makeView(vault, { selection: ["big/f450.md"] });
		const list = container();

		renderColumnList(view, list, folderOf(vault, "big"), 0);

		// Выделенный элемент должен быть в DOM сразу, иначе прокрутка к нему
		// после ре-рендера промахнётся
		expect(list.querySelector('[data-path="big/f450.md"]')).not.toBeNull();
		expect(list.querySelectorAll(".column-explorer-item")).toHaveLength(300);
		expect(list.querySelector('[data-path="big/f000.md"]')).toBeNull();
		triggerIntersection();
		expect(list.querySelectorAll(".column-explorer-item")).toHaveLength(700);
		expect(list.querySelector('[data-path="big/f000.md"]')).not.toBeNull();
	});

	test("re-render replaces the previous observer instead of stacking one more", () => {
		const vault = bigVault();
		const view = makeView(vault);
		const list = container();

		renderColumnList(view, list, folderOf(vault, "big"), 0);
		renderColumnList(view, list, folderOf(vault, "big"), 0);

		expect(observerRegistry).toHaveLength(2);
		expect(observerRegistry[0].disconnected).toBe(true);
		expect(observerRegistry[1].disconnected).toBe(false);
	});

	test("disconnectListObservers stops observers of every list in the container", () => {
		const vault = bigVault();
		const parent = container();
		renderColumn(makeView(vault), parent, folderOf(vault, "big"), 0);

		disconnectListObservers(parent);

		expect(observerRegistry.every((r) => r.disconnected)).toBe(true);
	});
});

/* --------------------- маркеры непрочитанного -------------------------- */

describe("unread markers", () => {
	/** Vault с одним файлом и заданными временами; baseline = 1000. */
	function setup(times: { ctime: number; mtime: number }, settings: Record<string, unknown> = {}) {
		const vault = makeVault(["notes/a.md"]);
		const file = vault.getAbstractFileByPath("notes/a.md") as TFile;
		file.stat = { ...file.stat, ...times };
		const view = makeView(vault, { settings: { unreadBaseline: 1000, ...settings } });
		const list = container();
		renderColumnList(view, list, folderOf(vault, "notes"), 0);
		return list.querySelector(".column-explorer-item") as HTMLElement;
	}

	test("файл, созданный после baseline и не открытый, получает доступную точку", () => {
		const item = setup({ ctime: 5000, mtime: 5000 });
		const dot = item.querySelector(".column-explorer-item-dot");

		expect(item.hasClass("has-unread-new")).toBe(true);
		expect(dot?.textContent).toBe("");
		expect(dot?.getAttribute("aria-label")).toBe(t("unreadNew"));
	});

	test("файл старше baseline маркера не получает", () => {
		const item = setup({ ctime: 500, mtime: 500 });

		expect(item.querySelector(".column-explorer-item-dot")).toBeNull();
	});

	test("открытый и позже изменённый файл получает точку, а не бейдж", () => {
		const item = setup({ ctime: 500, mtime: 90_000 }, { seenAt: { "notes/a.md": 2000 } });

		expect(item.hasClass("has-unread-mod")).toBe(true);
		expect(item.querySelector(".column-explorer-item-dot")?.getAttribute("aria-label"))
			.toBe(t("unreadModifiedTooltip"));
	});

	test("прочитанный и с тех пор нетронутый файл чист", () => {
		const item = setup({ ctime: 500, mtime: 1500 }, { seenAt: { "notes/a.md": 2000 } });

		expect(item.querySelector(".column-explorer-item-dot")).toBeNull();
		expect(item.hasClass("has-unread-mod")).toBe(false);
	});

	test("выключенная настройка убирает маркеры совсем", () => {
		const item = setup({ ctime: 5000, mtime: 5000 }, { showUnreadMarkers: false });

		expect(item.querySelector(".column-explorer-item-dot")).toBeNull();
		expect(item.hasClass("has-unread-new")).toBe(false);
	});

	test("счётчик папки включает новые и изменённые файлы всего видимого поддерева", () => {
		const vault = makeVault([
			"notes/new.md", "notes/sub/modified.md", "notes/sub/seen.md",
			"notes/sub/ignored.tmp", "notes/sub/unread.pdf",
		]);
		const newFile = vault.getAbstractFileByPath("notes/new.md") as TFile;
		const modified = vault.getAbstractFileByPath("notes/sub/modified.md") as TFile;
		const seen = vault.getAbstractFileByPath("notes/sub/seen.md") as TFile;
		const ignored = vault.getAbstractFileByPath("notes/sub/ignored.tmp") as TFile;
		const pdf = vault.getAbstractFileByPath("notes/sub/unread.pdf") as TFile;
		newFile.stat = { ...newFile.stat, ctime: 5000, mtime: 5000 };
		modified.stat = { ...modified.stat, ctime: 500, mtime: 9000 };
		seen.stat = { ...seen.stat, ctime: 500, mtime: 1500 };
		ignored.stat = { ...ignored.stat, ctime: 5000, mtime: 5000 };
		pdf.stat = { ...pdf.stat, ctime: 5000, mtime: 5000 };
		const list = container();

		const view = makeView(vault, { settings: {
			unreadBaseline: 1000,
			seenAt: { "notes/sub/modified.md": 2000, "notes/sub/seen.md": 2000 },
			excludePatterns: "*.tmp",
		} });
		renderColumnList(view, list, vault.getRoot(), 0);

		const count = list.querySelector(".column-explorer-unread-count");
		expect(count?.textContent).toBe("2");
		expect(view.unreadFolders.files(folderOf(vault, "notes"), view.plugin.settings).map(file => file.path))
			.toEqual(["notes/new.md", "notes/sub/modified.md"]);
	});

	test("нажатие на доступный счётчик открывает точный список и не переходит в папку", () => {
		const vault = makeVault(["notes/new.md", "notes/sub/new.md"]);
		for (const path of ["notes/new.md", "notes/sub/new.md"]) {
			const file = vault.getAbstractFileByPath(path) as TFile;
			file.stat = { ...file.stat, ctime: 5000, mtime: 5000 };
		}
		const view = makeView(vault, { settings: { unreadBaseline: 1000 } });
		const selectItem = vi.fn();
		Object.assign(view, { selectItem, autoResizePanel: () => { /* no-op */ } });
		const open = vi.spyOn(VaultFileSearchModal.prototype, "open")
			.mockImplementation(() => { /* do not mount Obsidian's modal in this DOM test */ });
		const host = container();
		renderColumn(view, host, vault.getRoot(), 0);

		const count = host.querySelector<HTMLButtonElement>('[data-path="notes"] .column-explorer-unread-count');
		expect(count?.tagName).toBe("BUTTON");
		expect(count?.getAttribute("aria-label")).toBe(
			`${t("unreadFolderCount", { count: 2 })}. ${t("unreadInFolder", { folder: "notes" })}`,
		);
		count?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

		expect(open).toHaveBeenCalledOnce();
		const opened = open.mock.instances[0] as VaultFileSearchModal;
		expect(opened.getItems().map(file => file.path)).toEqual(["notes/new.md", "notes/sub/new.md"]);
		expect(selectItem).not.toHaveBeenCalled();
	});

	test("папка без непрочитанных файлов не показывает счётчик", () => {
		const vault = makeVault(["notes/seen.md"]);
		const seen = vault.getAbstractFileByPath("notes/seen.md") as TFile;
		seen.stat = { ...seen.stat, ctime: 500, mtime: 1500 };
		const list = container();

		renderColumnList(makeView(vault, { settings: {
			unreadBaseline: 1000, seenAt: { "notes/seen.md": 2000 },
		} }), list, vault.getRoot(), 0);

		expect(list.querySelector(".column-explorer-unread-count")).toBeNull();
	});

	test("выключенная настройка скрывает счётчик папки", () => {
		const vault = makeVault(["notes/new.md"]);
		const fresh = vault.getAbstractFileByPath("notes/new.md") as TFile;
		fresh.stat = { ...fresh.stat, ctime: 5000, mtime: 5000 };
		const list = container();

		renderColumnList(makeView(vault, { settings: {
			unreadBaseline: 1000, showUnreadMarkers: false,
		} }), list, vault.getRoot(), 0);

		expect(list.querySelector(".column-explorer-unread-count")).toBeNull();
	});
});

describe("refreshUnreadMarker", () => {
	test("фоновая правка зажигает точку без полного ре-рендера", () => {
		// Arrange: файл прочитан и чист
		const vault = makeVault(["notes/a.md"]);
		const file = vault.getAbstractFileByPath("notes/a.md") as TFile;
		file.stat = { ...file.stat, ctime: 500, mtime: 1500 };
		const view = makeView(vault, { settings: { unreadBaseline: 1000, seenAt: { "notes/a.md": 2000 } } });
		const list = container();
		renderColumnList(view, list, folderOf(vault, "notes"), 0);
		const item = list.querySelector(".column-explorer-item") as HTMLElement;
		expect(item.querySelector(".column-explorer-item-dot")).toBeNull();

		// Act: кто-то правит файл в фоне
		file.stat = { ...file.stat, mtime: 90_000 };
		refreshUnreadMarker(view, list, "notes/a.md");

		// Assert: тот же элемент, но с точкой
		expect(list.querySelector(".column-explorer-item")).toBe(item);
		expect(item.querySelector(".column-explorer-item-dot")).not.toBeNull();
	});

	test("прочтение гасит маркер и не плодит дублей", () => {
		const vault = makeVault(["notes/a.md"]);
		const file = vault.getAbstractFileByPath("notes/a.md") as TFile;
		file.stat = { ...file.stat, ctime: 5000, mtime: 5000 };
		const view = makeView(vault, { settings: { unreadBaseline: 1000 } });
		const list = container();
		renderColumnList(view, list, folderOf(vault, "notes"), 0);
		const item = list.querySelector(".column-explorer-item") as HTMLElement;
		expect(item.querySelector(".column-explorer-item-dot")).not.toBeNull();

		view.plugin.settings.seenAt = { "notes/a.md": 9000 };
		refreshUnreadMarker(view, list, "notes/a.md");

		expect(item.querySelectorAll(".column-explorer-item-dot")).toHaveLength(0);
		expect(item.hasClass("has-unread-new")).toBe(false);
	});

	test("путь, которого нет в DOM, ничего не ломает", () => {
		const vault = makeVault(["notes/a.md"]);
		const list = container();
		const view = makeView(vault);
		renderColumnList(view, list, folderOf(vault, "notes"), 0);

		expect(() => refreshUnreadMarker(view, list, "notes/gone.md")).not.toThrow();
	});
});

test("маркер стоит слева от названия и после точечного обновления тоже", () => {
	const vault = makeVault(["notes/a.md"]);
	const file = vault.getAbstractFileByPath("notes/a.md") as TFile;
	file.stat = { ...file.stat, ctime: 5000, mtime: 5000 };
	const view = makeView(vault, { settings: { unreadBaseline: 1000 } });
	const list = container();

	renderColumnList(view, list, folderOf(vault, "notes"), 0);
	const item = list.querySelector(".column-explorer-item") as HTMLElement;
	const positionOf = (sel: string) =>
		Array.from(item.children).findIndex((el) => el.matches(sel));
	expect(positionOf(".column-explorer-item-dot")).toBeLessThan(positionOf(".column-explorer-item-title"));

	refreshUnreadMarker(view, list, "notes/a.md");

	expect(positionOf(".column-explorer-item-dot")).toBeLessThan(positionOf(".column-explorer-item-title"));
});
