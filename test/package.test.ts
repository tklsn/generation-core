import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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
