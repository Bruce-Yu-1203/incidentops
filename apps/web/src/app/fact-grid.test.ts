import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// Regression: on the approval page a long "Requested by" run ID overflowed into
// the "Target revision" column. Fact-grid cells must be allowed to shrink and wrap.
describe("fact-grid cells", () => {
  const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");
  const rule = /\.fact-grid > div \{([^}]*)\}/.exec(css)?.[1] ?? "";

  it("can shrink below their content width", () => {
    expect(rule).toMatch(/min-width:\s*0;/);
  });

  it("wrap long unbroken values such as run IDs", () => {
    expect(rule).toMatch(/overflow-wrap:\s*anywhere;/);
  });
});
