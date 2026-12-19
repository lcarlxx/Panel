import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ThumbArcMenu } from "./ThumbArcMenu";

function renderMenu(overrides: Partial<Parameters<typeof ThumbArcMenu>[0]> = {}) {
  const props = {
    lang: "en",
    hudVisible: true,
    layout: "single" as const,
    fitMode: "fit-screen" as const,
    direction: "ltr" as const,
    isBookmarked: false,
    isFullscreen: false,
    onCycleLayout: vi.fn(),
    onCycleFit: vi.fn(),
    onToggleDirection: vi.fn(),
    onToggleBookmark: vi.fn(),
    onToggleFullscreen: vi.fn(),
    onExit: vi.fn(),
    ...overrides,
  };
  render(<ThumbArcMenu {...props} />);
  return props;
}

describe("ThumbArcMenu", () => {
  it("opens on tap, runs the chosen action, and closes", () => {
    const props = renderMenu();

    // Closed at first: no menu items.
    expect(screen.queryByRole("menu")).toBeNull();

    const fab = screen.getByRole("button", { name: /thumb|menu/i });
    fireEvent.click(fab);
    expect(screen.getByRole("menu")).toBeTruthy();

    // Clicking the bookmark item runs its handler and dismisses the ring.
    fireEvent.click(screen.getByRole("menuitem", { name: /BM/ }));
    expect(props.onToggleBookmark).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("reflects state in its labels", () => {
    renderMenu({ isBookmarked: true, isFullscreen: true, direction: "rtl" });
    fireEvent.click(screen.getByRole("button", { name: /thumb|menu/i }));
    expect(screen.getByRole("menuitem", { name: /★ BM/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /EXIT FS/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "RTL" })).toBeTruthy();
  });

  it("every menu target is a keyboard-focusable button", () => {
    renderMenu();
    fireEvent.click(screen.getByRole("button", { name: /thumb|menu/i }));
    for (const item of screen.getAllByRole("menuitem")) {
      expect(item.tagName).toBe("BUTTON");
    }
  });
});
