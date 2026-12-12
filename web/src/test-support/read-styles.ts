// @ts-expect-error Node modules are available to Vitest, outside the browser bundle.
import { readFileSync } from "node:fs";

/** Keep cascade order identical to the production entry point. */
export function readStyles(): string {
  const read = (file: string): string => readFileSync("web/src/" + file, "utf8");
  return read("styles.css").replace(/@import "\.\/([^"]+)";/g, (_, file) => read(file));
}
