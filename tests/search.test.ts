import { describe, expect, test, vi } from "vitest";
import { Platform, TFile, TFolder } from "obsidian";
import { FolderNavigationModal, VaultFileSearchModal } from "../src/search";
import { makeVault } from "./setup/vault";
import { makeApp, makePlugin } from "./setup/app";
import type { ColumnExplorerView } from "../src/view";

function setup() {
	const vault = makeVault(["notes/a.md", "hidden/b.md", "image.png"]);
	const app = makeApp(vault);
	const revealFile = vi.fn();
	const view = { app, plugin: makePlugin(app, { excludePatterns: "hidden/" }), revealFile } as unknown as ColumnExplorerView;
	return { vault, app, revealFile, modal: new VaultFileSearchModal(view, "notes") };
}

describe("vault file search", () => {
	test("prefills query and lists all file types respecting exclusions", async () => {
		const { modal } = setup();
		await modal.onOpen();
		expect(modal.inputEl.value).toBe("notes");
		expect(modal.getItems().map(f => f.path)).toEqual(["notes/a.md", "image.png"]);
		expect(modal.getItemText(modal.getItems()[0])).toBe("notes/a.md");
	});
	test("prunes descendants of folders matched by a name glob in one tree walk", () => {
		const vault = makeVault([
			"notes/a.md", "hidden/old.md", "Hidden-Archive/secret.md",
			"Hidden-Archive/deep/asset.pdf", "visible/image.png",
		]);
		const app = makeApp(vault);
		const getFiles = vi.spyOn(app.vault, "getFiles");
		const view = {
			app,
			plugin: makePlugin(app, { excludePatterns: "hidden/, Hidden-*" }),
			revealFile: vi.fn(),
		} as unknown as ColumnExplorerView;

		const items = new VaultFileSearchModal(view, "").getItems();

		expect(items.map(file => file.path)).toEqual(["notes/a.md", "visible/image.png"]);
		expect(getFiles).not.toHaveBeenCalled();
	});
	test("returns an empty global result for an empty vault", () => {
		const vault = makeVault([]);
		const app = makeApp(vault);
		const view = { app, plugin: makePlugin(app), revealFile: vi.fn() } as unknown as ColumnExplorerView;

		expect(new VaultFileSearchModal(view, "").getItems()).toEqual([]);
	});
	test("can be limited to an exact supplied file list", async () => {
		const { vault, app, revealFile } = setup();
		const image = vault.getAbstractFileByPath("image.png") as TFile;
		const notes = vault.getAbstractFileByPath("notes/a.md") as TFile;
		const view = { app, plugin: makePlugin(app), revealFile } as unknown as ColumnExplorerView;
		const modal = new VaultFileSearchModal(view, "", [image, notes], "Unread in notes");

		await modal.onOpen();

		expect(modal.inputEl.value).toBe("");
		expect(modal.getItems().map(file => file.path)).toEqual(["image.png", "notes/a.md"]);
	});
	test("choosing a result reveals and opens it; vanished results are ignored", () => {
		const { modal, vault, app, revealFile } = setup();
		const file = vault.getAbstractFileByPath("notes/a.md") as TFile;
		modal.onChooseItem(file, new KeyboardEvent("keydown", { key: "Enter" }));
		expect(revealFile).toHaveBeenCalledWith(file);
		expect(app.opened).toEqual([file.path]);
		vault.index.delete(file.path);
		modal.onChooseItem(file, new MouseEvent("click"));
		expect(app.opened).toHaveLength(1);
	});
});

describe("folder navigation search", () => {
	function setupFolders() {
		const vault = makeVault([
			"projects/client/note.md",
			"archive/hidden/deep.md",
			"projects/archive/also-hidden.md",
			"empty/",
		]);
		const app = makeApp(vault);
		const revealFile = vi.fn();
		const focusColumns = vi.fn();
		const view = {
			app,
			plugin: makePlugin(app, { excludePatterns: "archive/, projects/archive/" }),
			revealFile,
			focusColumns,
		} as unknown as ColumnExplorerView;
		return { vault, app, revealFile, focusColumns, modal: new FolderNavigationModal(view, "client") };
	}

	test("prefills the query and exposes unique full folder paths only", async () => {
		const { modal, vault } = setupFolders();
		const client = vault.getAbstractFileByPath("projects/client") as TFolder;
		(vault.getAbstractFileByPath("projects") as TFolder).children.push(client);

		await modal.onOpen();

		expect(modal.inputEl.value).toBe("client");
		expect(modal.getItems().map((folder) => modal.getItemText(folder))).toEqual([
			"/", "projects", "projects/client", "empty",
		]);
	});

	test("skips excluded folders and all descendants", () => {
		const { modal } = setupFolders();

		expect(modal.getItems().map((folder) => folder.path)).not.toContain("archive");
		expect(modal.getItems().map((folder) => folder.path)).not.toContain("archive/hidden");
		expect(modal.getItems().map((folder) => folder.path)).not.toContain("projects/archive");
	});

	test("reveals a current folder and focuses columns without opening an editor", () => {
		const { modal, vault, app, revealFile, focusColumns } = setupFolders();
		const folder = vault.getAbstractFileByPath("projects/client") as TFolder;

		modal.onChooseItem(folder);

		expect(revealFile).toHaveBeenCalledWith(folder);
		expect(focusColumns).toHaveBeenCalledOnce();
		expect(app.opened).toEqual([]);
	});

	test("ignores a folder removed after results were collected", () => {
		const { modal, vault, revealFile, focusColumns } = setupFolders();
		const folder = vault.getAbstractFileByPath("projects/client") as TFolder;
		vault.index.delete(folder.path);

		modal.onChooseItem(folder);

		expect(revealFile).not.toHaveBeenCalled();
		expect(focusColumns).not.toHaveBeenCalled();
	});
});


describe("unread folder reset button", () => {
	test.each([false, true])("resets the folder regardless of query and closes, mobile=%s", async (mobile) => {
		const previous = Platform.isMobile;
		Platform.isMobile = mobile;
		try {
			const { vault, app } = setup();
			const folder = vault.getAbstractFileByPath("notes") as TFolder;
			const markFolderAsRead = vi.fn().mockResolvedValue(undefined);
			const view = { app, plugin: makePlugin(app), markFolderAsRead } as unknown as ColumnExplorerView;
			const modal = new VaultFileSearchModal(view, "no matching result", [], "Unread", folder);
			const close = vi.spyOn(modal, "close");
			await modal.onOpen();
			modal.modalEl.querySelector<HTMLButtonElement>(".column-explorer-unread-actions button")?.click();
			expect(markFolderAsRead).toHaveBeenCalledWith(folder);
			expect(close).toHaveBeenCalledOnce();
		} finally { Platform.isMobile = previous; }
	});
	test("ordinary vault search has no reset action", async () => {
		const { modal } = setup();
		await modal.onOpen();
		expect(modal.modalEl.querySelector(".column-explorer-unread-actions")).toBeNull();
	});
});
