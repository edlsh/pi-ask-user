<div align="center">
  <img src="https://raw.githubusercontent.com/edlsh/pi-ask-user/main/media/icon.png" width="140" height="140" alt="A question bubble with a checked reply">
  <h1>pi-ask-user</h1>
  <p><strong>Let Pi ask before it acts.</strong><br>Pick an option, check several, or type your own answer right in the terminal.</p>
  <p>
    <a href="https://www.npmjs.com/package/pi-ask-user"><img alt="npm version" src="https://img.shields.io/npm/v/pi-ask-user?style=for-the-badge&amp;color=9671ee&amp;logo=npm&amp;logoColor=white"></a>
    <a href="https://pi.dev/packages/pi-ask-user"><img alt="Pi extension" src="https://img.shields.io/badge/Pi-extension-25283b?style=for-the-badge"></a>
    <a href="https://github.com/edlsh/pi-ask-user/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-179e8a?style=for-the-badge"></a>
  </p>
  <p>
    <a href="#install">Install</a> ·
    <a href="#controls">Controls</a> ·
    <a href="#examples">Examples</a> ·
    <a href="#settings">Settings</a> ·
    <a href="#integrations">Integrations</a> ·
    <a href="#result-details">Results</a>
  </p>
</div>

<p align="center">
  <a href="https://github.com/edlsh/pi-ask-user/blob/main/media/ask-user-demo.mp4?rex=0.19.0">
    <img src="https://raw.githubusercontent.com/edlsh/pi-ask-user/main/media/ask-user-demo.gif?rex=0.19.0" alt="Pi in Rex: type js to find JSON, check three fields, then press 2 on the review page to add Currency before submitting both answers.">
  </a>
</p>

<p align="center"><a href="https://github.com/edlsh/pi-ask-user/blob/main/media/ask-user-demo.mp4?rex=0.19.0"><strong>Watch the Rex recording (18 seconds)</strong></a><br>pi-ask-user 0.19.0 with sample data. Press <kbd>2</kbd> on the review page to edit the second answer.</p>

## Install

```sh
pi install npm:pi-ask-user
```

