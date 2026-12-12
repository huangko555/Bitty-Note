import { readStyles } from "./test-support/read-styles";
import { describe, expect, it } from "vitest";

const styles = readStyles();

describe("note background interaction colors", () => {
  it("derives interaction states from a matching color for every tinted note", () => {
    for (const background of ["sand", "peach", "rose", "lavender", "sky", "mint", "gray"]) {
      const selector = `:is([data-note-background="${background}"], [data-background="${background}"])`;
      const colors = ["", '[data-theme="dark"] '].map((theme) => {
        const rule = styles.split(`\n${theme}${selector} {`)[1]?.split("}")[0] ?? "";
        return ["sheet", "swatch", "accent"].map((role) => {
          const color = rule.match(new RegExp(`--note-${role}: (#[0-9a-f]{6});`, "i"))?.[1];
          expect(color, `${theme}${background} ${role}`).toBeDefined();
          return color;
        });
      });
      expect(new Set(colors.flat()).size).toBe(6);
    }
    expect(styles).toMatch(
      /\.app-shell\[data-note-background\][^{]*{[^}]*--note-background:\s*var\(--note-sheet\)[^}]*--note-state-color:\s*var\(--note-accent\)/,
    );
    expect(styles).toMatch(
      /\.app-shell\[data-note-background\]:not\(\[data-note-background="default"\]\)[^{]*{[^}]*--control-hover-bg:[^}]*--control-pressed-bg:[^}]*--control-selected-bg:[^}]*--control-subtle-hover-bg:[^}]*--control-subtle-pressed-bg:/,
    );
  });

  it("uses the themed states for note controls without recoloring strong or dangerous states", () => {
    expect(styles).toMatch(/\.window-button:hover,[^}]*background:\s*var\(--control-hover-bg\)/);
    expect(styles).toMatch(/\.format-toolbar button:active\s*{[^}]*background:\s*var\(--control-pressed-bg\)/);
    expect(styles).toMatch(/\.format-toolbar button\.is-active\s*{[^}]*background:\s*var\(--control-selected-bg\)/);
    expect(styles).toMatch(/\.row-insert-button:hover,[^}]*background:\s*var\(--control-subtle-hover-bg\)/);
    expect(styles).not.toMatch(/\.window-button\.is-active\s*{[^}]*background:\s*var\(--ink\)/);
    expect(styles).toMatch(/\.note-menu-button\.is-active:hover\s*{[^}]*background:\s*var\(--control-selected-bg\)/);
    expect(styles).toMatch(/\.button\.danger\s*{[^}]*background:\s*var\(--danger\)/);
  });

  it("themes text selection and editor popovers", () => {
    expect(styles).toMatch(/--text-highlight-red:\s*#ffc4c4/i);
    expect(styles).toMatch(/--text-highlight-yellow:\s*#ffe176/i);
    expect(styles).toMatch(/--text-highlight-blue:\s*#b9d5ff/i);
    expect(styles).toMatch(/--text-highlight-green:\s*#bfe7b7/i);
    expect(styles).toMatch(
      /\.app-shell\[data-note-background\]:not\(\[data-note-background="default"\]\)[^{]*{[^}]*--editor-selection-bg:[^}]*--editor-popover-bg:/,
    );
    expect(styles).toMatch(
      /\.ProseMirror ::selection\s*{[^}]*background-color:\s*var\(--editor-selection-bg\)/,
    );
    expect(styles).toMatch(
      /\.highlight-color-palette\s*{[^}]*background:\s*var\(--editor-popover-bg\)/,
    );
    expect(styles).toMatch(
      /\.editor-settings-popover\s*{[^}]*background:\s*var\(--editor-popover-bg\)/,
    );
  });

  it("keeps the note title and format bars on the same background as the editor", () => {
    expect(styles).toMatch(
      /\.app-shell\[data-note-background\]:not\(\[data-note-background="default"\]\) \.title-bar,\s*\.app-shell\[data-note-background\]:not\(\[data-note-background="default"\]\) \.format-toolbar\s*{\s*background:\s*var\(--note-background\)/,
    );
  });

  it("gives tinted home and archive cards matching action states", () => {
    expect(styles).toMatch(
      /\.note-card\[data-note-background\][^{]*{[^}]*--note-background:\s*var\(--note-swatch\)[^}]*--note-state-color:\s*var\(--note-accent\)/,
    );
    expect(styles).toMatch(
      /\.note-card\[data-note-background\]:not\(\[data-note-background="default"\]\)\s*{[^}]*--control-hover-bg:[^}]*--control-pressed-bg:/,
    );
    expect(styles).toMatch(/\.note-action:hover\s*{[^}]*background:\s*var\(--control-hover-bg\)/);
    expect(styles).toMatch(/\.archived-action:active\s*{[^}]*background:\s*var\(--control-pressed-bg\)/);
  });

  it("keeps default cards flat and shows chosen colors as a raised lower edge", () => {
    expect(styles).toMatch(
      /\.note-card\s*{[^}]*--note-background:\s*var\(--paper-deep\)[^}]*--note-face-background:\s*var\(--surface\)[^}]*background:\s*var\(--note-face-background\)[^}]*box-shadow:\s*0 1px 2px/,
    );
    expect(styles).toMatch(
      /\.note-card\[data-note-background\]:not\(\[data-note-background="default"\]\)\s*{[^}]*margin-bottom:\s*3px[^}]*box-shadow:\s*0 4px 0 var\(--note-background\),\s*0 5px 0 var\(--note-edge-line\)/,
    );
    expect(styles).not.toMatch(/\.note-card\[data-note-background="default"\]\s*{[^}]*box-shadow:/);
    expect(styles).not.toMatch(/\.note-card:hover,[^{]*{[^}]*transform:/);
  });

  it("keeps all eight round swatches and a check mark for the selected color", () => {
    expect(styles).toMatch(
      /\.note-window-menu-colors\s*{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(8,/,
    );
    expect(styles).toMatch(/\.note-background-option\s*{[^}]*border-radius:\s*50%/);
    expect(styles).toMatch(
      /\.note-background-option\[aria-checked="true"\] \.lucide-icon\s*{[^}]*opacity:\s*1/,
    );
  });
});
