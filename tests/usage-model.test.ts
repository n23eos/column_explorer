/**
 * Модель посещений тепловой карты: затухание, окно дедупликации, засев,
 * агрегация вверх по дереву, шкала тепла и чистка битых данных.
 */
import { describe, expect, test } from "vitest";
import {
	DAY_MS, MAX_USAGE_ENTRIES, SEED_WEIGHT, VISIT_DEDUP_MS,
	aggregateScores, cleanUsageStats, decayedScore, folderOfFile, heatLevel,
	pruneStats, recordVisit, seedFromRecents, type UsageStats,
} from "../src/usage/model";

const NOW = 1_800_000_000_000;

describe("decayedScore", () => {
	test("halves after one half-life", () => {
		expect(decayedScore({ s: 8, t: NOW }, NOW + 14 * DAY_MS, 14)).toBeCloseTo(4);
		expect(decayedScore({ s: 8, t: NOW }, NOW + 28 * DAY_MS, 14)).toBeCloseTo(2);
	});

	test("does not grow for timestamps from the future", () => {
		expect(decayedScore({ s: 3, t: NOW + DAY_MS }, NOW, 14)).toBe(3);
	});
});

describe("folderOfFile", () => {
	test("returns the parent folder or null at the vault root", () => {
		expect(folderOfFile("a/b/c.md")).toBe("a/b");
		expect(folderOfFile("a/c.md")).toBe("a");
		expect(folderOfFile("c.md")).toBeNull();
	});
});

describe("recordVisit", () => {
	test("adds a visit and keeps the input untouched", () => {
		const before: UsageStats = {};
		const after = recordVisit(before, "Projects", NOW, 14);
		expect(after).toEqual({ Projects: { s: 1, t: NOW } });
		expect(before).toEqual({});
	});

	test("ignores a repeat inside the dedup window and returns the same object", () => {
		const first = recordVisit({}, "Projects", NOW, 14);
		const repeat = recordVisit(first, "Projects", NOW + VISIT_DEDUP_MS - 1, 14);
		expect(repeat).toBe(first);
	});

	test("counts again after the window, on top of the decayed score", () => {
		const first = recordVisit({}, "Projects", NOW, 14);
		const later = NOW + 14 * DAY_MS;
		const second = recordVisit(first, "Projects", later, 14);
		expect(second.Projects.s).toBeCloseTo(1.5);
		expect(second.Projects.t).toBe(later);
	});

	test("never records the vault root", () => {
		const stats: UsageStats = {};
		expect(recordVisit(stats, "", NOW, 14)).toBe(stats);
		expect(recordVisit(stats, "/", NOW, 14)).toBe(stats);
	});

	test("caps the number of entries, evicting the coldest", () => {
		let stats: UsageStats = { cold: { s: 0.01, t: NOW } };
		for (let i = 0; i < MAX_USAGE_ENTRIES; i++) stats[`f${i}`] = { s: 5, t: NOW };
		stats = recordVisit(stats, "fresh", NOW, 14);
		expect(Object.keys(stats)).toHaveLength(MAX_USAGE_ENTRIES);
		expect(stats.cold).toBeUndefined();
		expect(stats.fresh).toBeDefined();
	});
});

describe("seedFromRecents", () => {
	test("gives every recent file's folder a small weight", () => {
		const stats = seedFromRecents(["a/x.md", "a/y.md", "b/c/z.md", "root.md"], NOW, 14);
		expect(stats.a.s).toBeCloseTo(2 * SEED_WEIGHT);
		expect(stats["b/c"].s).toBeCloseTo(SEED_WEIGHT);
		expect(Object.keys(stats)).toEqual(["a", "b/c"]);
	});
});

describe("pruneStats", () => {
	test("is a no-op under the limit", () => {
		const stats: UsageStats = { a: { s: 1, t: NOW } };
		expect(pruneStats(stats, NOW, 14, 10)).toBe(stats);
	});
});

describe("aggregateScores", () => {
	test("a visit warms the folder and all its ancestors", () => {
		const scores = aggregateScores({
			"a/b/c": { s: 4, t: NOW },
			"a/d": { s: 1, t: NOW },
		}, NOW, 14);
		expect(scores.get("a/b/c")).toBe(4);
		expect(scores.get("a/b")).toBe(4);
		expect(scores.get("a")).toBe(5);
		expect(scores.get("a/d")).toBe(1);
	});

	test("skips excluded paths", () => {
		const scores = aggregateScores({ "a/b": { s: 2, t: NOW } }, NOW, 14, (p) => p === "a/b");
		expect(scores.size).toBe(0);
	});

	test("excluded descendants do not warm visible ancestors", () => {
		const scores = aggregateScores({
			"a/visible": { s: 2, t: NOW },
			"a/hidden/deep": { s: 100, t: NOW },
		}, NOW, 14, (p) => p === "a/hidden");

		expect(scores.get("a")).toBe(2);
		expect(scores.get("a/visible")).toBe(2);
		expect(scores.has("a/hidden")).toBe(false);
		expect(scores.has("a/hidden/deep")).toBe(false);
	});
});

describe("heatLevel", () => {
	test("zero is cold, the hottest is 5, small values still show", () => {
		expect(heatLevel(0, 100)).toBe(0);
		expect(heatLevel(100, 100)).toBe(5);
		expect(heatLevel(0.2, 100)).toBe(1);
	});

	test("log scale lifts the middle instead of graying it out", () => {
		expect(heatLevel(10, 100)).toBeGreaterThanOrEqual(3);
	});

	test("no data at all means everything is cold", () => {
		expect(heatLevel(5, 0)).toBe(0);
	});
});

describe("cleanUsageStats", () => {
	test("drops broken entries without failing", () => {
		expect(cleanUsageStats(null)).toEqual({});
		expect(cleanUsageStats("x")).toEqual({});
		expect(cleanUsageStats([1])).toEqual({});
		expect(cleanUsageStats({
			ok: { s: 2, t: 1700.4 },
			negative: { s: -1, t: 1700 },
			noTime: { s: 1 },
			nan: { s: Number.NaN, t: 1 },
			str: "yes",
		})).toEqual({ ok: { s: 2, t: 1700 } });
	});
});
