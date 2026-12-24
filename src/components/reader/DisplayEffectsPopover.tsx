import type { ImageAdjustments, PaperStockMode } from "../../types/panel";
import { DEFAULT_IMAGE_ADJUSTMENTS } from "../../types/panel";
import { translate } from "../../i18n";

interface DisplayEffectsPopoverProps {
  lang: string;
  paperStock: PaperStockMode;
  adjustments: ImageAdjustments;
  autoCrop?: boolean;
  onChangePaperStock: (mode: PaperStockMode) => void;
  onChangeAdjustments: (next: ImageAdjustments) => void;
  onToggleAutoCrop?: () => void;
  onClose: () => void;
}

export function DisplayEffectsPopover({
  lang,
  paperStock,
  adjustments,
  autoCrop = false,
  onChangePaperStock,
  onChangeAdjustments,
  onToggleAutoCrop,
  onClose,
}: DisplayEffectsPopoverProps) {
  const patch = (partial: Partial<ImageAdjustments>) =>
    onChangeAdjustments({ ...adjustments, ...partial });

  return (
    <aside
      className="search-drawer"
      aria-label={translate(lang, "displayEffects")}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong style={{ fontFamily: "var(--font-display)", textTransform: "uppercase" }}>
          {translate(lang, "displayEffects")}
        </strong>
        <button type="button" className="chip" onClick={onClose}>
          {translate(lang, "close")}
        </button>
      </div>

      {/* Paper Stock toggle */}
      <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
        <span className="meta-filter-label">{translate(lang, "paperStockLabel")}</span>
        <div className="chip-row" role="group" aria-label={translate(lang, "paperStockLabel")}>
          {(
            [
              { value: "raw", label: translate(lang, "paperRaw") },
              { value: "newsprint", label: translate(lang, "paperNewsprint") },
              { value: "glossy", label: translate(lang, "paperGlossy") },
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              className="chip"
              aria-pressed={paperStock === opt.value}
              onClick={() => onChangePaperStock(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Image adjustments */}
      <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
        <span className="meta-filter-label">{translate(lang, "adjustmentsLabel")}</span>

        <div className="field-row">
          <label htmlFor="adj-brightness">
            {translate(lang, "brightnessLabel")} ({adjustments.brightness}%)
          </label>
          <input
            id="adj-brightness"
            type="range"
            min={50}
            max={150}
            step={5}
            value={adjustments.brightness}
            onChange={(e) => patch({ brightness: Number(e.target.value) })}
            style={{ width: "160px", accentColor: "var(--spot-color, var(--accent))" }}
          />
        </div>

        <div className="field-row">
          <label htmlFor="adj-contrast">
            {translate(lang, "contrastLabel")} ({adjustments.contrast}%)
          </label>
          <input
            id="adj-contrast"
            type="range"
            min={50}
            max={150}
            step={5}
            value={adjustments.contrast}
            onChange={(e) => patch({ contrast: Number(e.target.value) })}
            style={{ width: "160px", accentColor: "var(--spot-color, var(--accent))" }}
          />
        </div>

        <div className="chip-row">
          <button
            type="button"
            className="chip"
            aria-pressed={adjustments.grayscale}
            onClick={() => patch({ grayscale: !adjustments.grayscale })}
          >
            {translate(lang, "grayscaleLabel")}
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={adjustments.invert}
            onClick={() => patch({ invert: !adjustments.invert })}
          >
            {translate(lang, "invertLabel")}
          </button>
          {onToggleAutoCrop && (
            <button
              type="button"
              className="chip"
              aria-pressed={autoCrop}
              onClick={onToggleAutoCrop}
            >
              {translate(lang, "autoCropLabel")}
            </button>
          )}
          <button
            type="button"
            className="chip"
            onClick={() => {
              onChangePaperStock("raw");
              onChangeAdjustments({ ...DEFAULT_IMAGE_ADJUSTMENTS });
              if (autoCrop && onToggleAutoCrop) onToggleAutoCrop();
            }}
          >
            {translate(lang, "resetAdjustments")}
          </button>
        </div>
      </div>
    </aside>
  );
}
