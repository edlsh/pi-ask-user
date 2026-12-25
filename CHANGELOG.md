# Changelog

## [0.19.0](https://github.com/edlsh/pi-ask-user/compare/v0.18.0...v0.19.0) (2026-12-25)


### Features

* make multi-select tappable in fallback dialogs and show option descriptions ([cdca290](https://github.com/edlsh/pi-ask-user/commit/cdca29061bda26ce95cbee752fb494f02c4ecf2a))


### Bug Fixes

* keep T3 multi-select answers on one card ([071e060](https://github.com/edlsh/pi-ask-user/commit/071e0601e1330e21058cfa2afd1fb9f230b90621))

## [0.18.0](https://github.com/edlsh/pi-ask-user/compare/v0.17.2...v0.18.0) (2026-12-22)


### Features

* add opt-in terminal bell notification when prompting for input ([c4578a6](https://github.com/edlsh/pi-ask-user/commit/c4578a638bdd076e910793914c42b9b2fcb6b5aa))
* preserve ticked multi-select options alongside custom text ([#106](https://github.com/edlsh/pi-ask-user/issues/106)) ([cfaef7b](https://github.com/edlsh/pi-ask-user/commit/cfaef7b7d4bc8ee761b35f3023a97afa6e70396a))
* show decision context expanded by default when space allows ([#59](https://github.com/edlsh/pi-ask-user/issues/59)) ([a947a60](https://github.com/edlsh/pi-ask-user/commit/a947a606ff3e83c7eeff2a7c60257566e7efbd4d))


### Bug Fixes

* report native Pi blocked status while waiting for input ([#100](https://github.com/edlsh/pi-ask-user/issues/100)) ([432e720](https://github.com/edlsh/pi-ask-user/commit/432e720fe4ed85c016b688b6812c1ea0da225e56))
* require a selection to submit multi-select and update row hints ([#104](https://github.com/edlsh/pi-ask-user/issues/104), [#105](https://github.com/edlsh/pi-ask-user/issues/105)) ([860f1b3](https://github.com/edlsh/pi-ask-user/commit/860f1b35df4d759be6145ec164700483c8b3f0df))
* skip raw terminal bell writes in RPC/headless dialogs ([4181576](https://github.com/edlsh/pi-ask-user/commit/4181576a89fa1163f263961574d136c29e6d5155))
* support Pi 1.8 readonly render() arrays without mutating Markdown output ([6bcc847](https://github.com/edlsh/pi-ask-user/commit/6bcc84758e41bbf3301faff969b229db4c91baed))


### Performance Improvements

* trim TUI-only parameters and duplicate guidelines from ask_user schema ([d90a389](https://github.com/edlsh/pi-ask-user/commit/d90a389c4d20a2ae85ff2ff52ca6e9e87a4b502c))

## [0.17.2](https://github.com/edlsh/pi-ask-user/compare/v0.17.1...v0.17.2) (2026-11-01)


### Bug Fixes

* ignore top-level single-question fields in questions batches ([#88](https://github.com/edlsh/pi-ask-user/issues/88)) ([7e2cf4d](https://github.com/edlsh/pi-ask-user/commit/7e2cf4d0dbda649f75edc92c6433e37cc4592328))
* wrap single-select text by display width ([#95](https://github.com/edlsh/pi-ask-user/issues/95)) ([d0a16b3](https://github.com/edlsh/pi-ask-user/commit/d0a16b3b3b6f22204a2781aec2c3a6e65d48e1d5))

## [0.17.1](https://github.com/edlsh/pi-ask-user/releases/tag/v0.17.1) - 2026-10-29

### Fixed

- In Tern, the native prompt is drawn in the composer's place (omp's current `omp.editor.ask` shape) instead of a modal sheet over the transcript. Option marks no longer overlap the option labels, the prompt stays within 60% of the pane with the context and options scrolling inside it, the transcript stays visible, batch tabs no longer show raw ANSI resets, and the review page keeps its answers in view beside short question keys. Needs a pi-tern that places composer-shaped presentations in the dock. ([#89](https://github.com/edlsh/pi-ask-user/pull/89))

## [0.17.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.17.0) - 2026-10-19

### Changed

- `ask_user` declares `exposure: "model-only"`, so codemode and other scripts cannot open user prompts. Hosts older than Pi 1.0.2 ignore the field at runtime. ([#78](https://github.com/edlsh/pi-ask-user/pull/78))

### Added

- Optional `ask-user.json` settings file in the agent directory (`~/.pi/agent`, or `PI_CODING_AGENT_DIR` when set) for personal defaults: `displayMode`, `singleSelectLayout`, `allowComment`, `contextExpanded`, `overlayToggleKey`, `commentToggleKey`, and `emitFullEvents`. Precedence is per-call parameter, then environment variable, then the file, then the built-in default. The file is re-read on every call; unknown keys and invalid values are ignored, and malformed JSON fails the call with the file path. ([#71](https://github.com/edlsh/pi-ask-user/pull/71))
- Native presentation in [Tern](https://stencil.so) through [pi-tern](https://github.com/edlsh/pi-tern)'s optional hooks: the prompt is a native sheet in omp's ask style (question tabs, markdown question and context, clickable options, a native editor bound to the custom-response and comment editor, the review page, an action bar), and the tool card shows every option with the chosen ones checked. Pointer events run the same transitions as the keys. Without pi-tern nothing changes; the hooks are global symbols and nothing imports pi-tern.

### Fixed

- A call that sends both `question` and `questions` now treats the top-level `question` as the batch heading instead of failing. The heading appears in the frame title, review page, native Tern sheets, fallback dialogs, and result text, and is returned as `details.heading`. ([#83](https://github.com/edlsh/pi-ask-user/pull/83))

## [0.16.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.16.0) - 2026-10-02

### Added

- `questions` parameter for asking 2-4 independent questions in one call. Each entry has its own `question`, `context`, `options`, `allowMultiple`, and `allowFreeform`; the remaining parameters apply to the whole batch. The prompt shows a page per question plus a review page: `tab` / `shift+tab` switch pages without losing filters or drafts, and only the review page submits. Unanswered questions can be submitted as skipped after a second confirmation. Batches return `{ kind: "batch", questions, answers, cancelled }` details and publish their events only on submit, with a `batch: { index, total }` position. In RPC mode the questions are asked one after another with the fallback dialogs. One timeout covers the whole batch. Closes #62. The page and review flow follows the design first proposed in #39.

### Changed

- `question` is no longer required by the schema; each call must pass exactly one of `question` or `questions`, which is checked before any UI opens.
- The tool description and prompt guidelines now describe batches. They still default to one focused question per call and keep dependent questions for later calls, but every host's system prompt changes once on upgrade.
- In a batch, `tab` / `shift+tab` switch questions instead of moving the option selection. Single questions are unchanged.

## [0.15.1](https://github.com/edlsh/pi-ask-user/releases/tag/v0.15.1) - 2026-09-22

### Fixed

- Tool execution failures now throw so Pi records malformed options, unavailable UI, and UI failures as errors. Error rendering uses the host's error context while retaining support for older stored error details. Adapted from #53.
- Tool cancellation now dismisses freeform and RPC dialogs, rejects late answers, and prevents follow-up dialogs after abort. Builds on the signal-forwarding fix proposed in #49.
- Cancelling or timing out an optional RPC comment cancels the answer; pressing Enter with an empty comment still skips it.
- Custom prompts release their timeout and abort listener on every exit and complete at most once.
- Displayed freeform prompts now emit `ask:cancelled` consistently with structured prompts, preserving default event redaction.
- Bundled skill examples now match the registered option schema; README parameter, privacy, result, and package-link guidance is corrected.

### Development

- Added pinned development tooling, a lockfile, strict typechecks, real-host and documentation validation, package-content checks, and CI across Node.js 22/24 and Pi 0.74.0/0.87.0.

## [0.15.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.15.0) - 2026-09-02

### Added

- `contextExpanded` parameter and `PI_ASK_USER_CONTEXT_EXPANDED` preference for opening oversized context expanded by default; per-call value wins, `ctrl+e` still toggles. Closes #45. (#57)

### Changed

- `ask:answered` and `ask:cancelled` events are redacted by default: they now carry only the question and the response `kind`, since every installed extension receives them. Set `PI_ASK_USER_EMIT_FULL_EVENTS=true` to restore the previous payloads with `context`, `options`, and the full `response`. The tool result's `details` is unchanged. Closes #51. (#56)

### Fixed

- The overlay visibility shortcut now ignores Kitty keyboard repeat and release events, preventing one `alt+o` keypress from hiding and immediately reopening the prompt. Closes #46. (#40)
- `ask_user` failing to register on oh-my-pi 17.2.x, whose TypeBox shim returned a plain object from `Type.Unsafe` that `Type.Optional` could not wrap (`asRuntime(schema).or is not a function`). `StringEnum` now probes the host builder and falls back to a literal union — which those hosts already collapse to the flat `{ type: "string", enum }` form — while real TypeBox keeps the flat enum Google's function-calling API requires. Closes #38. (#55)

## [0.14.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.14.0) - 2026-08-03

### Added

- Responsive context collapse for overlay and inline prompts; oversized context preserves the full value while keeping the question and choices visible, and `ctrl+e` toggles the expanded view. (#37)
- Configurable `auto` or always-single-column layouts for wide single-select prompts. Closes #30. (#37)
- `herdr:blocked` lifecycle events while waiting for structured or freeform user input. (#37)

## [0.13.1](https://github.com/edlsh/pi-ask-user/releases/tag/v0.13.1) - 2026-08-01

### Fixed

- Multi-select overlay prompts no longer scroll the underlying terminal when the option list exceeds the visible area; scrolling is now contained inside the overlay. Closes #33. (#35)

## [0.13.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.13.0) - 2026-07-12

### Added

- `PI_ASK_USER_ALLOW_COMMENT` preference for globally enabling optional comments while preserving per-call precedence and the existing `false` default. Closes #26.

### Changed

- Display mode environment values now tolerate surrounding whitespace and capitalization, and the documentation clarifies that Pi must inherit `PI_ASK_USER_*` variables from its launching process. Diagnostic hardening related to #24; the reported reproduction (a valid lowercase `inline`) is not resolved by this entry.
- Documented that pi-tui's overlay compositor skips image rows, leaving overlay prompts invisible where inline images are on screen, with `displayMode: "inline"` as the workaround. Root cause is upstream in pi-tui; related to #8.

## [0.12.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.12.0) - 2026-07-06

### Fixed

- `ask_user` failing under schema-mangling hosts/proxies (cmux, Google function calling, Codex-style backends) that strip or reject the `anyOf` union in the `options` items schema. Models behind such proxies could not see the option shape, guessed keys like `{ "text": … }` or sent empty objects, and every option was silently dropped — the tool then fell into an empty freeform prompt that ended in `Cancelled`. Closes #22. Three changes:
  - The `options` schema is now a flat `{ title, description? }` object array with no `anyOf`, so every provider sees a concrete shape. Plain strings remain accepted at runtime.
  - Option normalization now salvages common alias keys (`label`, `text`, `value`, `name`, `option`) and coerces primitive entries, instead of dropping anything without a `title`.
  - When every option is malformed, the tool returns an error result telling the model the expected shape so it can retry, instead of silently showing a freeform prompt.

## [0.11.2](https://github.com/edlsh/pi-ask-user/releases/tag/v0.11.2) - 2026-06-03

### Changed

- Declare `executionMode: "sequential"` on the `ask_user` tool so the agent loop awaits the user's answer before running any other tool call in the same assistant turn. Without this, hosts running the default `"parallel"` tool-execution mode could batch `ask_user` with `bash`/`edit`/`write` calls and let those execute — potentially with irreversible side effects — before the user even sees the prompt. Requires no peer-dep bump; `executionMode` has been part of `ToolDefinition` since `@earendil-works/pi-coding-agent@0.74.0`.

## [0.11.1](https://github.com/edlsh/pi-ask-user/releases/tag/v0.11.1) - 2026-05-23

### Fixed

- Crash with `Theme not initialized. Call initTheme() first.` on hosts still using the legacy `@mariozechner/pi-coding-agent` scope (Pi ≤ 0.73.1). When npm cannot dedupe across package scopes the extension brings its own copy of `@earendil-works/pi-coding-agent`, whose theme singleton is never initialised; pi-tui's `Markdown.render` then threw on the first `theme.bold` access. The existing `try { getMarkdownTheme() } catch {}` guard never fired because the bag of closures returned by `getMarkdownTheme` only proxies the singleton lazily. A new `safeMarkdownTheme()` helper now eagerly probes `bold("")` and falls back to plain `Text` rendering when the probe throws. Closes #17.

### Changed

- Tightened `peerDependencies` on `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui` from `"*"` to `">=0.74.0"` so npm refuses to install this version against legacy `@mariozechner/*` hosts at install time instead of crashing at render time

## [0.11.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.11.0) - 2026-05-09

### Added

- Vim-style navigation aliases for option lists: `ctrl+j` moves to the next option and `ctrl+k` moves to the previous option in both single-select (with active fuzzy search) and multi-select prompts. Bare `j`/`k` continue to feed the fuzzy filter so search behavior is unchanged. Closes #16.

## [0.10.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.10.0) - 2026-05-07

### Changed

- Updated peer dependencies and references for the move to `earendil-works/pi-mono` and `@earendil-works/*` package scopes. `@mariozechner/pi-coding-agent` and `@mariozechner/pi-tui` peer deps are now `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui`.

## [0.9.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.9.0) - 2026-05-04

### Added

- Configurable shortcuts: new `overlayToggleKey` and `commentToggleKey` parameters on `ask_user` accept any Pi-TUI [`KeyId`](https://github.com/earendil-works/pi-mono/blob/main/packages/tui/src/keys.ts) spec (e.g. `"alt+o"`, `"ctrl+shift+h"`)
- Matching env vars `PI_ASK_USER_OVERLAY_TOGGLE_KEY` and `PI_ASK_USER_COMMENT_TOGGLE_KEY` for setting personal defaults globally; per-call parameter wins over env var, which wins over the built-in defaults `alt+o` and `ctrl+g`
- Pass `"off"`, `"none"`, or `"disabled"` at any level to disable a shortcut entirely; invalid specs silently fall through to the next source
- Defaults preserved: existing `alt+o` overlay-toggle and `ctrl+g` comment-toggle continue to work unchanged. Closes #13.

## [0.8.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.8.0) - 2026-05-01

### Added

- Runtime overlay toggle: in `overlay` mode, press `alt+o` while the prompt is open to temporarily hide/show the popup so you can read prior agent output. Press again to restore. Implemented via `OverlayHandle.setHidden()` and a global `ctx.ui.onTerminalInput` listener so the overlay can be revived even while hidden. A one-shot info notification on first hide reminds the user how to restore. Closes #11.

## [0.7.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.7.0) - 2026-05-01

### Added

- `displayMode` parameter on `ask_user` (`"overlay"` | `"inline"`) controlling whether the custom UI renders as a centered modal or in the conversation flow
- `PI_ASK_USER_DISPLAY_MODE` environment variable for setting a personal default display mode; per-call `displayMode` always wins over the env var, which always wins over the built-in `"overlay"` fallback
- Skill guidance documenting when to override `displayMode` per call vs. respect the user's env-var preference

### Changed

- Tool schema now uses a flat `{ type: "string", enum: [...] }` JSON Schema for `displayMode` (Google function-calling compatible) via a small local helper rather than `Type.Union([Type.Literal()])`

## [0.6.1](https://github.com/edlsh/pi-ask-user/releases/tag/v0.6.1) - 2026-04-07

### Changed

- Clarified the registered `ask_user` tool guidance so agents are instructed to ask exactly one focused question per call and avoid multipart or unrelated prompts

## [0.6.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.6.0) - 2026-04-07

### Added

- `allowComment` parameter for collecting optional notes after structured selections, including a user-toggleable overlay row, direct `ctrl+g` keybind, and fallback dialog prompt

### Changed

- `ask_user` result details and emitted `ask:answered` events now use a structured `response` union instead of flattening everything into `answer` / `wasCustom`
- Expanded result rendering now shows selection comments separately from chosen options

## [0.5.2](https://github.com/edlsh/pi-ask-user/releases/tag/v0.5.2) - 2026-04-06

### Fixed

- Multi-line selected option highlighting — when an option title wraps across multiple lines, all lines now highlight with accent styling instead of only the first line with the `→` pointer

### Changed

- `renderSingleSelectRows()` now returns `AnnotatedRow[]` (`{ line, selected }`) instead of plain strings, enabling callers to apply per-block styling

## [0.5.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.5.0) - 2026-03-25

### Added

- Searchable single-select option lists — type to filter titles and descriptions without leaving the overlay
- Responsive split-pane preview for wide terminals — selected options show a details pane while narrow terminals fall back to the single-column list
- Regression coverage for searchable selection, split-pane rendering, narrow-width fallback, overlay freeform metadata, and wrapping edge cases

### Changed

- Single-select overlay help text now reflects actual Pi-TUI keybindings, including remapped cancel keys and delete/backspace behavior
- Freeform mode now follows Pi-TUI editor semantics more closely by delegating newline behavior to the shared editor and forwarding Ctrl+Enter to the editor instead of treating it as submit

### Fixed

- Freeform overlay crash caused by constructing `Editor` without the required `tui` argument
- Overlay freeform answers now preserve `wasCustom: true` in both emitted events and returned `details` metadata
- Out-of-range number keys in searchable single-select now fall through to filtering instead of being silently swallowed
- Exact-width word wrapping no longer duplicates preceding short text in wrapped descriptions

## [0.4.1](https://github.com/edlsh/pi-ask-user/releases/tag/v0.4.1) - 2026-03-22

### Added

- Markdown rendering for context sections — uses `Markdown` component with `getMarkdownTheme` when available, falls back to plain `Text`
- `rawKeyHint()` integration for consistent key hint styling in help text
- Event emission via `pi.events.emit()` — `ask:answered` and `ask:cancelled` events for external listeners
- Partial update (`onUpdate`) emitted before showing the overlay, so `renderResult` can display a waiting state while the dialog is open
- `minWidth` overlay option (40 chars) to prevent the overlay from collapsing on narrow terminals
- AbortSignal wiring in overlay mode — agent cancellation auto-dismisses the dialog
- Timeout support in overlay mode (previously only worked in fallback input mode)
- Expanded result rendering in `renderResult` — shows question, context, and per-option markers (● selected / ○ unselected)
- `index.test.ts` — test suite covering narrow-terminal overlay, partial-update rendering, and expanded multi-select markers

### Changed

- `Editor` constructor no longer receives `tui` as first argument
- `timeout` parameter description clarified: returns `null` (cancelled) when expired
- Removed unused `FREEFORM_VALUE` constant and standalone `submitFreeform()` method (logic inlined into `handleInput`)

### Fixed

- Keep the ask overlay accessible on narrow terminals by removing the visibility gate that could leave prompts hidden and unresolved
- Render partial `ask_user` updates as a waiting state instead of a successful empty answer, and correctly mark selected options in expanded multi-select results

## [0.4.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.4.0) - 2026-03-22

### Changed

- Replace pi-tui `SelectList` with custom `WrappedSingleSelectList` that wraps long option titles and descriptions instead of truncating them ([`7a4c239`](https://github.com/edlsh/pi-ask-user/commit/7a4c239))
- Configure centered overlay at 92% width / 85% max height with dynamic row calculation based on terminal size ([`7a4c239`](https://github.com/edlsh/pi-ask-user/commit/7a4c239))

### Added

- `single-select-layout.ts` — pure rendering logic with text wrapping, numbered items, viewport scrolling, and position indicators ([`7a4c239`](https://github.com/edlsh/pi-ask-user/commit/7a4c239))

## [0.3.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.3.0) - 2026-03-13

### Added

- `promptSnippet` for inline prompt integration ([`c9e0df0`](https://github.com/edlsh/pi-ask-user/commit/c9e0df0))
- `renderCall` / `renderResult` hooks for custom tool-call rendering ([`c9e0df0`](https://github.com/edlsh/pi-ask-user/commit/c9e0df0))
- Overlay mode for the ask UI ([`c9e0df0`](https://github.com/edlsh/pi-ask-user/commit/c9e0df0))
- Timeout support with auto-dismiss ([`c9e0df0`](https://github.com/edlsh/pi-ask-user/commit/c9e0df0))
- Structured details in tool results ([`c9e0df0`](https://github.com/edlsh/pi-ask-user/commit/c9e0df0))

## [0.2.1](https://github.com/edlsh/pi-ask-user/releases/tag/v0.2.1) - 2026-02-16

### Fixed

- Documentation improvements — moved demo section to top of README, simplified skill spec ([`e2f6a57`](https://github.com/edlsh/pi-ask-user/commit/e2f6a57), [`e09d130`](https://github.com/edlsh/pi-ask-user/commit/e09d130), [`0fc7f99`](https://github.com/edlsh/pi-ask-user/commit/0fc7f99))

## [0.2.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.2.0) - 2026-02-16

### Added

- Bundled ask-user decision-gate skill ([`38add68`](https://github.com/edlsh/pi-ask-user/commit/38add68))
- npm publish CI workflow ([`da10d70`](https://github.com/edlsh/pi-ask-user/commit/da10d70))

## [0.1.0](https://github.com/edlsh/pi-ask-user/releases/tag/v0.1.0) - 2026-02-16

### Added

- Initial public release — interactive `ask_user` tool with multi-select and freeform input UI ([`9077284`](https://github.com/edlsh/pi-ask-user/commit/9077284))
