import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "./App";

describe("App", () => {
  it("renders Panel library shell and opens Settings modal", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Panel" })).toBeTruthy();
    expect(screen.getByText("Your longbox is empty")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
  });
});
