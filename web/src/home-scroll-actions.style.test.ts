import { readStyles } from "./test-support/read-styles";
import { describe, expect, it } from "vitest";

const styles = readStyles();

describe("home scroll actions visual contract", () => {
  it("keeps the back-to-top button the same size as create and gives it a white surface", () => {
    expect(styles).toMatch(/\.create-button\s*{[^}]*width:\s*46px[^}]*height:\s*46px/);
    expect(styles).toMatch(
      /\.back-to-top-button\s*{[^}]*width:\s*46px[^}]*height:\s*46px[^}]*background:\s*var\(--surface\)/,
    );
    expect(styles).toMatch(
      /\.back-to-top-button \.lucide-icon\s*{[^}]*width:\s*25px[^}]*height:\s*25px[^}]*stroke-width:\s*1\.4/,
    );
    expect(styles).toMatch(/\.back-to-top-button\[hidden\]\s*{[^}]*display:\s*none/);
  });
});
