import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const script = resolve("scripts/ci-copy-skills.mjs");

test("copies nested skills and rejects invalid IDs, paths and symlinks", () => {
  const dir = mkdtempSync(join(tmpdir(), "skill-sync-"));
  try {
    const upstream = join(dir, "upstream");
    const skill = join(upstream, "skills", "category", "nested");
    const destination = join(dir, "bundle");
    mkdirSync(skill, { recursive: true });
    mkdirSync(destination);
    writeFileSync(join(skill, "SKILL.md"), "skill content");
    const entry = { id: "nested", path: "skills/category/nested" };
    const run = (index: object[]) => {
      writeFileSync(join(upstream, "skills_index.json"), JSON.stringify(index));
      return spawnSync(process.execPath, [script, upstream, destination]);
    };
    expect(run([entry]).status).toBe(0);
    expect(readFileSync(join(destination, "nested", "SKILL.md"), "utf8")).toBe("skill content");
    expect(run([{ ...entry, id: "../escape" }]).status).not.toBe(0);
    expect(run([entry, entry]).status).not.toBe(0);
    expect(run([{ ...entry, path: "../outside" }]).status).not.toBe(0);
    const outside = join(dir, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "SKILL.md"), "outside");
    symlinkSync(outside, join(upstream, "skills", "escape"));
    expect(run([{ ...entry, path: "skills/escape" }]).status).not.toBe(0);
    symlinkSync(join(outside, "SKILL.md"), join(skill, "link"));
    expect(run([entry]).status).not.toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
