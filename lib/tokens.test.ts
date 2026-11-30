import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The token contract: a colour is written exactly once, in app/tokens.css. Everything
 * else — global CSS, components, algorithm metadata — names a token. This is what lets
 * the phosphor (or any state colour) be changed in one place.
 */
const root = path.resolve(__dirname, "..");
const LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab)\(/g;

function files(dir: string, exts: string[]): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return files(rel, exts);
    return exts.some((x) => e.name.endsWith(x)) && !e.name.includes(".test.") ? [rel] : [];
  });
}

/** Inline SVG data URLs carry their own markup (`%23id`, matrix numbers) — not colours we author. */
const strip = (src: string) => src.replace(/url\("data:[^"]*"\)/g, "").replace(/&#\d+;/g, "");

describe("token contract", () => {
  const sources = [
    "app/crt.css",
    "app/app.css",
    ...files("app", [".tsx"]),
    ...files("components", [".tsx"]),
    ...files("lib", [".ts"]),
  ];

  it("checks the files that draw the interface", () => {
    expect(sources.length).toBeGreaterThan(8);
    expect(sources).toContain("app/app.css");
  });

  it.each(sources)("%s names tokens, never a literal colour", (file) => {
    const src = strip(fs.readFileSync(path.join(root, file), "utf8"));
    const hits = src.split("\n").flatMap((line, i) => (line.match(LITERAL) ? [`${i + 1}: ${line.trim().slice(0, 100)}`] : []));
    expect(hits).toEqual([]);
  });

  it("derives every tint from its base token instead of retyping the colour", () => {
    const tokens = fs.readFileSync(path.join(root, "app/tokens.css"), "utf8");
    expect(tokens.match(/\brgba?\(/g)).toBeNull();
    for (const t of ["--phosphor-faint", "--phosphor-line", "--phosphor-grid", "--phosphor-wire"]) {
      expect(tokens).toMatch(new RegExp(`${t}:\\s*color-mix\\(`));
    }
  });

  it("fills are shades of their state colour (same hue, lower lightness), never the colour at low opacity", () => {
    const tokens = fs.readFileSync(path.join(root, "app/tokens.css"), "utf8");
    for (const state of ["idle", "compare", "swap", "sorted"]) {
      for (const step of ["dim", "low"]) {
        expect(tokens).toMatch(new RegExp(`--${state}-${step}:\\s*oklch\\(from var\\(--${state}\\) 0\\.\\d+ calc\\(c \\* 0\\.\\d+\\) (h|calc\\(h - \\d+\\))\\)`));
      }
    }
    expect(tokens).not.toMatch(/--(idle|compare|swap|sorted)-(dim|low):[^;]*transparent/);
  });
});
