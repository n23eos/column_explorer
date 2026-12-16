import { FuzzySuggestModal, Keymap, TAbstractFile, TFile, TFolder } from "obsidian";
import { t } from "./i18n";
import { matchesExcludePatterns, parseExcludePatterns } from "./pure";
import type { ColumnExplorerView } from "./view";

/** Searches names and paths only when explicitly opened, respecting exclusions. */
export class VaultFileSearchModal extends FuzzySuggestModal<TFile> {
	constructor(
		private view: ColumnExplorerView,
		private query: string,
		private files?: readonly TFile[],
		placeholder = t("searchVaultPlaceholder"),
		private unreadFolder?: TFolder,
	) {
		super(view.app);
		this.setPlaceholder(placeholder);
		this.emptyStateText = t("noResults");
	}

	async onOpen() {
		await super.onOpen();
		if (this.unreadFolder) {
			const actions = this.modalEl.createDiv({ cls: "column-explorer-unread-actions" });
			this.inputEl.parentElement?.after(actions);
			const button = actions.createEl("button", { text: t("markAllAsRead"), attr: { type: "button" } });
			button.addEventListener("click", () => {
				if (!this.unreadFolder) return;
				void this.view.markFolderAsRead(this.unreadFolder);
				this.close();
			});
		}

		this.inputEl.value = this.query;
		this.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
	}

	getItems(): TFile[] {
		if (this.files) return [...this.files];
		const patterns = parseExcludePatterns(this.view.plugin.settings.excludePatterns);
		const files: TFile[] = [];
		const seenFolders = new Set<string>();
		const stack: TAbstractFile[] = [...this.app.vault.getRoot().children].reverse();
		while (stack.length > 0) {
			const item = stack.pop();
			if (!item || matchesExcludePatterns(item.path, patterns)) continue;
			if (item instanceof TFile) {
				files.push(item);
				continue;
			}
			if (!(item instanceof TFolder) || seenFolders.has(item.path)) continue;
			seenFolders.add(item.path);
			for (let i = item.children.length - 1; i >= 0; i--) stack.push(item.children[i]);
		}
		return files;
	}

	getItemText(file: TFile): string { return file.path; }

	onChooseItem(file: TFile, event: MouseEvent | KeyboardEvent) {
		if (this.app.vault.getAbstractFileByPath(file.path) !== file) return;
		this.view.revealFile(file);
		void this.app.workspace.getLeaf(Keymap.isModEvent(event)).openFile(file);
	}
}

/** Finds folders by their full vault path without changing the active editor. */
export class FolderNavigationModal extends FuzzySuggestModal<TFolder> {
	constructor(private view: ColumnExplorerView, private query = "") {
		super(view.app);
		this.setPlaceholder(t("folderSearchPlaceholder"));
		this.emptyStateText = t("noResults");
	}

	async onOpen() {
		await super.onOpen();
		this.inputEl.value = this.query;
		this.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
	}

	getItems(): TFolder[] {
		const patterns = parseExcludePatterns(this.view.plugin.settings.excludePatterns);
		const folders: TFolder[] = [];
		const seen = new Set<string>();
		const walk = (folder: TFolder) => {
			if (seen.has(folder.path)) return;
			if (!folder.isRoot() && matchesExcludePatterns(folder.path, patterns)) return;
			seen.add(folder.path);
			folders.push(folder);
			for (const child of folder.children) {
				if (child instanceof TFolder) walk(child);
			}
		};
		walk(this.app.vault.getRoot());
		return folders;
	}

	getItemText(folder: TFolder): string {
		return folder.isRoot() ? "/" : folder.path;
	}

	onChooseItem(folder: TFolder): void {
		const current = folder.isRoot()
			? this.app.vault.getRoot()
			: this.app.vault.getAbstractFileByPath(folder.path);
		if (current !== folder) return;
		this.view.revealFile(folder);
		this.view.focusColumns();
	}
}
