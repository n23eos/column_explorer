import { TFolder, setIcon } from "obsidian";
import { t, tPlural } from "../i18n";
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
	const scores = aggregateScores(settings.usageStats, Date.now(), settings.usageHalfLifeDays);
	const root = view.app.vault.getRoot();
	const focused = view.heatmapFocus ? view.app.vault.getAbstractFileByPath(view.heatmapFocus) : null;
	const focus = focused instanceof TFolder ? focused : root;
	if (focus === root) view.heatmapFocus = "";

	const scoreOf = (f: TFolder) => scores.get(f.path) ?? 0;
	const subfolders = (f: TFolder) => visibleChildren(f, settings)
		.filter((c): c is TFolder => c instanceof TFolder)
		.sort((a, b) => scoreOf(b) - scoreOf(a) || a.name.localeCompare(b.name));

	const body = col.createDiv({ cls: "column-explorer-heatmap" });
	if (focus !== root) {
		const nav = body.createDiv({ cls: "ce-heat-nav" });
		const back = nav.createDiv({ cls: "clickable-icon ce-heat-back", attr: { "aria-label": t("heatBack"), role: "button" } });
		setIcon(back, "arrow-left");
		back.addEventListener("click", () => view.setHeatmapFocus(focus.parent && !focus.parent.isRoot() ? focus.parent.path : ""));
		nav.createDiv({ cls: "ce-heat-path", text: focus.path });
		const reveal = nav.createDiv({ cls: "clickable-icon ce-heat-reveal", attr: { "aria-label": t("duReveal"), role: "button" } });
		setIcon(reveal, "folder-open");
		reveal.addEventListener("click", () => view.revealFile(focus));
	}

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
		if (subfolders(f).length > 0) view.setHeatmapFocus(f.path);
		else view.revealFile(f);
	};
	const tooltip = (f: TFolder) => `${f.path} - ${visitsLabel(scoreOf(f))}`;

	for (const [group, kids] of kidsOf) {
		const section = body.createDiv({ cls: "ce-heat-group" });
		const header = section.createDiv({
			cls: "ce-heat-group-header",
			attr: { "aria-label": tooltip(group), role: "button", "data-path": group.path },
		});
		header.createDiv({ cls: `ce-heat-chip ce-heat-${heatLevel(scoreOf(group), max)}` });
		header.createDiv({ cls: "ce-heat-group-name", text: group.name });
		header.addEventListener("click", () => open(group));
		header.addEventListener("contextmenu", (e) => { e.preventDefault(); view.revealFile(group); });
		if (kids.length === 0) continue;

		const grid = section.createDiv({ cls: "ce-heat-grid" });
		for (const kid of kids.slice(0, MAX_TILES_PER_GROUP)) {
			const tile = grid.createDiv({
				cls: `ce-heat-tile ce-heat-${heatLevel(scoreOf(kid), max)}`,
				attr: { "aria-label": tooltip(kid), role: "button", "data-path": kid.path },
			});
			tile.createSpan({ text: kid.name });
			tile.addEventListener("click", () => open(kid));
			tile.addEventListener("contextmenu", (e) => { e.preventDefault(); view.revealFile(kid); });
		}
		if (kids.length > MAX_TILES_PER_GROUP) {
			const more = grid.createDiv({
				cls: "ce-heat-tile ce-heat-more",
				text: `+${kids.length - MAX_TILES_PER_GROUP}`,
				attr: { "aria-label": t("heatShowAll"), role: "button" },
			});
			more.addEventListener("click", () => view.setHeatmapFocus(group.path));
		}
	}
}

/** Подпись веса: затухший счёт дробный, показываем округлённым. */
export function visitsLabel(score: number): string {
	if (!(score > 0)) return t("heatNoVisits");
	if (score < 1) return t("heatVisitsLess");
	return tPlural("heatVisits", Math.round(score));
}
