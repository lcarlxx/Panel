import { describe, expect, it } from "vitest";
import { en, type TranslationKey } from "./en";
import { AVAILABLE_LANGUAGES, TRANSLATION_BUNDLES, translate } from "./index";

function extractPlaceholders(str: string): string[] {
  return Array.from(str.matchAll(/\{(\w+)\}/g), (m) => m[1]).sort();
}

describe("i18n translation bundles", () => {
  it("provides every key and matching interpolation placeholders across all languages", () => {
    const englishKeys = Object.keys(en) as TranslationKey[];
    expect(AVAILABLE_LANGUAGES.map((l) => l.code)).toEqual(["en", "es", "fr", "ja"]);

    for (const { code } of AVAILABLE_LANGUAGES) {
      const bundle = TRANSLATION_BUNDLES[code];
      expect(bundle).toBeDefined();

      for (const key of englishKeys) {
        const val = bundle[key];
        expect(typeof val).toBe("string");
        expect(val.trim().length).toBeGreaterThan(0);
        expect(extractPlaceholders(val)).toEqual(extractPlaceholders(en[key]));
      }
    }
  });

  it("translates and interpolates cleanly in non-English locales", () => {
    expect(translate("es", "pageIndicator", { current: 2, total: 10 })).toBe("Página 2 / 10");
    expect(translate("fr", "arcProgress", { done: 3, total: 5 })).toBe("3/5 lus");
    expect(translate("ja", "ocrComplete", { total: 24 })).toBe("全 24 ページの抽出が完了");
    // Unknown locale falls back safely to English
    expect(translate("xx", "libraryTitle")).toBe("Library");
  });
});
