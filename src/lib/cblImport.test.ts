import { describe, expect, it } from "vitest";
import { buildOrderedCblComicIds } from "../components/library/CblImportModal";
import type { CblImportPreviewDto } from "../types/panel";

describe("CblImportModal helpers", () => {
  it("preserves reading list order, applies manual overrides, and deduplicates", () => {
    const preview: CblImportPreviewDto = {
      name: "Event",
      totalEntries: 4,
      matchedCount: 2,
      uncertainCount: 1,
      missingCount: 1,
      items: [
        {
          orderIndex: 0,
          series: "A",
          number: "1",
          volume: null,
          year: 2020,
          status: "matched",
          matchedComicId: 10,
          candidates: [],
        },
        {
          orderIndex: 1,
          series: "B",
          number: "2",
          volume: null,
          year: 2020,
          status: "uncertain",
          matchedComicId: null,
          candidates: [],
        },
        {
          orderIndex: 2,
          series: "C",
          number: "3",
          volume: null,
          year: 2020,
          status: "missing",
          matchedComicId: null,
          candidates: [],
        },
        {
          orderIndex: 3,
          series: "A",
          number: "1",
          volume: null,
          year: 2020,
          status: "matched",
          matchedComicId: 10,
          candidates: [],
        },
      ],
    };

    const ids = buildOrderedCblComicIds(preview, { 1: 42 });
    expect(ids).toEqual([10, 42]);

    // User can also skip a matched row explicitly
    const skipped = buildOrderedCblComicIds(preview, { 0: null, 1: 42, 3: null });
    expect(skipped).toEqual([42]);
  });
});
