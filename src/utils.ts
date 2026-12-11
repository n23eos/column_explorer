import { TAbstractFile, TFile, TFolder } from "obsidian";
import { matchesExcludePatterns, naturalCompare, parseExcludePatterns, pinnedFirst, unreadState } from "./pure";
import type { ColumnExplorerSettings } from "./settings";

export function sortChildren(children: TAbstractFile[], s: ColumnExplorerSettings, mode = s.sortMode): TAbstractFile[] {
	const mtime = (f: TAbstractFile) => (f instanceof TFile ? f.stat.mtime : 0);
	const ctime = (f: TAbstractFile) => (f instanceof TFile ? f.stat.ctime : 0);
	const size = (f: TAbstractFile) => (f instanceof TFile ? f.stat.size : 0);
	return [...children].sort((a, b) => {
		if (s.foldersFirst) {
			const aF = a instanceof TFolder, bF = b instanceof TFolder;
			if (aF !== bF) return aF ? -1 : 1;
		}
		switch (mode) {
			case "name-desc": return naturalCompare(b.name, a.name);
			case "mtime-desc": return mtime(b) - mtime(a) || naturalCompare(a.name, b.name);
			case "mtime-asc": return mtime(a) - mtime(b) || naturalCompare(a.name, b.name);
			case "ctime-desc": return ctime(b) - ctime(a) || naturalCompare(a.name, b.name);
			case "ctime-asc": return ctime(a) - ctime(b) || naturalCompare(a.name, b.name);
			case "size-desc": return size(b) - size(a) || naturalCompare(a.name, b.name);
			case "size-asc": return size(a) - size(b) || naturalCompare(a.name, b.name);
			default: return naturalCompare(a.name, b.name);
		}
	});
}

/** Sorted children with exclude patterns applied — the single source for what a column shows. */
export function visibleChildren(folder: TFolder, s: ColumnExplorerSettings): TAbstractFile[] {
	const patterns = parseExcludePatterns(s.excludePatterns);
	let children = folder.children;
	if (patterns.length > 0) {
		children = children.filter((c) => !matchesExcludePatterns(c.path, patterns));
	}
	const mode = s.columnSortModes[folder.path] ?? s.sortMode;
	return pinnedFirst(sortChildren(children, s, mode), (c) => s.pinnedPaths[c.path]);
}

/** Subtree totals are shared by every occurrence of a folder in one view. */
export class UnreadFolderCounts {
	readonly totals = new Map<string, number>();
	private exclusions = "";
	private patterns: string[] = [];

	count(folder: TFolder, settings: ColumnExplorerSettings): number {
		this.syncExclusions(settings);
		const cached = this.totals.get(folder.path);
		if (cached !== undefined) return cached;
		const count = this.walk(folder, settings);
		this.totals.set(folder.path, count);
		return count;
	}

	/** Collect a fresh list on demand so deleted files are never retained. */
	files(folder: TFolder, settings: ColumnExplorerSettings): readonly TFile[] {
		this.syncExclusions(settings);
		const files: TFile[] = [];
		this.walk(folder, settings, (file) => files.push(file));
		return files;
	}

	private syncExclusions(settings: ColumnExplorerSettings) {
		if (this.exclusions !== settings.excludePatterns) {
			this.totals.clear();
			this.exclusions = settings.excludePatterns;
			this.patterns = parseExcludePatterns(this.exclusions);
		}
	}

	private walk(folder: TFolder, settings: ColumnExplorerSettings, visit?: (file: TFile) => void): number {
		let count = 0;
		for (const child of folder.children) {
			if (matchesExcludePatterns(child.path, this.patterns)) continue;
			if (child instanceof TFolder) count += visit
				? this.walk(child, settings, visit)
				: this.count(child, settings);
			else if (child instanceof TFile && child.extension === "md"
				&& unreadState(child.stat, settings.seenAt[child.path], settings.unreadBaseline)) {
				count++;
				visit?.(child);
			}
		}
		return count;
	}
}

/** The folder note (a note named like its folder, inside it), or null. */
export function folderNoteOf(folder: TFolder): TFile | null {
	const note = folder.children.find(
		(c) => c instanceof TFile && c.extension === "md" && c.basename === folder.name
	);
	return note instanceof TFile ? note : null;
}

export function displayName(f: TAbstractFile): string {
	if (f instanceof TFile && f.extension === "md") return f.basename;
	return f.name;
}

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"];

export function isImageFile(f: TFile): boolean {
	return IMAGE_EXTENSIONS.includes(f.extension);
}

export function iconFor(f: TAbstractFile): string {
	if (!(f instanceof TFile)) return "folder";
	switch (f.extension) {
		case "md": return "file-text";
		case "canvas": return "layout-dashboard";
		case "pdf": return "file-type";
		case "png": case "jpg": case "jpeg": case "gif": case "webp": case "svg": case "bmp":
			return "image";
		case "mp3": case "wav": case "ogg": case "flac": case "m4a": return "file-audio";
		case "mp4": case "mov": case "webm": case "mkv": return "file-video";
		default: return "file";
	}
}
