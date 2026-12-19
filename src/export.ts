import type { MatrixLeafColumn, MatrixProjection, MatrixRow } from "./matrix";

const scalarText = (value: unknown): string => {
	if (value === undefined || value === null) {
		return "";
	}
	if (typeof value === "string") {
		return value;
	}
	if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
		return String(value);
	}
	if (Array.isArray(value)) {
		return value.map(scalarText).join(", ");
	}
	try {
		return JSON.stringify(value) ?? "";
	} catch {
		return "Unsupported value";
	}
};

const noteLabel = (path: string): string =>
	(path.split("/").pop() ?? path).replace(/\.md$/, "");

const wikilink = (path: string, label = noteLabel(path)): string =>
	`[[${path.replace(/\.md$/, "")}|${label}]]`;

const rowName = (row: MatrixRow, link: (path: string, label: string) => string): string =>
	`${"&nbsp;".repeat(row.depth * 2)}${row.notePath ? link(row.notePath, row.label) : row.label}`;

const cellText = (
	row: MatrixRow,
	column: MatrixLeafColumn,
	link: (path: string, label: string) => string,
): string => {
	const cell = row.cells[column.id];
	if (!cell || cell.pending) {
		return "";
	}
	if (cell.kind === "file" && column.column.type === "file" && column.column.property === "name") {
		return rowName(row, link);
	}
	const results = cell.results.map((result) => link(result.path, noteLabel(result.path)));
	const value = results.length > 0 ? results.join(", ") : scalarText(cell.value);
	return [value, ...cell.diagnostics].filter((part) => part.length > 0).join("; ");
};

const markdownText = (value: string): string =>
	value
		.replace(/\\/g, "\\\\")
		.replace(/\|/g, "\\|")
		.replace(/\r?\n/g, "<br>");

const queryText = (projection: MatrixProjection): string | undefined => {
	const query = projection.query;
	return query
		? `Query: ${query.matches} ${query.matches === 1 ? "match" : "matches"}, ${query.placed} placed, ${query.rows} ${query.rows === 1 ? "row" : "rows"} after top-level filters.`
		: undefined;
};

export const matrixToMarkdown = (projection: MatrixProjection, title: string): string => {
	const lines = [`# ${title.replace(/\r?\n/g, " ")}`, ""];
	const query = queryText(projection);
	if (query) {
		lines.push(query, "");
	}
	for (const diagnostic of projection.diagnostics) {
		lines.push(`> ${diagnostic.replace(/\r?\n/g, " ")}`, "");
	}
	const headers = projection.leafColumns.map((column) => markdownText(column.label));
	lines.push(
		`| ${headers.join(" | ")} |`,
		`| ${headers.map(() => "---").join(" | ")} |`,
	);
	for (const row of projection.rows) {
		const cells = projection.leafColumns.map((column) =>
			markdownText(cellText(row, column, wikilink)),
		);
		lines.push(`| ${cells.join(" | ")} |`);
	}
	return `${lines.join("\n")}\n`;
};

const htmlText = (value: string): string =>
	value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;")
		.replace(/\r?\n/g, "<br>");

const obsidianLink = (vaultName: string) => (path: string, label: string): string => {
	const href = `obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(path)}`;
	return `<a href="${htmlText(href)}">${htmlText(label)}</a>`;
};

const cellHtml = (
	row: MatrixRow,
	column: MatrixLeafColumn,
	link: (path: string, label: string) => string,
): string => {
	const cell = row.cells[column.id];
	if (!cell || cell.pending) {
		return "";
	}
	if (cell.kind === "file" && column.column.type === "file" && column.column.property === "name") {
		const label = row.notePath ? link(row.notePath, row.label) : htmlText(row.label);
		return `${"&#160;".repeat(row.depth * 2)}${label}`;
	}
	const results = cell.results.map((result) => link(result.path, noteLabel(result.path)));
	const value = results.length > 0 ? results.join(", ") : htmlText(scalarText(cell.value));
	return [value, ...cell.diagnostics.map(htmlText)]
		.filter((part) => part.length > 0)
		.join("; ");
};

export const matrixToHtml = (
	projection: MatrixProjection,
	options: { title: string; vaultName: string },
): string => {
	const link = obsidianLink(options.vaultName);
	const query = queryText(projection);
	const diagnostics = projection.diagnostics.length > 0
		? `<ul class="diagnostics">${projection.diagnostics.map((diagnostic) => `<li>${htmlText(diagnostic)}</li>`).join("")}</ul>`
		: "";
	const headers = projection.leafColumns
		.map((column) => `<th scope="col">${htmlText(column.label)}</th>`)
		.join("");
	const rows = projection.rows.map((row) => {
		const cells = projection.leafColumns.map((column) =>
			`<td>${cellHtml(row, column, link)}</td>`,
		).join("");
		return `<tr>${cells}</tr>`;
	}).join("");
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlText(options.title)}</title>
<style>
body { font-family: sans-serif; margin: 2rem; color: #222; }
table { border-collapse: collapse; width: max-content; max-width: 100%; }
th, td { border: 1px solid #ccc; padding: .4rem; text-align: start; vertical-align: top; overflow-wrap: anywhere; }
th { background: #eee; }
a { color: #0645ad; }
.diagnostics { color: #a33; }
</style>
</head>
<body>
<h1>${htmlText(options.title)}</h1>
${query ? `<p>${htmlText(query)}</p>` : ""}
${diagnostics}
<table>
<thead><tr>${headers}</tr></thead>
<tbody>${rows}</tbody>
</table>
</body>
</html>
`;
};