Start [Pi](https://pi.dev) or run `/reload` in an open session. Try this prompt:

> Help me plan a report export. Use ask_user to ask me two questions together.
> Let me pick one format from CSV, JSON and Parquet, then choose any of Date, Order ID, Total and Currency.
> Wait for my answers before writing code.

When Pi calls `ask_user`, it waits for your answer before running the next tool. On Pi versions that support model-only tools, codemode scripts can't open prompts.
The bundled [ask-user skill](https://github.com/edlsh/pi-ask-user/blob/main/skills/ask-user/SKILL.md) tells Pi when to stop and ask, especially when
requirements are unclear or a change would be hard to undo. The skill guides the agent. It doesn't enforce approvals.

## Controls

These are the default keys in Pi’s terminal interface. A single question without options uses Pi’s text input instead.

Type to filter a single-choice list. On wide terminals the highlighted option's description appears beside the list.
Choose **Type something** to write your own answer. In a multi-select prompt, Pi gets your text along with any checked options.

| Key | Action |
| --- | --- |
| ↑ / ↓ or `Ctrl+K` / `Ctrl+J` | Move through options without clearing the filter. Scroll answers on the review page. |
| Space | Check or uncheck an option in a multi-select list. On **Type something**, open the editor. |
| Enter | Confirm a choice, text or comment. Multi-select needs at least one check to submit choices. In a batch, only Enter on the review page submits. |
| Tab / Shift+Tab | Move forward or back through options, or between pages in a batch. |
| 1–4 | On the review page, go back to that question. |
| Alt+O | Hide the overlay to read Pi's earlier output. Press again to bring it back. |
| Ctrl+E | Expand or collapse context. If another shortcut uses this key, follow the hint for Ctrl+X or Ctrl+Y. |
| Ctrl+G | Toggle a comment on a selection when `allowComment` is on. You can also use the comment row. |
| Esc | Clear the filter, leave the editor or cancel the prompt. Cancelling a batch discards all its answers. |

## Examples

Pi supplies these arguments when it calls `ask_user`. You can ask in plain English, as in the [install example](#install).

### Ask one question

```json
{
  "question": "Which format should the export use?",
  "context": "The report has 12,000 rows. All three formats fit in memory.",
  "options": [
    { "title": "CSV", "description": "Open it in a spreadsheet." },
    { "title": "JSON", "description": "Keep nested fields intact." },
    { "title": "Parquet", "description": "Read only the columns you need." }
  ],
  "allowComment": true
}
```

Leave out `options` for a text answer. With options, set `allowFreeform` to `false` to hide **Type something**. A host that accepts typed replies may still return text.

### Asking several questions at once

Use `questions` for two to four independent decisions. If the second question depends on the first answer, ask it in a later call.

```json
{
  "question": "Export settings",
  "questions": [
    {
      "question": "Which format should the export use?",
      "context": "The report has 12,000 rows. All three formats fit in memory.",
      "options": [
        { "title": "CSV", "description": "Open it in a spreadsheet." },
        { "title": "JSON", "description": "Keep nested fields intact." },
        { "title": "Parquet", "description": "Read only the columns you need." }
      ]
    },
    {
      "question": "Which fields should we include?",
      "options": [
        { "title": "Date" },
        { "title": "Order ID" },
        { "title": "Total" },
        { "title": "Currency" }
      ],
      "allowMultiple": true
    }
  ]
}
```

Each answer takes you to the next unanswered question, then to review. Switching pages preserves drafts, filters and checks.
If you leave questions unanswered, Enter on the review page warns you. Press it again to submit those questions as skipped.

### Parameters

| Argument | What Pi sends |
| --- | --- |
| `question` | A single question, or an optional heading when `questions` is present. |
| `questions` | An array of 2–4 distinct, nonempty questions. Put `context`, `options`, `allowMultiple` and `allowFreeform` inside each entry. The batch ignores those four at the top level. |
| `context` | An optional summary of what matters for the decision. |
| `options` | A list of objects with a `title` and optional `description`. Defaults to an empty list. |
| `allowMultiple` | Set to `true` for checkboxes. Defaults to `false`. |
| `allowFreeform` | Show **Type something**. Defaults to `true`. |
| `allowComment` | Offer a comment after a selection. Applies to the whole call. Defaults to your [settings](#settings), or `false`. |

The schema uses flat option objects because some providers strip or reject unions. At runtime the extension
also accepts plain strings and the aliases `label`, `text`, `value`, `name` and `option` for `title`.

## Settings

To keep questions in the conversation instead of a popup, try a single session:

```sh
PI_ASK_USER_DISPLAY_MODE=inline pi
```

To keep that preference, create `~/.pi/agent/ask-user.json` (or `$PI_CODING_AGENT_DIR/ask-user.json` if set):

```jsonc
{
  "displayMode": "inline",
  "terminalBell": true
}
```

Pi reads the file on every call. All keys are optional. Unknown keys and values of the wrong type are ignored.
Invalid JSON stops the call and reports the file path.

| File key | Environment variable | Default | What it changes |
| --- | --- | --- | --- |
| `displayMode` | `PI_ASK_USER_DISPLAY_MODE` | `overlay` | Use `inline` to show the prompt in the conversation. |
| `singleSelectLayout` | `PI_ASK_USER_SINGLE_SELECT_LAYOUT` | `auto` | Use `list` to keep descriptions below choices even on wide screens. |
| `contextExpanded` | `PI_ASK_USER_CONTEXT_EXPANDED` | Fit to height | Force context open or closed initially. Ctrl+E overrides this even after a resize. |
| `allowComment` | `PI_ASK_USER_ALLOW_COMMENT` | `false` | Let the user explain a selection. |
| `overlayToggleKey` | `PI_ASK_USER_OVERLAY_TOGGLE_KEY` | `alt+o` | Hide or restore the overlay. |
| `commentToggleKey` | `PI_ASK_USER_COMMENT_TOGGLE_KEY` | `ctrl+g` | Toggle the comment row. |
| `terminalBell` | `PI_ASK_USER_TERMINAL_BELL` | `false` | Ring when a terminal prompt opens. Skips RPC and non-terminal output. |
| `emitFullEvents` | `PI_ASK_USER_EMIT_FULL_EVENTS` | `false` | Share answer content with other extensions. See [Events](#events) before enabling. |

**Privacy:** With `emitFullEvents` on, every installed extension can receive selections, comments, typed answers,
context and the options offered on cancellation. Leave it off unless you trust those extensions. [Background](https://github.com/edlsh/pi-ask-user/issues/51)

Environment variables in the process that starts Pi override file settings. Boolean variables accept
`true`, `1`, `yes`, `on` and their opposites. Shortcuts use Pi's [KeyId format](https://github.com/earendil-works/pi/blob/main/packages/tui/src/keys.ts),
for example `ctrl+shift+h`. Use `off`, `none` or `disabled` to disable a shortcut. Invalid shortcuts fall back to the next source.

Host code calling the tool directly can override layout, context expansion, shortcuts and `allowComment` for one call. These overrides take precedence over environment variables. Only `allowComment` appears in the model’s schema.
Direct callers can also set a positive `timeout` in milliseconds. See [Cancellation](#cancellation).

### Small screens and inline images

Long context scrolls when there's room. On short terminals it collapses to one line so the choices stay visible.
Pi [fixed images covering overlays](https://github.com/earendil-works/pi/issues/11584) in 1.6.0.
On older versions, switch to `inline` if a Kitty or iTerm2 image hides the prompt.

## Integrations

### RPC and headless dialogs

When Pi's remote control interface (RPC) provides dialogs but can't draw the terminal prompt, the extension uses `ctx.ui.select()` and `ctx.ui.input()`. Batches run in sequence without a review page. Cancelling one question cancels the batch. Without an interactive UI, the tool returns an error.

**Version 0.18.0:** For multi-select, type the option titles separated by commas, for example `Date, Total`.

**From 0.19.0:** The dialogs show descriptions alongside titles. Picking a choice returns its title.

- In T3 Code's Pi integration, pick one option or type `1, 3` in the same card to pick several. With freeform answers enabled, you can also type your own answer or combine it with choices: `1, 3 + Currency`.
- Other RPC hosts reopen the list after each pick. Pick a checked item to clear it. **Done** appears after the first check. Clients answering programmatically should return an exact list entry. Other strings become custom text alongside any checked options.

### Cancellation

Aborting a tool call dismisses its active prompt, including freeform and RPC dialogs. Cancelling or timing out an optional RPC comment cancels the whole answer; press Enter with an empty comment to submit the selection without a comment.

The custom UI uses one timeout for the prompt. In the dialog fallback, the configured timeout applies separately to each dialog stage of a single question, including each time a multi-select dialog reopens. A batch has one deadline for all of its questions, in the custom UI and in the dialog fallback.

### Tern

In a [Tern](https://stencil.so) pane with compatible `pi-tern` hooks, the prompt replaces the composer.
Click options or use the keyboard, type comments in the native editor and review batches before submitting.
The tool card marks your choices. See the [Tern adapter](https://github.com/edlsh/pi-ask-user/blob/main/tern.ts) for the two integration hooks.

### Events

While an interactive prompt is open, the extension emits `herdr:blocked` with `{ active: true, label: "Waiting for user response" }`. It emits `{ active: false }` in `finally`, including cancellation and error paths. Hosts without a listener are unaffected. Custom prompts also pass Pi's native `blocked` descriptor (`{ kind: "question", message: "Waiting for user response" }`) for OSC 7501 program-status reporting (inline in Pi 1.5.0+, overlays in Pi 1.5.1+; ignored on older hosts).

When a displayed prompt resolves with an answer or cancellation, it emits `ask:answered` or `ask:cancelled`. Calls aborted before a prompt opens emit neither outcome event. Every installed extension receives these, so by default they carry only what is needed to correlate the prompt with its outcome:

```typescript
// ask:answered
{ question: string; response: { kind: "selection" | "freeform" | "combined" } }
// ask:cancelled
{ question: string }
```

A batch emits outcome events only on submission or cancellation. Each answered question emits `ask:answered`. Skipped questions emit nothing. A cancelled batch emits `ask:cancelled` for every question. Each event adds the question’s zero-based index and the batch size:

```typescript
{ ...payload, batch: { index: number; total: number } }
```

Set `PI_ASK_USER_EMIT_FULL_EVENTS=true` (or `1`, `yes`, `on`), or `"emitFullEvents": true` in `ask-user.json`, to restore the full payloads: `context`, the offered `options` on cancel, and the complete `response` including selections, comment, and freeform text. Leave it unset unless another extension you trust needs the answer itself; the full response is always available to the agent through the tool result's `details`.

## Result details

Answers and cancellations include structured prompt `details` for rendering and session state reconstruction:

```typescript
interface QuestionOption { title: string; description?: string }

type AskResponse =
  | { kind: "selection"; selections: string[]; comment?: string }
  | { kind: "freeform"; text: string }
  | { kind: "combined"; selections: string[]; text: string; comment?: string };

interface AskToolDetails {
  question: string;
  context?: string;
  options: QuestionOption[];
  response: AskResponse | null;
  cancelled: boolean;
}
```

A `questions` batch returns separate details; the single-question shape above is unchanged:

```typescript
interface AskBatchDetails {
  kind: "batch";
  heading?: string;
  questions: Array<{ question: string; context?: string; options: QuestionOption[] }>;
  // Index-aligned with questions; empty when the batch was cancelled.
  answers: Array<{ status: "answered"; response: AskResponse } | { status: "skipped" }>;
  cancelled: boolean;
}
```

The tool drops malformed options. If you supply a nonempty list and none are usable, the call fails. Invalid batches, a missing UI and UI errors also fail the call. These host-created error results do not guarantee either details shape. Error rendering also accepts older stored results with `details: { error: string }`.

## Development

[Contributing](https://github.com/edlsh/pi-ask-user/blob/main/CONTRIBUTING.md) · [Changelog](https://github.com/edlsh/pi-ask-user/blob/main/CHANGELOG.md) · [Decision protocol](https://github.com/edlsh/pi-ask-user/blob/main/skills/ask-user/references/ask-user-skill-extension-spec.md)
