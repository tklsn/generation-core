import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isStructuredToolResultAcceptable, parsePartialJson } from "../src/index.js";

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith(".ts") ? [p] : [];
  });
}

describe("independência do pacote", () => {
  it("o código fonte não importa Electron, Dexie, Prisma nem usa window/localStorage/indexedDB", () => {
    const banned =
      /(from\s+["'](electron|dexie|@prisma\/[^"']*|vue)["'])|\bwindow\.|\blocalStorage\b|\bindexedDB\b|\bdocument\./;
    for (const file of sources(join(import.meta.dirname, "../src"))) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(banned);
    }
  });

  it("não há chaves de API nos fontes", () => {
    for (const file of [...sources(join(import.meta.dirname, "../src")), ...sources(join(import.meta.dirname))]) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/sk-[A-Za-z0-9]{20,}|sk-ant-[A-Za-z0-9-]{10,}/);
    }
  });
});

describe("json", () => {
  const tool = { name: "t", parameters: { type: "object", properties: { a: { type: "string" } }, required: ["a"] } };

  it("valida o resultado de uma tool", () => {
    expect(isStructuredToolResultAcceptable('{"a":"x"}', tool)).toBe(true);
    expect(isStructuredToolResultAcceptable('{"a":""}', tool)).toBe(false);
    expect(isStructuredToolResultAcceptable("não é json", tool)).toBe(false);
    expect(isStructuredToolResultAcceptable('texto antes {"a":"x"} depois', tool)).toBe(true);
  });

  it("lê JSON parcial de streaming", () => {
    expect(parsePartialJson('{"a":"ol')).toEqual({ a: "ol" });
    expect(parsePartialJson('{"a":[1,2,')).toEqual({ a: [1, 2] });
    expect(parsePartialJson("texto")).toBeNull();
  });
});
