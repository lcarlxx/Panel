import { en, type TranslationBundle, type TranslationKey } from "./en";
import { es } from "./es";
import { fr } from "./fr";
import { ja } from "./ja";

export const TRANSLATION_BUNDLES: Record<string, TranslationBundle> = {
  en,
  es,
  fr,
  ja,
};

export interface LanguageOption {
  code: string;
  label: string;
}

export const AVAILABLE_LANGUAGES: LanguageOption[] = [
  { code: "en", label: "English" },
  { code: "es", label: "Español" },
  { code: "fr", label: "Français" },
  { code: "ja", label: "日本語" },
];

export function translate(
  lang: string,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const bundle = TRANSLATION_BUNDLES[lang] ?? TRANSLATION_BUNDLES.en;
  let value = bundle[key] ?? en[key];
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      value = value.replaceAll(`{${k}}`, String(v));
    }
  }
  return value;
}

export type { TranslationKey };
