# HyperRelate Obsidian Plugin

## Before editing

- Run `git status --short` and preserve existing changes. Do not commit, reset, rebase, or clean unless the user asks.
- Read `spec/0000_Core.md` for current product behavior, document contracts, architecture, and verification requirements.
- Update `spec/0000_Core.md` whenever core functionality, document contracts, architecture boundaries, delivered scope, or verification evidence changes.
- Implement only the requested or accepted scope. Additional features are not implied by existing behavior.
- Check `package.json` and the installed Obsidian typings for available dependencies and API shapes. Do not import code from the separate Hyper-Relate client/server repository.

## Product boundaries

- Build a standalone desktop Obsidian plugin. Default releases require `isDesktopOnly: true`; mobile support requires separate approval and acceptance.
- Do not add a server, hosted service, database, Bases or Dataview dependency, or dependency on another community plugin.
- Markdown notes, native wikilinks and Markdown links, and YAML frontmatter remain authoritative. Do not introduce UUIDs, duplicated incoming-link arrays, or a parallel note/property store.
- Use public Obsidian APIs and native note editing, Properties, navigation, previews, and file operations. Do not rely on private APIs or Obsidian DOM internals.
- `.hr` files are YAML documents with `version` and `type`; `matrix` is the initial type. Preserve unknown fields and never overwrite invalid source with defaults.
- Keep core graph and matrix logic independent of React and the DOM so it can be tested without Obsidian UI.

## Dependencies and style

- Match the existing TypeScript and esbuild setup and the style of nearby code.
- The spec accepts React, ReactDOM, and TanStack Table when the matrix view needs them. Add them only when needed; any other runtime dependency requires explicit justification.
- Keep `obsidian` external and bundle accepted runtime dependencies into the plugin.
- Do not use the em dash character "—" in new UI copy, specs, docs, comments, commits, or replies.

## Changelog

- Log every added feature in `CHANGELOG.md` in the same change that delivers it. Put new entries under `## Unreleased` in the appropriate category, such as `### Added`, and describe the user-facing behavior.
- Keep all new entries under `Unreleased` until the release version is chosen. Do not invent version numbers or scatter new features across existing releases.
- When the version is set, rename the accumulated `Unreleased` section to that version and add the release date. Keep all of its logged changes under the named release, then add a fresh empty `Unreleased` section above it for subsequent work.

## Verification

- Run `npm run build` after code changes. Run targeted tests for changed behavior when tests exist; follow section 9 of the spec when adding test coverage.
- Exercise Obsidian acceptance scenarios only in disposable test vaults, never in a user's real vault.
- Verify actual note links, frontmatter, `.hr` content, and incremental behavior rather than relying only on compilation.
- Check `git status --short` before delivery and remove temporary artifacts created during verification.
