import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import fs from "fs";
import path from "path";
import os from "os";
import { generatePointers } from "../skill-pointer/pointer-generator.js";
import type { SkillIndexEntry } from "../skill-pointer/vault-installer.js";
import { POINTER_SUFFIX, SKILL_FILENAME } from "../constants/constants.js";

function createTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ptr-gen-test-"));
}

function writeSkill(vaultDir: string, relativeDir: string, id: string): void {
  const skillDir = path.join(vaultDir, relativeDir, id);
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, SKILL_FILENAME), `# ${id}\n`, "utf-8");
}

function entry(id: string, category: string, description?: string): SkillIndexEntry {
  return {
    id,
    category,
    name: id,
    description: description ?? `${id} skill`,
  };
}

function pointerPath(activeDir: string, category: string): string {
  return path.join(activeDir, `${category}${POINTER_SUFFIX}`, SKILL_FILENAME);
}

function readPointer(activeDir: string, category: string): string {
  return fs.readFileSync(pointerPath(activeDir, category), "utf-8");
}

function normalized(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

describe("Pointer Generator", () => {
  let activeDir: string;
  let vaultDir: string;

  beforeEach(() => {
    activeDir = createTmpDir();
    vaultDir = createTmpDir();
  });

  afterEach(() => {
    fs.rmSync(activeDir, { recursive: true, force: true });
    fs.rmSync(vaultDir, { recursive: true, force: true });
  });

  test("generates pointer file for an installed category", () => {
    writeSkill(vaultDir, "backend-dev", "laravel-expert");

    const index: SkillIndexEntry[] = [
      entry("laravel-expert", "backend-dev", "Laravel framework skills"),
    ];

    generatePointers(activeDir, vaultDir, index);

    expect(fs.existsSync(pointerPath(activeDir, "backend-dev"))).toBe(true);

    const content = readPointer(activeDir, "backend-dev");
    expect(content).toContain("laravel-expert");
    expect(content).toContain("Laravel framework skills");
    expect(content).toContain("1 specialized");
    expect(content).toContain("`read`");
    expect(content).not.toContain("view_file");
    expect(content).not.toContain("list_dir");
  });

  test("does not generate pointers when index is empty even if vault has subdirs", () => {
    fs.mkdirSync(path.join(vaultDir, "uncategorized", "some-skill"), { recursive: true });
    fs.mkdirSync(path.join(vaultDir, "uncategorized", "another-skill"), { recursive: true });

    generatePointers(activeDir, vaultDir, []);

    expect(fs.existsSync(pointerPath(activeDir, "uncategorized"))).toBe(false);
  });

  test("skips categories whose skills are not installed", () => {
    generatePointers(activeDir, vaultDir, [
      entry("missing-skill", "ai-powered seo"),
    ]);

    expect(fs.existsSync(pointerPath(activeDir, "ai-powered seo"))).toBe(false);
  });

  test("lists only skills that exist in the vault", () => {
    writeSkill(vaultDir, "backend-dev", "installed-skill");

    generatePointers(activeDir, vaultDir, [
      entry("installed-skill", "backend-dev", "Installed skill"),
      entry("missing-skill", "backend-dev", "Missing skill"),
    ]);

    const content = readPointer(activeDir, "backend-dev");
    expect(content).toContain("**installed-skill**");
    expect(content).not.toContain("**missing-skill**");
    expect(content).toContain("1 specialized");
  });

  test("resolves nested bundle categories to their real vault path", () => {
    writeSkill(vaultDir, "code-quality", "super-code");
    writeSkill(vaultDir, path.join("code-quality", "super-code"), "java");

    generatePointers(activeDir, vaultDir, [
      entry("super-code", "code-quality", "Standing house style"),
      entry("java", "super-code", "Java guidelines"),
    ]);

    const superCode = readPointer(activeDir, "super-code");
    expect(superCode).toContain(
      `**Vault path:** \`${normalized(
        path.join(vaultDir, "code-quality", "super-code")
      )}\``
    );
    expect(superCode).toContain("**java**");
    expect(superCode).toContain("1 specialized");

    const codeQuality = readPointer(activeDir, "code-quality");
    expect(codeQuality).toContain(
      `**Vault path:** \`${normalized(path.join(vaultDir, "code-quality"))}\``
    );
    expect(codeQuality).toContain("**super-code**");
  });

  test("keeps the category name from the installed layout when it differs from the index", () => {
    writeSkill(
      vaultDir,
      path.join("agent-orchestration", "idea-evaluator"),
      "idea-evaluator-con"
    );

    generatePointers(activeDir, vaultDir, [
      entry("idea-evaluator-con", "agent-orchestration"),
    ]);

    const content = readPointer(activeDir, "idea-evaluator");
    expect(content).toContain("**idea-evaluator-con**");
    expect(content).toContain(
      `**Vault path:** \`${normalized(
        path.join(vaultDir, "agent-orchestration", "idea-evaluator")
      )}\``
    );
    expect(fs.existsSync(pointerPath(activeDir, "agent-orchestration"))).toBe(false);
  });

  test("keeps both directories when a category name appears twice", () => {
    writeSkill(vaultDir, "app-builder", "top-level-skill");
    writeSkill(vaultDir, path.join("ai-ml", "app-builder"), "templates");

    generatePointers(activeDir, vaultDir, [
      entry("top-level-skill", "app-builder"),
      entry("templates", "app-builder"),
    ]);

    const topLevel = readPointer(activeDir, "app-builder");
    expect(topLevel).toContain(
      `**Vault path:** \`${normalized(path.join(vaultDir, "app-builder"))}\``
    );
    expect(topLevel).toContain("**top-level-skill**");
    expect(topLevel).not.toContain("**templates**");

    const nested = readPointer(activeDir, "ai-ml--app-builder");
    expect(nested).toContain(
      `**Vault path:** \`${normalized(
        path.join(vaultDir, "ai-ml", "app-builder")
      )}\``
    );
    expect(nested).toContain("**templates**");
    expect(nested).not.toContain("**top-level-skill**");
  });

  test("removes stale pointers for categories with no installed skills", () => {
    writeSkill(vaultDir, "backend-dev", "laravel-expert");

    const stalePointer = path.join(activeDir, `ghost${POINTER_SUFFIX}`);
    fs.mkdirSync(stalePointer, { recursive: true });
    fs.writeFileSync(
      path.join(stalePointer, SKILL_FILENAME),
      "---\nname: ghost-category-pointer\n---\n",
      "utf-8"
    );

    generatePointers(activeDir, vaultDir, [
      entry("laravel-expert", "backend-dev"),
    ]);

    expect(fs.existsSync(stalePointer)).toBe(false);
    expect(fs.existsSync(pointerPath(activeDir, "backend-dev"))).toBe(true);
  });
});
