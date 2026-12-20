---
version: 1
slug: "src-hr-view-tsx"
primary_target: "src/hr-view.tsx"
related_targets: ["styles.css"]
---

# Visual HyperRelate editor

## Scope

A local extension of the existing `.hr` view. Complete setup forms for every documented version 2 matrix field, alongside the existing Matrix and YAML source modes.

## Mode

Operate

## Audience and job

Obsidian users authoring and revising matrix definitions without hand-editing YAML.

## Constraints

Preserve the shared draft, autosave, external-change choices, unknown YAML fields, native note model, Matrix behavior, and Obsidian visual language. No new dependencies, document format, canvas, or mobile scope.

## Direction contract

THESIS: Make matrix authoring as direct and inspectable as Obsidian settings, refusing both a node canvas and a second document store.

OWN-WORLD: Native Obsidian surfaces, system typography, restrained accent state, compact labeled controls, full borders, and responsive form sections.

STORY: The user opens Editor, understands rows and columns as structured configuration, changes any supported field, and returns to a valid Matrix or YAML draft.

FIRST VIEWPORT: Existing document toolbar above a scrollable form. Matrix name and row source lead, column authoring follows, and every edit saves through the established lifecycle.

FORM: Local extension inside the existing `.hr` view; seed: none (pinned), "Complete setup forms".

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
