import { existsSync } from "node:fs";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NOTE_COUNT = 10_000;
const NOTES_PER_FOLDER = 20;
const RESOLVED_LINKS_PER_NOTE = 10;
const DEFAULT_OUTPUT = ".tmp/test-vault";

const noteName = (index) => `Note ${String(index).padStart(5, "0")}`;
const noteFolder = (index) => `notes/Group ${String(Math.floor(index / NOTES_PER_FOLDER)).padStart(3, "0")}`;
const noteLink = (index) => `[[${noteFolder(index)}/${noteName(index)}]]`;
const noteTarget = (index) => ((index % NOTE_COUNT) + NOTE_COUNT) % NOTE_COUNT;

const fileProperties = ["name", "path", "folder", "extension", "ctime", "mtime", "size", "tags", "links", "backlinks"];
const propertyNames = ["sequence", "weight", "enabled", "day", "fixture", "status", "category", "tags"];
const fileColumns = fileProperties.map((property) => `  - key: file-${property}
    type: file
    property: ${property}`);
const propertyColumns = propertyNames.map((property) => `  - key: property-${property}
    type: property
    property: ${property}`);
const linkedColumns = ["first", "second"].map((key) => `  - key: linked-${key}
    type: linked-notes
    direction: outgoing`);
const matrixSource = `version: 2
type: matrix
name: Reference projection
rows:
  query:
    properties:
      - property: sequence
        operator: lt
        value: 100
columns:
${[...fileColumns, ...propertyColumns, ...linkedColumns].join("\n")}
`;

const highDegreeMatrixSource = `version: 2
type: matrix
name: High degree relation
rows:
  query:
    nameContains: "Note 00000"
columns:
  - key: name
    type: file
    property: name
  - key: related
    type: relation
    direction: undirected
    match: contains
`;

const lifecycleMatrixSource = `version: 2
type: matrix
name: Lifecycle relations
rows:
  query:
    properties:
      - property: sequence
        operator: lt
        value: 5
columns:
  - key: name
    type: file
    property: name
  - key: related
    type: relation
    direction: undirected
    match: contains
`;

const noteSource = (index) => {
	const bodyTargets = [
		noteTarget(index + 3),
		noteTarget(index * 17 + 19),
		noteTarget(index * 257 + 1009),
		Math.floor(index / 2),
		0,
		noteTarget(index + 1024),
		noteTarget(index * 4093 + 7919),
		noteTarget(index + 3),
	];
	const month = String((index % 12) + 1).padStart(2, "0");
	const day = String((index % 28) + 1).padStart(2, "0");
	const lines = [
		"---",
		"related:",
		`  - "${noteLink(noteTarget(index + 1))}"`,
		`  - "${noteLink(noteTarget(index + 257))}"`,
		"fixture: performance",
		`status: ${index % 3 === 0 ? "reviewed" : "draft"}`,
		`category: category-${index % 8}`,
		`sequence: ${index}`,
		`weight: ${(index % 100) / 10}`,
		`enabled: ${index % 2 === 0}`,
		`day: 2024-${month}-${day}`,
		"tags:",
		"  - hyperrelate-fixture",
		`  - group-${index % 16}`,
		"---",
		"",
		`# ${noteName(index)}`,
		"",
		...bodyTargets.map((target) => `- ${noteLink(target)}`),
	];
	if (index === NOTE_COUNT - 1) {
		lines.push("- [[Missing Fixture Note]]");
	}
	return `${lines.join("\n")}\n`;
};

const args = process.argv.slice(2);
if (args.length > 1 || args[0] === "--help") {
	console.log(`Usage: npm run generate:test-vault -- [output-directory]\n\nDefault output: ${DEFAULT_OUTPUT}`);
	process.exit(args.length > 1 ? 1 : 0);
}

const outputPath = resolve(args[0] ?? DEFAULT_OUTPUT);
if (existsSync(outputPath)) {
	throw new Error(`Output already exists: ${outputPath}. Choose a new path or remove the old generated vault first.`);
}

await mkdir(dirname(outputPath), { recursive: true });
await mkdir(outputPath);
await mkdir(join(outputPath, "notes"));
const pluginsPath = join(outputPath, ".obsidian", "plugins");
await mkdir(pluginsPath, { recursive: true });
await symlink(relative(pluginsPath, PROJECT_ROOT), join(pluginsPath, "hyperrelate"), "dir");
await writeFile(join(outputPath, ".obsidian", "community-plugins.json"), `${JSON.stringify(["hyperrelate"], null, 2)}\n`, "utf8");

let deepFolder = join(outputPath, "structure", "deep");
for (let level = 1; level <= 12; level += 1) {
	deepFolder = join(deepFolder, `Level ${String(level).padStart(2, "0")}`);
	await mkdir(join(deepFolder, `Empty branch ${level % 3}`), { recursive: true });
}
await mkdir(join(deepFolder, "Empty leaf"), { recursive: true });
for (let index = 0; index < 20; index += 1) {
	await mkdir(join(outputPath, "structure", "empty", `Empty ${String(index).padStart(2, "0")}`), { recursive: true });
}

for (let index = 0; index < NOTE_COUNT; index += 1) {
	if (index % NOTES_PER_FOLDER === 0) {
		await mkdir(join(outputPath, noteFolder(index)), { recursive: true });
	}
	await writeFile(join(outputPath, noteFolder(index), `${noteName(index)}.md`), noteSource(index), "utf8");
}
await writeFile(join(outputPath, "Performance Matrix.hr"), matrixSource, "utf8");
await writeFile(join(outputPath, "High Degree Matrix.hr"), highDegreeMatrixSource, "utf8");
await writeFile(join(outputPath, "Lifecycle Matrix.hr"), lifecycleMatrixSource, "utf8");

console.log(`Generated ${NOTE_COUNT} notes and ${NOTE_COUNT * RESOLVED_LINKS_PER_NOTE} resolved link occurrences.`);
console.log("Added a 100-row, 20-column projection, high-degree and lifecycle matrices, deep branches, and empty folders.");
console.log(`Grouped notes into folders of ${NOTES_PER_FOLDER}; folder position defines hierarchy and related links remain ordinary links.`);
console.log("Added one unresolved link and repeated resolved links without counting the unresolved link as resolved.");
console.log(outputPath);
