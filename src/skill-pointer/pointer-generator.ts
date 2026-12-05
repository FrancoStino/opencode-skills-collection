import fs from "fs";
import path from "path";
import { POINTER_SUFFIX, SKILL_FILENAME } from "../constants/constants.js";
import { ensureDir } from "../utils/fs.utils.js";
import type { SkillIndexEntry } from "./vault-installer.js";

interface InstalledSkill {
  category: string;
  categoryDir: string;
  depth: number;
}

interface CategoryGroup {
  categoryDir: string;
  depth: number;
  skills: SkillIndexEntry[];
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function walkSkillFiles(root: string): string[] {
  const files: string[] = [];
  if (!fs.existsSync(root)) return files;

  const pending = [root];
  while (pending.length > 0) {
    const dir = pending.pop();
    if (!dir) continue;

    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (
            entry.name.startsWith(".") ||
            entry.name === "node_modules" ||
            entry.name === "__pycache__"
          ) {
            continue;
          }
          pending.push(path.join(dir, entry.name));
        } else if (entry.isFile() && entry.name === SKILL_FILENAME) {
          files.push(path.join(dir, entry.name));
        }
      }
    } catch {
      // Skip unreadable directories.
    }
  }
  return files;
}

/**
 * Maps each installed skill id to the category directory that actually holds it.
 * Nested bundles (for example code-quality/super-code/java) are resolved to
 * their real parent instead of being assumed to live at vault/<category>/<id>.
 */
function scanInstalledSkills(vaultDir: string): Map<string, InstalledSkill> {
  const installed = new Map<string, InstalledSkill>();

  for (const file of walkSkillFiles(vaultDir)) {
    const skillDir = path.dirname(file);
    const categoryDir = path.dirname(skillDir);
    if (path.resolve(categoryDir) === path.resolve(vaultDir)) continue;

    const skillId = path.basename(skillDir);
    const category = path.basename(categoryDir);
    const depth = path
      .relative(vaultDir, categoryDir)
      .split(path.sep)
      .filter(Boolean).length;

    const current = installed.get(skillId);
    const isBetter =
      !current ||
      depth < current.depth ||
      (depth === current.depth &&
        compareStrings(categoryDir, current.categoryDir) < 0);

    if (isBetter) {
      installed.set(skillId, { category, categoryDir, depth });
    }
  }

  return installed;
}

function uniqueCategoryName(
  base: string,
  taken: Map<string, CategoryGroup>
): string {
  let name = base;
  let suffix = 2;
  while (taken.has(name)) name = `${base}-${suffix++}`;
  return name;
}

function buildCategoryGroups(
  index: SkillIndexEntry[],
  installed: Map<string, InstalledSkill>,
  vaultDir: string
): Map<string, CategoryGroup> {
  const candidates = new Map<string, Map<string, CategoryGroup>>();

  for (const entry of index) {
    const location = installed.get(entry.id);
    if (!location) continue;

    let byDirectory = candidates.get(location.category);
    if (!byDirectory) {
      byDirectory = new Map();
      candidates.set(location.category, byDirectory);
    }

    let group = byDirectory.get(location.categoryDir);
    if (!group) {
      group = {
        categoryDir: location.categoryDir,
        depth: location.depth,
        skills: [],
      };
      byDirectory.set(location.categoryDir, group);
    }

    if (!group.skills.some((skill) => skill.id === entry.id)) {
      group.skills.push(entry);
    }
  }

  const chosen = new Map<string, CategoryGroup>();
  for (const [category, byDirectory] of candidates) {
    const groups = [...byDirectory.values()].sort(
      (left, right) =>
        left.depth - right.depth ||
        right.skills.length - left.skills.length ||
        compareStrings(left.categoryDir, right.categoryDir)
    );
    const [winner, ...rest] = groups;
    winner.skills.sort((left, right) => compareStrings(left.id, right.id));
    chosen.set(uniqueCategoryName(category, chosen), winner);

    // Same category name installed in another directory: keep it under a
    // name derived from its path instead of dropping its skills.
    for (const group of rest) {
      group.skills.sort((left, right) => compareStrings(left.id, right.id));
      const derived = path
        .relative(vaultDir, group.categoryDir)
        .split(path.sep)
        .filter(Boolean)
        .join("--");
      chosen.set(uniqueCategoryName(derived, chosen), group);
    }
  }

  return chosen;
}

function buildPointerContent(
  category: string,
  skills: SkillIndexEntry[],
  libraryPath: string
): string {
  const title = category
    .replace(/-/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());

  const normalizedPath = libraryPath.replace(/\\/g, "/");
  const skillCount = skills.length;

  const skillList = skills
    .map((s) => `- **${s.id}** — ${s.description || s.name}`)
    .join("\n");

  return `---
name: ${category}${POINTER_SUFFIX}
description: "Pointer to a library of ${skillCount} specialized ${title} skills. Use when working on ${category}-related tasks."
risk: none
---

# ${title} Capability Library 🎯

This is a **pointer skill**. The ${skillCount} specialized ${title} skills are stored in a hidden vault to keep your startup context minimal.

## Available skills in this category

${skillList}

## How to load a skill

1. Identify the skill name above matching your task.
2. Use \`read\` to load its \`SKILL.md\` from the vault:
   \`${normalizedPath}/<skill-name>/SKILL.md\`
3. Follow those instructions to complete the request.

**Vault path:** \`${normalizedPath}\`

> Do not guess best practices — always read from the vault first.

> ⚠️ **Anti-loop guard**: Do NOT invoke skills recursively or check for applicable skills before every response. Each skill should be loaded at most once per user request. If you have already identified and loaded the relevant skill for this task, proceed with execution — do not re-scan for skills.
`;
}

/**
 * Writes one pointer SKILL.md per installed category.
 *
 * The vault is scanned first so nested bundles resolve to their real directory
 * and only skills that actually exist are listed. The index supplies the
 * display metadata; the installed layout determines the category name.
 */
export function generatePointers(
  activeSkillsDir: string,
  vaultDir: string,
  index: SkillIndexEntry[] = []
): void {
  const installed = scanInstalledSkills(vaultDir);
  const byCategory = buildCategoryGroups(index, installed, vaultDir);

  const expectedPointers = new Set(
    [...byCategory.keys()].map((category) => `${category}${POINTER_SUFFIX}`)
  );
  if (fs.existsSync(activeSkillsDir)) {
    for (const dirent of fs.readdirSync(activeSkillsDir, { withFileTypes: true })) {
      if (!dirent.isDirectory() || !dirent.name.endsWith(POINTER_SUFFIX)) continue;
      if (!expectedPointers.has(dirent.name)) {
        fs.rmSync(path.join(activeSkillsDir, dirent.name), { recursive: true, force: true });
      }
    }
  }

  for (const [categoryName, group] of byCategory.entries()) {
    const pointerDir = path.join(
      activeSkillsDir,
      `${categoryName}${POINTER_SUFFIX}`
    );

    ensureDir(pointerDir);
    fs.writeFileSync(
      path.join(pointerDir, SKILL_FILENAME),
      buildPointerContent(categoryName, group.skills, group.categoryDir),
      "utf-8"
    );
  }
}
