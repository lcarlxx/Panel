import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SearchDrawer } from "./SearchDrawer";

describe("SearchDrawer", () => {
  it("renders search input and pausable OCR start/pause controls", () => {
    render(
      <SearchDrawer
        comicId={5}
        totalPages={24}
        lang="en"
        onJumpToPage={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText("Indexed 0 / 24 pages")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Index \/ OCR Pages/i }));
    expect(screen.getByRole("button", { name: /Pause OCR/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Pause OCR/i }));
    expect(screen.getByRole("button", { name: /Resume OCR/i })).toBeTruthy();
  });
});
