---
name: studio-code-style
description: Use when writing or reviewing TypeScript, React, Electron, Runtime, MCP, or command-line test code in PopAct. Covers formatting, types, control flow, cross-layer contracts, logging, and verification.
---

# PopAct coding conventions

Read the file you plan to change, a nearby example, and the code that calls it. Use the defaults below for new code and follow local conventions within existing modules. Before renaming a public API, a project file field, or an IPC message, check external consumers and saved projects.

## Formatting and file organization

- In new application TS/TSX files, use two spaces, single quotes, and semicolons. Use double quotes for JSX attribute strings. In existing files, follow the surrounding quotes, trailing commas, and JSX wrapping. For shared UI primitives, follow the component's own conventions. See [button variants](../../../src/renderer/components/ui/button.tsx).
- Give each branch or side effect its own statement. A simple guard can return on one line. Use braces when a branch has multiple steps. Break up long parameter lists, type declarations, and JSX attributes so a reviewer can spot a change to an individual field.
- Give new application modules lowercase, hyphenated English names such as `camera-focus.ts`. Use `.tsx` for JSX and `.ts` for types, calculations, and data transformations. Name tests `test/<topic>.test.cjs`. When maintaining code adapted from another project, preserve source naming and license notices.
- Use import paths that resolve in the current layer. Mark type-only dependencies with `import type` or an inline `type` modifier. Preserve the order of stylesheet and initialization imports when it affects behavior. Limit reformatting to the code touched by the change.

### Reviewing files at 500 lines

When a new or expanded application source file reaches **500 physical lines**, including comments and blank lines, review whether the added logic belongs in that file. This is a human review guideline only. CI has no file-length limit. Dictionaries, generated code, and test fixtures are outside the scope of this guideline.

For example, a new IPC channel can be registered in the desktop entry point. If the change also introduces a video encoder, the video module can own encoding and resource cleanup. Keep a cohesive workflow together even when the file reaches 500 lines. Compressing statements or splitting a single workflow solely to reduce the count makes review harder.

## Naming and types

- Use `PascalCase` for React components, types, and interfaces, and `camelCase` for functions and variables. Name actions with verbs such as `loadProject`, predicates after the check they perform (`isVector`), and booleans after a state or capability (`locked`, `canUndo`). Distinguish asset IDs, scene instance IDs, and camera IDs in names.
- Make units and reference frames clear when values cross a function or layer boundary. Use `timeMs` and `durationMs` for milliseconds. Distinguish horizontal and vertical fields of view when both appear. Document the meaning of established public fields on their types. For example, `FocusPull.start` is a fraction of the shot duration, and `focusDistance` is measured in metres along the optical axis. See [camera focus types](../../../src/shared/camera-focus.ts).
- Let TypeScript infer local variables and simple function results. Make contracts explicit for cross-process data, persisted structures, and public functions with several possible outcomes. Reuse existing types. A caller that needs only the project ID and revision can accept `Pick<StudioProject, 'projectId' | 'revision'>`.
- Validate external JSON, IPC arguments, and service responses where they enter the application. Reuse the module's Zod schema or type guard. Reserve type assertions for conditions the code has established but TypeScript cannot infer. Use a discriminated union when callers need to distinguish outcomes.
- Preserve the difference between an omitted value, an explicit reset, and a valid zero. If an update accepts `null` to clear a field, use `value !== undefined` to check whether the caller supplied it. Use `??` for defaults when zero is valid. For example, `startMs: 0` places a shot at the start of the timeline. See [edit input definitions](../../../src/runtime/edit.ts).

## Functions, control flow, and errors

- Keep the main steps of an operation visible in its entry point. Use guard clauses for expected invalid input or missing state. Preserve errors that callers expect for invalid requests. In compound conditions, handle null values before accessing their members, name checks with domain meaning, and preserve short-circuit order.
- Extract logic into the nearest relevant module when it has a distinct responsibility, needs independent verification, or has a second caller. Look for existing camera sampling, coordinate conversion, and timeline functions first. Calculations that happen to share a constant can stay separate when their units or reasons to change differ.
- Use comments to explain unit conversions, compatibility with older formats, retry conditions, and thresholds imposed by file formats or product behavior. Review functions for clear responsibilities, branches, and side effects. The repository has no configured thresholds for function length, complexity, or characters per line.
- Handle an error where the code can recover, present a useful state to the user, or add diagnostic context. Preserve the cause when wrapping errors. Keep cancellation, conflicts, and failures distinguishable for callers that rely on those outcomes. Code that creates a timer, listener, temporary file, or rendering resource should also define when to release it.

## Logging and diagnostics

- Use the module's existing logging entry point and source tag, such as `[VideoExport]`. Carry the same `jobId` or `requestId` across stages. Record the stage and event as structured fields and include units in duration fields such as `elapsedMs`. On failure, capture the stage, reason code, and applicable HTTP status or process exit code. See [video export diagnostics](../../../src/desktop/video-export-diagnostics.ts).
- Use `info` for normal starts and completions, `warn` for conditions that need attention but allow work to continue, and `error` for failed operations. Video export also records cancellation at `warn`. Keep detailed HTTP traces behind the existing development switch. Release builds retain user-facing export diagnostics. See [Studio Console behavior tests](../../../test/studio-console.test.cjs).
- Select the fields needed for diagnosis before writing to the console or exporting a diagnostic file. Redact credentials, cookies, tokens, and signed URL query parameters. If a response preview is necessary, redact it before truncating it and indicate whether it was truncated. Prefer known reason codes for exported failures because raw exceptions and stderr can contain local paths or full URLs. See [HTTP log handling](../../../src/desktop/mesh-import-http.ts).
- In render loops and frame capture, log stage transitions, completion, and failure by default. Summarize progress with a frame count and elapsed time. On failure, include the affected frame number. Enable per-frame tracing only through an explicit debug switch and bound its output.

## Verification

Run the checks relevant to the change from the repository root. Targeted Node tests often load modules from `dist/node`. Build first so stale output cannot mask a regression.

| Change | Command |
| --- | --- |
| React components, hooks, or renderer types | `npm run typecheck:renderer` |
| UI copy, dictionaries, or accessibility labels | `npm run verify:i18n` (includes the renderer type check) |
| Reading or writing project files | `npm run build:node && node --test test/scene-file.test.cjs test/runtime.test.cjs` |
| Studio Console severity, source tags, or development switch | `npm run build:node && node --test test/studio-console.test.cjs` |
| Other Electron, Runtime, or MCP behavior | Run `npm run build:node`, then `node --test` with the relevant test file. Use `npm test` for the full Node suite. |
| Stylesheet imports, asset paths, or bundling | `npm run build:renderer` |

For UI code, IPC, scene formats, or tests, consult the relevant section of the [layer-specific conventions](references/layers.md). In review, identify the affected caller, the condition that causes the failure, or the convention the change departs from. Label local formatting preferences as suggestions.
