import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { PanelRectInput } from "../../types/panel";

interface GuidedPanelOverlayProps {
  panels: PanelRectInput[];
  activePanelIndex: number;
  editMode: boolean;
  onAddPanel: (rect: PanelRectInput) => void;
  onRemovePanel: (idx: number) => void;
  onSelectPanel: (idx: number) => void;
}

/**
 * Renders either:
 * 1) Guided View mask: dims all non-active areas to 25% opacity (75% charcoal veil)
 *    with a crisp `--spot-color` ink border around the active panel.
 * 2) Edit Mode overlay: lets the user drag directly on the page to draw numbered
 *    panel rectangles and remove individual panels.
 */
export function GuidedPanelOverlay({
  panels,
  activePanelIndex,
  editMode,
  onAddPanel,
  onRemovePanel,
  onSelectPanel,
}: GuidedPanelOverlayProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(
    null,
  );

  const toNormalized = (e: ReactPointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  if (!editMode) {
    const active = panels[activePanelIndex];
    if (!active) return null;

    // Even-odd path covers the entire 100x100 page except the active panel cutout,
    // dimming surrounding panels to 25% visual opacity (75% opaque matte charcoal veil).
    const x = active.x * 100;
    const y = active.y * 100;
    const w = active.w * 100;
    const h = active.h * 100;
    const cutoutPath = `M 0 0 H 100 V 100 H 0 Z M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`;

    return (
      <svg
        className="guided-mask-svg"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path d={cutoutPath} fill="rgba(17, 17, 17, 0.75)" fillRule="evenodd" />
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          fill="none"
          stroke="var(--spot-color, var(--accent))"
          strokeWidth="0.45"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }

  return (
    <svg
      ref={svgRef}
      className="guided-editor-svg"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        const pt = toNormalized(e);
        setDraft({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y });
      }}
      onPointerMove={(e) => {
        if (!draft) return;
        e.stopPropagation();
        const pt = toNormalized(e);
        setDraft((prev) => (prev ? { ...prev, x1: pt.x, y1: pt.y } : null));
      }}
      onPointerUp={(e) => {
        if (!draft) return;
        e.stopPropagation();
        const x = Math.min(draft.x0, draft.x1);
        const y = Math.min(draft.y0, draft.y1);
        const w = Math.abs(draft.x1 - draft.x0);
        const h = Math.abs(draft.y1 - draft.y0);
        setDraft(null);
        if (w >= 0.04 && h >= 0.04) {
          onAddPanel({
            x: Number(x.toFixed(4)),
            y: Number(y.toFixed(4)),
            w: Number(w.toFixed(4)),
            h: Number(h.toFixed(4)),
            source: "manual",
          });
        }
      }}
    >
      {panels.map((p, idx) => (
        <g key={idx}>
          <rect
            x={p.x * 100}
            y={p.y * 100}
            width={p.w * 100}
            height={p.h * 100}
            fill={
              idx === activePanelIndex
                ? "rgba(240, 196, 59, 0.22)"
                : "rgba(255, 255, 255, 0.08)"
            }
            stroke={
              idx === activePanelIndex
                ? "var(--spot-color, var(--accent))"
                : "#ffffff"
            }
            strokeWidth="0.45"
            onClick={(e) => {
              e.stopPropagation();
              onSelectPanel(idx);
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onRemovePanel(idx);
            }}
          />
          <text
            x={p.x * 100 + 1.5}
            y={p.y * 100 + 4}
            fill="#ffffff"
            fontSize="3.2"
            fontWeight="bold"
            style={{ pointerEvents: "none" }}
          >
            {idx + 1}
          </text>
        </g>
      ))}

      {draft && (
        <rect
          x={Math.min(draft.x0, draft.x1) * 100}
          y={Math.min(draft.y0, draft.y1) * 100}
          width={Math.abs(draft.x1 - draft.x0) * 100}
          height={Math.abs(draft.y1 - draft.y0) * 100}
          fill="rgba(240, 196, 59, 0.2)"
          stroke="var(--accent)"
          strokeDasharray="1.2 1.2"
          strokeWidth="0.45"
        />
      )}
    </svg>
  );
}
