import { en, type TranslationBundle, type TranslationKey } from "./en";

const bundles: Record<string, TranslationBundle> = {
  en,
};

export interface LanguageOption {
  code: string;
  label: string;
}

export const AVAILABLE_LANGUAGES: LanguageOption[] = [
  { code: "en", label: "English" },
];

export function translate(
  lang: string,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const bundle = bundles[lang] ?? bundles.en;
  let value = bundle[key] ?? en[key];
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      value = value.replaceAll(`{${k}}`, String(v));
    }
  }
  return value;
}

export type { TranslationKey };
