# Layer-specific conventions

## React, styles, and UI copy

- Keep presentation and interaction in components. Place domain calculations that depend only on their inputs and can run in Node in the relevant domain module. Keep private state in the closest component that owns it. Derive values from props during rendering when possible. Use stable domain IDs for React list keys, especially for shots that can be reordered and objects that can be deleted.
- Reuse existing UI primitives and variants for buttons, popovers, and form controls. Use semantic theme tokens such as `bg-card` and `text-muted-foreground`. Keep related styles for features such as the timeline or viewport overlays in that feature's CSS. Scene materials and camera track colors are domain data and have their own definitions. See [theme definitions](../../../../src/renderer/styles/theme.css).
- Get `t` from `useLanguage()`. Use stable, dot-separated keys such as `t('history.undo')` for visible copy, button `aria-label` values, titles, and placeholders. Pass dynamic parts of a sentence as named placeholders so translators can change the word order. Keep keys and placeholders consistent across languages. Preserve user-entered project names verbatim. See the [project header](../../../../src/renderer/projects/project-header.tsx) and [dictionary checks](../../../../test/i18n.test.cjs).
- Return cleanup functions from effects that create listeners, timers, or subscriptions. If a result can arrive after a project switch or a newer request, check the originating project or request ID before updating the UI. Clear the busy state after a save or export succeeds, fails, or is cancelled.

## Electron, Runtime, and MCP

| Responsibility | Where it belongs |
| --- | --- |
| Calling native capabilities from the UI | Call `window.studio` from the renderer. Expose operations with defined inputs and results through the preload bridge. When adding an operation, update the shared types, preload, main-process handler, and caller together. A subscription returns a function that removes the same listener. See the [preload bridge](../../../../src/desktop/preload.ts). |
| Local files, windows, and system dialogs | Handle desktop requests in the Electron main process through the existing IPC registration path. Return data the caller can interpret and translate display text in the UI. See the [desktop entry point](../../../../src/desktop/main.ts). |
| Receiving scene edits over HTTP or MCP | Reuse the Runtime input schemas and workspace editing logic so desktop and agent edits follow the same data rules. Keep transport-specific field conversions at the entry point. See the [edit schemas](../../../../src/runtime/edit.ts) and [MCP entry point](../../../../src/mcp/main.ts). |
| Types and calculations used across layers | Put these in the relevant domain module under `src/shared`. Shared code imported by the renderer must load in a browser. Leave file I/O and DOM access to the callers that own them. |

A scene edit's revision identifies the state the caller edited. Its request ID identifies duplicate submissions. If a response is lost, use the existing retry path with the original request ID and payload. On a revision conflict, return the conflict or use the reconciliation path supported by that edit. Resending with a fresh ID can apply one user action twice. See [retry conditions](../../../../src/mcp/retry-scene-edit.ts) and [edit receipts and revision checks](../../../../src/runtime/workspace-edit.ts).

## Scenes, cameras, and persistence

- When adding a project format field, review the shared types, runtime validation, and example JSON together. For persisted fields, also check encoding, decoding, and loading older projects. Edit requests, in-memory models, and files can use different representations for the same field name. See the [development guide](../../../../README.en.md), [project loader](../../../../src/runtime/project.ts), and [scene file handling](../../../../src/runtime/scene-file.ts).
- For a new camera position field, document the local or world frame, axis convention, and units at the protocol boundary. Scene files use Z-up. Direction vectors and dimensions transform differently. Use the appropriate existing conversion, such as `vector` or `dimensions`, and check both save and load. Test positions with distinct values for each axis and at least one negative coordinate so axis swaps and sign errors are visible. See [coordinate conversions](../../../../src/runtime/scene-coordinates.ts).
- When adding an optional shot parameter, define what happens when older projects omit it. Preserve the distinction between disabling an effect and clearing its parameters. For example, re-enabling depth of field should restore the previous settings. Tests should identify whether a regression occurs during editing, saving, or loading. See [scene round-trip tests](../../../../test/scene-file.test.cjs).

## Regression tests

- Use `node:test` and `node:assert/strict`. Name a test after its trigger and observable outcome, such as “other projects still open when one project file is corrupt.” Assert on values returned to callers, data written to disk, or externally visible state. When iterating through languages, formats, or projects, include the relevant key or fixture name in the subtest name or assertion message. See [Runtime tests](../../../../test/runtime.test.cjs).
- Choose inputs that distinguish the changed behavior from the old behavior. For a fix that preserves zero, test both an explicit `0` and an omitted field. For file format changes, use an older fixture to check compatibility and a new one for a save/load round trip. Existing checks suffice for formatting-only edits.
- Use an isolated temporary directory for file tests and register cleanup. Restore any globals a test replaces. Exercise public entry points in the order callers use them so repeated and parallel test runs give consistent results.
