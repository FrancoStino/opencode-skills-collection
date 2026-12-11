import fs from "node:fs";
import path from "node:path";

const [upstream, destination] = process.argv.slice(2);
const root = fs.realpathSync(path.join(upstream, "skills"));
const index = JSON.parse(fs.readFileSync(path.join(upstream, "skills_index.json"), "utf8"));
const ids = new Set();

for (const entry of index) {
  if (!/^[a-zA-Z0-9._-]+$/.test(entry.id) || entry.id === "." || entry.id === ".." || ids.has(entry.id)) throw new Error(`Invalid or duplicate skill ID: ${entry.id}`);
  ids.add(entry.id);
  const source = path.resolve(upstream, entry.path);
  const realSource = fs.realpathSync(source);
  if (fs.lstatSync(source).isSymbolicLink() || !realSource.startsWith(root + path.sep) || !fs.existsSync(path.join(realSource, "SKILL.md"))) throw new Error(`Invalid skill path: ${entry.path}`);
  fs.cpSync(realSource, path.join(destination, entry.id), {
    recursive: true,
    filter(src) {
      if (fs.lstatSync(src).isSymbolicLink()) throw new Error(`Symlink in skill: ${src}`);
      return true;
    },
  });
}
