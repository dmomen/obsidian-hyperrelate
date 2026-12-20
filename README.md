<div align="center">

# HyperRelate

**Hierarchical, editable matrices for native Obsidian notes, properties, and links.**

![Version](https://img.shields.io/badge/version-1.0.3-7c3aed)
![Obsidian](https://img.shields.io/badge/Obsidian-1.13.0%2B-7c3aed)
![Platform](https://img.shields.io/badge/platform-desktop-6e56cf)

</div>

HyperRelate turns folders of notes into rows and relation columns. Each populated cell contains the notes that connect those contexts. A research vault can show people as rows, projects as columns, and the research or design notes linking each pair as results.

Your Markdown files remain the source of truth. HyperRelate reads native wikilinks, Markdown links, YAML frontmatter, note embeds, and the vault folder tree. It requires no database, Dataview, server, account, or custom note IDs.

![HyperRelate matrix showing people, native properties, and related research notes](./images/screenshot.png)

> [!IMPORTANT]
> HyperRelate requires **desktop Obsidian 1.13.0 or newer**. Mobile support is not included.

## The main feature: relation matrices

A direct link between a person and a project records a connection. An intermediate note can explain that connection through a particular contribution, decision, experiment, or piece of evidence.

```text
Ada Lovelace -> Notes on the Analytical Engine -> Analytical Engine
     row                  result note                 column
```

HyperRelate finds this `source -> result -> target` pattern through ordinary Obsidian links. The result note appears where the person row meets the project column:

| Person | Analytical Engine |
| --- | --- |
| **Ada Lovelace** | **Notes on the Analytical Engine**<br>Research · 1843 |

You can create the result note from that cell. HyperRelate writes the native links, updates the matrix, and lets you open the note in the standard Obsidian editor. You can also link an existing note, remove a relationship after confirmation, or inspect the result without leaving the matrix.

Relations support two interpretations:

- **Directed** relations distinguish sources, result notes, and targets. Use them for authorship, contributions, citations, decisions, and evidence.
- **Undirected** relations find notes connected to the row, optional column, and any required context without assigning source or target roles.

A direct `row -> column` link stays a direct link. It does not create a relation result by itself. Use a linked-notes column when you want to display incoming or outgoing direct links.

## Quick start

### 1. Install the plugin

Follow [Installation](#installation), then enable HyperRelate in Obsidian's community plugin settings.

### 2. Create a matrix document

Click the **New matrix** ribbon button, or right-click a folder or file in the file explorer and choose **New matrix**. Enter a matrix name and click **Create**.

The ribbon creates the document at the vault root. The context menu creates it in the selected folder, or beside the selected file. HyperRelate adds a numeric suffix if the filename already exists, writes a valid starter document with vault-root rows and a Name column, and opens it.

You can also create a UTF-8 file with an `.hr` extension anywhere in your vault using your system's file manager, or copy one of the [bundled examples](#explore-the-example-vault).

This example projects a vault with `People`, `Projects`, and `Results` folders:

```yaml
version: 2
type: matrix
name: Research contributions
rows:
  root: People
columns:
  - key: name
    type: file
    property: name
  - key: status
    type: property
    property: status
  - key: contributions
    type: relation
    name: Contributions
    root: Projects
    direction: directed
    match: contains
    filters:
      includedFolders:
        - Results
      requiredTags:
        - contribution
    displayProperties:
      - kind
      - year
settings:
  freezeFirstColumn: true
```

The row root and relation root are plain folder paths. The example includes result notes inside `Results` that have a `contribution` tag. Each column key must be unique within the document.

### 3. Open and explore

Open the `.hr` file from Obsidian's file explorer. HyperRelate displays the matrix when the document is valid.

- Expand folder rows to reveal nested notes. Alt-click a row to expand or collapse its descendants.
- Expand relation-column folders to compare individual project contexts.
- Hover over a cell or focus it with the keyboard to reveal **Add note** and **Link note**.
- Open a row note or result through its native link, hover preview, or action menu.
- Switch between **Matrix**, **Editor**, and **YAML source** in the toolbar.

HyperRelate opens invalid YAML in source mode and reports source locations when available. It does not replace invalid source with defaults.

### Visual matrix editor

Choose **Editor** to configure the complete version 2 document through structured controls:

- Select folder, flat-query, or placed-query rows, then add top-level filters and ordered sort definitions.
- Add, rename, reorder, change, and remove file, property, linked-notes, and relation columns.
- Edit every filter list, native property or file condition, and nested `and`, `or`, and `not` group. Condition values use YAML syntax so strings, numbers, booleans, lists, and objects retain their types.
- Configure required relation context, candidate filters, display properties, propagation, presentation queries, result display, and column widths.
- Override frozen-column and context-note display defaults for the current matrix.

Valid changes autosave through the same draft and conflict lifecycle as YAML source. Incomplete required values stay local until valid, and external-change conflicts disable visual editing. Unknown YAML fields remain preserved. Manage custom row positions in **Matrix** mode.

Descriptions appear only in info-icon tooltips beside labels, keeping form controls aligned. Ordinary inputs, buttons, and the editor container use non-tooltip accessibility labels and do not show hover text. Column display names appear only in column headers; dependent controls use type or property-based labels without repeating the display name. Select controls use Obsidian's native dropdown appearance, including the arrow icon. Add actions use accent buttons. Result card properties can be reordered with inline drag handles or with Up and Down Arrow on a focused handle.

## Four column types

| Type | Purpose | Examples |
| --- | --- | --- |
| `file` | Show native file metadata | Name, path, folder, extension, dates, size, tags, link counts, backlink counts |
| `property` | Display and edit frontmatter | Status, priority, dates, checkboxes, text lists |
| `linked-notes` | Show direct native connections | Outgoing contributions, incoming references |
| `relation` | Show notes connecting a row and a column context | Research contributions, project evidence, meeting decisions |

If you omit a file-name column, HyperRelate adds a **Note** column automatically. Optional display names, per-document widths, and a frozen first column help you shape the table.

## Select and organize rows

### Folder hierarchies

Set `rows.root` to use a folder as the hidden root. Immediate child folders become expandable groups, and Markdown notes become leaf rows. Folders appear before notes, empty folders remain visible as groups, and nested rows retain their own expansion state.

The folder tree defines hierarchy. HyperRelate does not add parent or child arrays to frontmatter.

### Native queries

Use `rows.query` when tags, properties, paths, or file metadata should select the rows. A query without a root produces a flat list. Add `rows.root` to place matched notes beneath that folder while retaining their ancestor groups.

```yaml
rows:
  root: People
  query:
    requiredTags:
      - person
    not:
      requiredTags:
        - archived
  filters:
    properties:
      - property: status
        operator: eq
        value: reviewed
  sort:
    - property: priority
      direction: desc
      missing: last
    - property: name
      type: file
      direction: asc
```

Filters can use included or excluded folders, required or excluded tags and properties, path or name text, frontmatter conditions, and native file attributes. Nest them with `and`, `or`, and `not`. Property conditions support equality, comparisons, containment, and existence checks.

The same filter model applies to query rows, linked-notes results, and relation candidates. Optional top-level row filters and multi-key sorting let you refine the visible table. Query summaries report raw matches, placed matches, rows after top-level filters, and matches outside the placement root.

### Custom row order

Switch `rows.orderMode` to `custom` to arrange siblings with drag handles or the Up and Down Arrow keys. You can retain a custom order while using native sorting and resume it later.

Custom order changes only the `.hr` document. It never moves files or changes folder membership.

## Work with notes inside the matrix

- **Create and link notes.** Add a relation result or connect an existing note without writing links by hand.
- **Edit native properties.** Change strings, finite numbers, booleans, dates, local datetimes, and homogeneous primitive lists in place. Other values open the standard editor for Obsidian Properties.
- **Navigate with Obsidian.** Open links in the current or a new pane with the usual modifier keys, and use native hover previews.
- **Manage notes.** Open, rename, unlink, or move notes to Obsidian trash from action menus. Rename and trash actions use Obsidian's native file operations.
- **Resolve external edits.** Choose how to handle a property or source document that changes while you have an unsaved draft.
- **Recover interrupted directed writes.** A durable local journal records each step so you can retry or inspect an incomplete operation after a plugin reload.

HyperRelate preserves unrelated frontmatter and note content. New relationships use native wikilinks, and existing links are not duplicated.

## Shape relation results

Relation columns can go beyond a basic row-and-column match:

- Choose **containment** to allow additional connections or **exact** matching to require the declared context sets.
- Add required sources, targets, or undirected context notes.
- Filter candidates before matching and apply a second presentation query after matching.
- Display selected frontmatter properties on result cards.
- Choose full Markdown, compact previews, or property-only cards globally or per column.
- Propagate matching through bounded descendant row and column contexts. Result cards retain provenance so you can see where propagated matches came from.
- Show all results when a cell exceeds its initial display limit.

Unresolved outgoing links remain visible as diagnostics on their source rows. HyperRelate does not discard them from the graph.

## Selection and bulk operations

Enable **Multi-select** to select compatible cells or individual results. The toolbar reports the selection and offers bulk creation, unlinking, and note deletion.

Operations run sequentially and report complete, partial, or failed status for each item. Note deletion requires confirmation and moves only the selected notes to Obsidian trash. Disabling multi-select clears the selection.

## Presentation and export

HyperRelate uses Obsidian's colors, spacing, menus, dialogs, and navigation conventions. The table includes:

- Sticky headers and an optional frozen first column.
- Resizable columns with pointer and keyboard controls.
- Container-aware layouts for narrow panes.
- Keyboard expansion, row reordering, labeled controls, focus indicators, and operation announcements.
- Deferred result rendering for cells near the viewport.
- Optional local index and projection diagnostics.

**Export Markdown** and **Export HTML** capture the current visible rows and leaf columns. Exports include projected results outside the viewport and beyond the initial per-cell display limit. Markdown preserves hierarchy and wikilinks. HTML produces a self-contained static document with encoded `obsidian://open` links.

HyperRelate creates a uniquely named `.md` or `.html` file beside the matrix and does not overwrite an existing export.

## Your data stays native

- Markdown notes store names, content, properties, and relationships.
- Native wikilinks and Markdown links store each relationship once. HyperRelate derives incoming links from other notes' outgoing links.
- Folders define structural hierarchy.
- Version 2 `.hr` YAML files store portable matrix definitions, display settings, and custom row order. Unknown fields survive normal document updates.
- Plugin settings, local expansion state, and pending write journals stay in Obsidian's plugin data.
- HyperRelate enumerates vault file and folder paths to build its in-memory graph and provide note selection. Initial indexing uses Obsidian metadata caches and does not read every Markdown body.

The core plugin makes no network requests and collects no telemetry. It does not require Bases, Dataview, another community plugin, or a hosted service.

## Installation

### Install a packaged build

1. Obtain `main.js`, `manifest.json`, and `styles.css` from a release or build them from source.
2. Create this folder in your vault:

   ```text
   <Vault>/.obsidian/plugins/hyperrelate/
   ```

3. Copy all three files into that folder.
4. Restart Obsidian or reload the app.
5. Open **Settings -> Community plugins**, enable community plugins if needed, and enable **HyperRelate**.

Keep a backup of your vault before testing a plugin that writes notes. Use a disposable vault when evaluating bulk operations or development builds.

### Build from source

Clone this repository, then run:

```bash
npm install
npm run build
```

Copy the generated `main.js`, together with `manifest.json` and `styles.css`, into the plugin folder shown above.

## Explore the example vault

The repository includes a 73-note computing-history collection with six matrices:

- [Computing History Atlas](test/fixtures/smoke-vault/Smoke%20Matrix.hr) combines folder rows, typed properties, directed and undirected relations, and direct links.
- [Exact Contribution Review](test/fixtures/smoke-vault/Exact%20Contributions.hr) demonstrates exact matching and property conditions.
- [Evidence Atlas](test/fixtures/smoke-vault/Evidence%20Atlas.hr) connects source records to results and projects.
- [Seminar Decisions](test/fixtures/smoke-vault/Seminar%20Decisions.hr) uses required event and agenda context.
- [Flat People Query](test/fixtures/smoke-vault/Query%20Atlas.hr) demonstrates nested filters, sorting, and a fixed target context.
- [Placed People Query](test/fixtures/smoke-vault/Placed%20Query%20Atlas.hr) places query results in a folder hierarchy.

Open `test/fixtures/smoke-vault` as a disposable Obsidian vault and start with [Start Here](test/fixtures/smoke-vault/Start%20Here.md). The full [core specification](spec/0000_Core.md) documents every matrix field, filter, setting, storage contract, and current limit.

## Current limits

- Matrix documents use version 2. Version 1 documents remain read-only and require manual conversion.
- Missing, nested, mixed-type, empty, and non-finite property values require the standard Obsidian editor.
- Directed multi-note writes and bulk operations are not atomic. Directed writes provide journal-based recovery, and bulk operations report each result.
- Custom order applies to row siblings and changes presentation only.
- Markdown and static HTML are the available export formats. CSV export is not included.

## Development

```bash
npm install
npm run dev
```

`npm run dev` starts the esbuild watcher. The project uses TypeScript, React, and TanStack Table, with Obsidian kept external to the bundle.

Run the verification commands before submitting changes:

```bash
npm test
npm run build
```

`npm run build` checks TypeScript and creates the production bundle. `npm test` runs the Vitest suite with coverage gates. Run `npm run verify` for the complete test and build gate. Releases use Node.js 22.22.2 and run the same full gate.

For a larger disposable vault, run `npm run generate:test-vault` and open `.tmp/test-vault` in desktop Obsidian. Exercise note writes only in the bundled fixture, the generated vault, or another disposable vault.
