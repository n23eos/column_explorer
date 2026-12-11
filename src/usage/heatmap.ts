import { TFolder, setIcon } from "obsidian";
import { t, tPlural } from "../i18n";
import { matchesExcludePatterns, parseExcludePatterns } from "../pure";
import { visibleChildren } from "../utils";
import type { ColumnExplorerView } from "../view";
import { aggregateScores, heatLevel } from "./model";

/** Плиток в группе до свёртки хвоста в «+N». */
export const MAX_TILES_PER_GROUP = 24;

/**
 * Тепловая карта папок. Текущий фокус F (корень vault по умолчанию):
 * группы — подпапки F, плитки — их подпапки. Клик по плитке или заголовку
 * группы с подпапками переносит фокус внутрь, по папке без подпапок —
 * раскрывает её в обычных колонках. Цвет — логарифмическая шкала
 * относительно самой горячей папки на экране.
 */
export function mountHeatmap(view: ColumnExplorerView, col: HTMLElement) {
	const settings = view.plugin.settings;
	const excludePatterns = parseExcludePatterns(settings.excludePatterns);
	const scores = aggregateScores(
		settings.usageStats,
		Date.now(),
		settings.usageHalfLifeDays,
		(path) => matchesExcludePatterns(path, excludePatterns),
	);
	const root = view.app.vault.getRoot();
	const focused = view.heatmapFocus ? view.app.vault.getAbstractFileByPath(view.heatmapFocus) : null;
	let focus = focused instanceof TFolder ? focused : root;
	const hasExcludedAncestor = (folder: TFolder) => {
		let cursor: TFolder | null = folder;
		while (cursor && !cursor.isRoot()) {
			if (matchesExcludePatterns(cursor.path, excludePatterns)) return true;
			cursor = cursor.parent;
		}
		return false;
	};
	while (!focus.isRoot() && hasExcludedAncestor(focus)) focus = focus.parent ?? root;
	view.heatmapFocus = focus.isRoot() ? "" : focus.path;
	const focusFirstAction = () => {
		view.contentEl.querySelector<HTMLButtonElement>(".column-explorer-heatmap button")?.focus();
	};
	const focusPathAction = (path: string) => {
		const action = Array.from(view.contentEl.querySelectorAll<HTMLButtonElement>(
			".column-explorer-heatmap button[data-path]",
		)).find((button) => button.dataset.path === path);
		if (action) action.focus();
		else focusFirstAction();
	};
	const reveal = (folder: TFolder) => {
		view.revealFile(folder);
		view.focusColumns();
	};
	const stepOut = () => {
		const previousPath = focus.path;
		const parentPath = focus.parent && !focus.parent.isRoot() ? focus.parent.path : "";
		view.setHeatmapFocus(parentPath);
		focusPathAction(previousPath);
	};

	const scoreOf = (f: TFolder) => scores.get(f.path) ?? 0;
	const subfolders = (f: TFolder) => visibleChildren(f, settings)
		.filter((c): c is TFolder => c instanceof TFolder)
		.sort((a, b) => scoreOf(b) - scoreOf(a) || a.name.localeCompare(b.name));

	const body = col.createDiv({ cls: "column-explorer-heatmap" });
	if (focus !== root) {
		const nav = body.createDiv({ cls: "ce-heat-nav" });
		const back = nav.createEl("button", {
			cls: "clickable-icon ce-heat-back",
			attr: { "aria-label": t("heatBack"), type: "button" },
		});
		setIcon(back, "arrow-left");
		back.addEventListener("click", stepOut);
		nav.createDiv({ cls: "ce-heat-path", text: focus.path });
		const revealButton = nav.createEl("button", {
			cls: "clickable-icon ce-heat-reveal",
			attr: { "aria-label": t("duReveal"), type: "button" },
		});
		setIcon(revealButton, "folder-open");
		revealButton.addEventListener("click", () => reveal(focus));
	}
	body.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || focus === root) return;
		event.preventDefault();
		event.stopPropagation();
		stepOut();
	});

	if (scores.size === 0) body.createDiv({ cls: "ce-heat-hint", text: t("heatEmpty") });

	const groups = subfolders(focus);
	if (groups.length === 0) {
		body.createDiv({ cls: "ce-heat-hint", text: t("heatNoSubfolders") });
		return;
	}
	const kidsOf = new Map(groups.map((g) => [g, subfolders(g)] as const));
	let max = 0;
	for (const [g, kids] of kidsOf) {
		max = Math.max(max, scoreOf(g));
		for (const k of kids) max = Math.max(max, scoreOf(k));
	}

	// Папка с подпапками — шаг внутрь карты, без них — в обычные колонки
	const open = (f: TFolder) => {
		if (subfolders(f).length > 0) {
			view.setHeatmapFocus(f.path);
			focusFirstAction();
		} else reveal(f);
	};
	const tooltip = (f: TFolder) => `${f.path} - ${visitsLabel(scoreOf(f))}`;

	for (const [group, kids] of kidsOf) {
		const section = body.createDiv({ cls: "ce-heat-group" });
		const header = section.createEl("button", {
			cls: "ce-heat-group-header",
			attr: { "aria-label": tooltip(group), type: "button", "data-path": group.path },
		});
		header.createSpan({ cls: `ce-heat-chip ce-heat-${heatLevel(scoreOf(group), max)}` });
		header.createSpan({ cls: "ce-heat-group-name", text: group.name });
		header.addEventListener("click", () => open(group));
		header.addEventListener("contextmenu", (e) => { e.preventDefault(); reveal(group); });
		if (kids.length === 0) continue;

		const grid = section.createDiv({ cls: "ce-heat-grid" });
		for (const kid of kids.slice(0, MAX_TILES_PER_GROUP)) {
			const tile = grid.createEl("button", {
				cls: `ce-heat-tile ce-heat-${heatLevel(scoreOf(kid), max)}`,
				attr: { "aria-label": tooltip(kid), type: "button", "data-path": kid.path },
			});
			tile.createSpan({ text: kid.name });
			tile.addEventListener("click", () => open(kid));
			tile.addEventListener("contextmenu", (e) => { e.preventDefault(); reveal(kid); });
		}
		if (kids.length > MAX_TILES_PER_GROUP) {
			const more = grid.createEl("button", {
				cls: "ce-heat-tile ce-heat-more",
				text: `+${kids.length - MAX_TILES_PER_GROUP}`,
				attr: { "aria-label": t("heatShowAll"), type: "button" },
			});
			more.addEventListener("click", () => {
				view.setHeatmapFocus(group.path);
				focusFirstAction();
			});
		}
	}
}

/** Подпись веса: затухший счёт дробный, показываем округлённым. */
export function visitsLabel(score: number): string {
	if (!(score > 0)) return t("heatNoVisits");
	if (score < 1) return t("heatVisitsLess");
	return tPlural("heatVisits", Math.round(score));
}
