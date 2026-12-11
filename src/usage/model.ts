/**
 * Статистика посещений папок для тепловой карты «Часто посещаемые».
 *
 * Модель — frecency с экспоненциальным затуханием: у каждой папки хранится
 * счёт `s` на момент последнего засчитанного визита `t`. Текущий вес —
 * s · 2^(−Δt / halfLife), поэтому пересчитывать что-либо по таймеру не нужно:
 * всё затухает «само» при чтении. Модуль чистый — без Obsidian API.
 */

export interface UsageEntry {
	/** Счёт на момент `t` */
	s: number;
	/** Момент последнего засчитанного визита, ms */
	t: number;
}

export type UsageStats = Record<string, UsageEntry>;

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Повторный визит в ту же папку в пределах окна не засчитывается. */
export const VISIT_DEDUP_MS = 60 * 60 * 1000;
/** Сколько записей держим; самые холодные вытесняются. */
export const MAX_USAGE_ENTRIES = 500;
/** Вес одного файла из «Недавних» при засеве на первом запуске. */
export const SEED_WEIGHT = 0.5;

/** Текущий вес записи с учётом затухания. */
export function decayedScore(entry: UsageEntry, now: number, halfLifeDays: number): number {
	const age = Math.max(0, now - entry.t);
	const halfLife = Math.max(1, halfLifeDays) * DAY_MS;
	return entry.s * Math.pow(2, -age / halfLife);
}

/** Папка файла; null для файлов в корне vault. */
export function folderOfFile(path: string): string | null {
	const slash = path.lastIndexOf("/");
	return slash > 0 ? path.slice(0, slash) : null;
}

/**
 * Засчитать визит в папку. Возвращает НОВЫЙ объект; при повторе в окне
 * дедупликации — тот же самый (вызывающий по ссылке понимает, что писать
 * настройки не нужно).
 */
export function recordVisit(
	stats: UsageStats, path: string, now: number, halfLifeDays: number,
	weight = 1, dedupMs = VISIT_DEDUP_MS,
): UsageStats {
	if (!path || path === "/") return stats;
	const prev = stats[path];
	if (prev && dedupMs > 0 && now - prev.t < dedupMs) return stats;
	const base = prev ? decayedScore(prev, now, halfLifeDays) : 0;
	const next = { ...stats, [path]: { s: base + weight, t: now } };
	// Только что засчитанная папка не вытесняется, даже если пока холоднее
	// остальных: иначе при полном лимите новые папки не попадали бы в карту
	return pruneStats(next, now, halfLifeDays, MAX_USAGE_ENTRIES, path);
}

/** Засев из «Недавних»: каждый файл добавляет вес своей папке, без окна дедупа. */
export function seedFromRecents(paths: readonly string[], now: number, halfLifeDays: number): UsageStats {
	let stats: UsageStats = {};
	for (const p of paths) {
		const folder = folderOfFile(p);
		if (folder) stats = recordVisit(stats, folder, now, halfLifeDays, SEED_WEIGHT, 0);
	}
	return stats;
}

/** Оставить `max` самых тёплых записей; `keep` сохраняется в любом случае. */
export function pruneStats(stats: UsageStats, now: number, halfLifeDays: number, max: number, keep?: string): UsageStats {
	const keys = Object.keys(stats);
	if (keys.length <= max) return stats;
	const protectedKey = keep !== undefined && keep in stats ? keep : null;
	const kept = keys
		.filter((k) => k !== protectedKey)
		.map((k) => [k, decayedScore(stats[k], now, halfLifeDays)] as const)
		.sort((a, b) => b[1] - a[1])
		.slice(0, protectedKey ? max - 1 : max);
	const result: UsageStats = {};
	for (const [k] of kept) result[k] = stats[k];
	if (protectedKey) result[protectedKey] = stats[protectedKey];
	return result;
}

/**
 * Вес папки вместе со всем, что внутри: визит в a/b/c греет и a/b, и a.
 * Ключи — пути папок (корень vault не включается).
 */
export function aggregateScores(
	stats: UsageStats, now: number, halfLifeDays: number,
	isExcluded: (path: string) => boolean = () => false,
): Map<string, number> {
	const result = new Map<string, number>();
	for (const [path, entry] of Object.entries(stats)) {
		const ancestors: string[] = [];
		let cursor: string | null = path;
		let excluded = false;
		while (cursor) {
			if (isExcluded(cursor)) {
				excluded = true;
				break;
			}
			ancestors.push(cursor);
			cursor = folderOfFile(cursor);
		}
		if (excluded) continue;
		const score = decayedScore(entry, now, halfLifeDays);
		if (!(score > 0)) continue;
		for (const ancestor of ancestors) {
			result.set(ancestor, (result.get(ancestor) ?? 0) + score);
		}
	}
	return result;
}

/** Уровень тепла 0..5 по логарифмической шкале относительно максимума. */
export const HEAT_LEVELS = 5;
export function heatLevel(value: number, max: number): number {
	if (!(value > 0) || !(max > 0)) return 0;
	const ratio = Math.log1p(value) / Math.log1p(max);
	return Math.max(1, Math.min(HEAT_LEVELS, Math.ceil(ratio * HEAT_LEVELS)));
}

/** Нормализация из data.json: битые записи отбрасываются, не роняя загрузку. */
export function cleanUsageStats(value: unknown): UsageStats {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
	const result: UsageStats = {};
	for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
		if (!key || typeof raw !== "object" || raw === null) continue;
		const { s, t } = raw as Record<string, unknown>;
		if (typeof s !== "number" || !Number.isFinite(s) || s <= 0) continue;
		if (typeof t !== "number" || !Number.isFinite(t) || t <= 0) continue;
		result[key] = { s, t: Math.round(t) };
	}
	return result;
}
