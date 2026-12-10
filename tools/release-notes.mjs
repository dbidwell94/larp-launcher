// Prints the notes for one version from CHANGELOG.md: its section, without the heading.
// Usage: node tools/release-notes.mjs <version> [changelog]
// Fails if the version has no section, or an empty one.
import { readFileSync } from "node:fs";

const [version, file = "CHANGELOG.md"] = process.argv.slice(2);
if (!version) {
  console.error("Usage: node tools/release-notes.mjs <version> [changelog]");
  process.exit(2);
}
const wanted = version.replace(/^v/, "");
const lines = readFileSync(file, "utf8").split(/\r?\n/);
const heading = /^## \[([^\]]+)\]/;

const start = lines.findIndex((l) => heading.exec(l)?.[1] === wanted);
if (start < 0) {
  console.error(`${file} has no section for ${wanted} (a "## [${wanted}] - <date>" heading).`);
  process.exit(1);
}
let end = lines.findIndex((l, i) => i > start && (heading.test(l) || /^\[[^\]]+\]:\s/.test(l)));
if (end < 0) end = lines.length;

const notes = lines.slice(start + 1, end).join("\n").trim();
if (!notes) {
  console.error(`The ${wanted} section of ${file} is empty.`);
  process.exit(1);
}
console.log(notes);
