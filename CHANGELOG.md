# Changelog

## Unreleased

## 1.1.2 - 2026-12-22

### Added

- Add **Add as column** to Name-cell row-note actions. Create a directed relation column named after the selected note and bound to it as the required target.

## 1.1.1 - 2026-12-20

### Fixed

- Preserve visual editor note spacing without using a CSS `!important` override.

## 1.1.0 - 2026-12-20

### Added

- Add **New matrix** ribbon and file explorer context-menu actions. Choose a name, create a version 2 starter matrix in the target folder without overwriting an existing file, and open it in the current leaf.
- Add a visual **Editor** mode for complete version 2 matrix setup. Edit rows, nested filters, sorting, columns, relations, propagation, presentation, and display settings through shared autosaving document state, with YAML source still available.

### Changed

- Show empty calendar-date inputs for empty or missing cells when populated values in the same matrix property column establish a date type, instead of sending those cells to Obsidian Properties.
- Refine the visual editor with info-icon tooltips for descriptions, aligned form grids, accent add actions, and drag-and-drop ordering for result card properties with a keyboard alternative. Remove unintended hover tooltips from ordinary editor controls while preserving their accessible labels. Keep column display names out of dependent control labels. Restore Obsidian's native dropdown appearance for editor select controls. Remove the redundant Matrix setup heading and align the Columns heading with Rows.

## 1.0.3

- Major initial release
