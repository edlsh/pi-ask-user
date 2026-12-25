import { afterAll, beforeAll, describe, expect, mock, onTestFinished, spyOn, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getEventListeners } from "node:events";
import * as realPiTui from "@earendil-works/pi-tui";
import type { StringEnumBuilder } from "./index";
import { NATIVE_COMPONENT, type TernContext, type TernEvent, type TernNode } from "./tern";

// Snapshot the real pi-tui before beforeAll mocks it, so afterAll can restore
// it for test files that run later in the same Bun process.
const realPiTuiExports = { ...realPiTui };

let editorInputs: string[] = [];
let editorText = "";
let emittedEvents: Array<{ name: string; payload: any }> = [];

let isolatedAgentDir: string;
let originalAgentDir: string | undefined;
let originalPreferences: Record<string, string> = {};

function wrapPlainText(text: string, width = 80): string[] {
   const lines: string[] = [];
   for (const rawLine of text.split("\n")) {
      if (rawLine.length <= width) {
         lines.push(rawLine);
         continue;
      }
      for (let i = 0; i < rawLine.length; i += width) {
         lines.push(rawLine.slice(i, i + width));
      }
   }
   return lines.length > 0 ? lines : [""];
}

class MockText {
   constructor(private text: string) { }
   render(width = 80) {
      return wrapPlainText(this.text, width);
   }
   setText(text: string) {
      this.text = text;
   }
}

class MockContainer {
   private children: any[] = [];
   addChild(child?: any) {
      if (child) this.children.push(child);
   }
   clear() {
      this.children = [];
   }
   invalidate() { }
   render(width = 80) {
      return this.children.flatMap((child) => {
         if (typeof child?.render === "function") return child.render(width);
         return [];
      });
   }
}

class MockEditor {
   disableSubmit = false;
   onSubmit?: (text: string) => void;

   constructor(_tui: any, theme: any) {
      if (!theme?.borderColor) {
         throw new TypeError("Cannot read properties of undefined (reading 'borderColor')");
      }
   }

   handleInput(data?: string) {
      if (typeof data === "string") {
         editorInputs.push(data);
      }
      if (data === "enter") {
         this.onSubmit?.(editorText);
      }
   }
   getText() {
      return editorText;
   }
   getLines() {
      return editorText.split("\n");
   }
   getCursor() {
      return { line: 0, col: editorText.length };
   }
   setText(text = "") {
      editorText = text;
   }
   render(width = 80) {
      return [
         "─".repeat(width),
         ...wrapPlainText(editorText, Math.max(1, width - 1)),
         "─".repeat(width),
      ];
   }
}

function createKeybindings(overrides: Partial<Record<string, string[]>> = {}) {
   const bindings: Record<string, string[]> = {
      "tui.input.submit": ["enter"],
      "tui.input.newLine": ["shift+enter"],
      "tui.select.confirm": ["enter"],
      "tui.select.cancel": ["escape", "ctrl+c"],
      "tui.select.up": ["up"],
      "tui.select.down": ["down"],
      "tui.editor.deleteCharBackward": ["backspace"],
      ...overrides,
   };

   return {
      matches(data: string, keybinding: string) {
         return (bindings[keybinding] ?? []).includes(data);
      },
      getKeys(keybinding: string) {
         return bindings[keybinding] ?? [];
      },
   };
}

type AskComponentFactory = (
   tui: unknown,
   theme: unknown,
   keybindings: unknown,
   done: (value: unknown) => void,
) => { handleInput(data: string): void };

beforeAll(() => {
   // Model the failure mode from https://github.com/edlsh/pi-ask-user/issues/17.
   // `getMarkdownTheme()` returns a bag of closures that read through a Proxy
   // over the host's theme singleton. When the extension's bundled copy of
   // `@earendil-works/pi-coding-agent` is a different module instance than
   // the host's (e.g. legacy `@mariozechner/*` host ≤ Pi 0.73.1, where npm
   // cannot dedupe across scopes), our copy's singleton is never initialised
   // and any property read throws "Theme not initialized. Call initTheme()
   // first." Constructing the bag itself succeeds; the throw surfaces lazily
   // on `mdTheme.bold(...)` from inside pi-tui's `Markdown.render`. The
   // extension MUST detect this and fall back to plain `Text` rendering.
   const uninitialisedTheme = new Proxy({}, {
      get(_target, prop) {
         throw new Error(`Theme not initialized. Call initTheme() first. (read ${String(prop)})`);
      },
   });
   const brokenMarkdownTheme = {
      bold: (text: string) => (uninitialisedTheme as any).bold(text),
      italic: (text: string) => (uninitialisedTheme as any).italic(text),
      heading: (text: string) => (uninitialisedTheme as any).fg("mdHeading", text),
   };

   mock.module("@earendil-works/pi-coding-agent", () => ({
      DynamicBorder: class { },
      getMarkdownTheme: () => brokenMarkdownTheme,
      rawKeyHint: (key: string, description: string) => `${key} ${description}`,
   }));

   mock.module("@earendil-works/pi-tui", () => ({
      Container: MockContainer,
      CURSOR_MARKER: "\x1b_pi:c\x07",
      Editor: MockEditor,
      Key: {
         escape: "escape",
         enter: "enter",
         up: "up",
         down: "down",
         pageUp: "pageUp",
         pageDown: "pageDown",
         home: "home",
         end: "end",
         space: "space",
         backspace: "backspace",
         ctrl: (key: string) => `ctrl+${key}`,
         alt: (key: string) => `alt+${key}`,
         shift: (key: string) => `shift+${key}`,
         tab: "tab",
      },
      Markdown: class extends MockText {
         private mdTheme: any;
         constructor(text: string, _a: number, _b: number, theme: any) {
            super(text);
            this.mdTheme = theme;
         }
         render() {
            // Mirror pi-tui Markdown.render: invoke theme.bold during render
            // so #17-style regressions surface as render-time crashes in
            // tests instead of silently passing.
            return super.render().map((line) => this.mdTheme.bold(line));
         }
      },
      matchesKey: (data: string, key: string) => data === key
         || (key === "alt+o" && /^\x1b\[111;3:[123]u$/.test(data)),
      isKeyRepeat: (data: string) => data.includes(":2u"),
      isKeyRelease: (data: string) => data.includes(":3u"),
      Spacer: class {
         render() {
            return [""];
         }
      },
      Text: MockText,
      truncateToWidth: (text: string) => text,
      wrapTextWithAnsi: (text: string, width = 80) => wrapPlainText(text, width),
      decodeKittyPrintable: (data: string) => (data.length === 1 ? data : undefined),
      fuzzyFilter: <T>(items: T[], query: string, getText: (item: T) => string) => {
         const normalized = query.trim().toLowerCase();
         if (!normalized) return items;
         return items.filter((item) => getText(item).toLowerCase().includes(normalized));
      },
   }));

   mock.module("@sinclair/typebox", () => ({
      Type: {
         Object: (value: unknown) => value,
         String: (value?: unknown) => value,
         Optional: (value: unknown) => value,
         Array: (value: unknown) => value,
         Union: (value: unknown) => value,
         Literal: (value: unknown) => value,
         Boolean: (value?: unknown) => value,
         Number: (value?: unknown) => value,
         Unsafe: (value: unknown) => value,
      },
   }));

   // Isolate preference resolution from the developer's real agent directory,
   // even when PI_CODING_AGENT_DIR points at a configured one: a local
   // ask-user.json must not leak into overlay/layout defaults. Tests that
   // exercise the settings file point this at their own temp directory via
   // stubEnv, which restores this baseline afterwards.
   isolatedAgentDir = mkdtempSync(join(tmpdir(), "ask-user-test-agent-dir-"));
   originalAgentDir = process.env.PI_CODING_AGENT_DIR;
   process.env.PI_CODING_AGENT_DIR = isolatedAgentDir;

   // The developer's own PI_ASK_USER_* preferences must not change the defaults
   // under test either. Tests that exercise one set it through stubEnv.
   for (const key of Object.keys(process.env)) {
      if (!key.startsWith("PI_ASK_USER_")) continue;
      originalPreferences[key] = process.env[key]!;
      delete process.env[key];
   }
});

afterAll(() => {
   mock.module("@earendil-works/pi-tui", () => realPiTuiExports);
   if (originalAgentDir === undefined) {
      delete process.env.PI_CODING_AGENT_DIR;
   } else {
      process.env.PI_CODING_AGENT_DIR = originalAgentDir;
   }
   Object.assign(process.env, originalPreferences);
   originalPreferences = {};
});

type RegisteredTool = {
   execute: (...args: any[]) => Promise<any>;
   renderResult: (result: any, options: any, theme: any, context?: any) => any;
};

function stubEnv(key: string, value: string): void {
   const original = process.env[key];
   process.env[key] = value;
   onTestFinished(() => {
      if (original === undefined) {
         delete process.env[key];
      } else {
         process.env[key] = original;
      }
   });
}

async function setupTool(): Promise<RegisteredTool> {
   const { default: askUserExtension } = await import("./index");
   let registeredTool: RegisteredTool | undefined;
   emittedEvents = [];
   const pi = {
      registerTool(tool: RegisteredTool) {
         registeredTool = tool;
      },
      // Lifecycle hooks (the Tern card registration); these tests never start a session.
      on() {},
      events: {
         emit(name: string, payload: any) {
            emittedEvents.push({ name, payload });
         },
      },
   } as any;

   askUserExtension(pi);

   if (!registeredTool) {
      throw new Error("Tool was not registered");
   }

   return registeredTool;
}

async function rejectedError(promise: Promise<unknown>): Promise<Error> {
   try {
      await promise;
   } catch (error) {
      if (error instanceof Error) return error;
      throw new Error(`Expected an Error rejection, received ${String(error)}`);
   }
   throw new Error("Expected promise to reject");
}

function createTheme() {
   return {
      fg: (_color: string, text: string) => text,
      bold: (text: string) => text,
   };
}

function renderSingleSelectFromFactory(factory: unknown, width = 120): string {
   // The custom UI callback is untyped in the test harness; narrow only the surface exercised here.
   const createComponent = factory as unknown as (
      tui: unknown,
      theme: unknown,
      keybindings: unknown,
      done: () => void,
   ) => { singleSelectList: { render: (renderWidth: number) => string[] } };
   const component = createComponent(
      { requestRender() { }, terminal: { rows: 24 } },
      createTheme(),
      createKeybindings(),
      () => { },
   );
   return component.singleSelectList.render(width).join("\n");
}

describe("ask_user", () => {
   test("registers with executionMode 'sequential' so the agent loop awaits the user's answer before other tool calls run", async () => {
      const tool = await setupTool();
      expect((tool as any).executionMode).toBe("sequential");
   });

   test("emits Herdr blocked lifecycle while awaiting a structured answer", async () => {
      const tool = await setupTool();

      await tool.execute(
         "tool-call-id",
         { question: "Continue?", options: ["Yes"] },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: { custom: async () => ({ kind: "selection", selections: ["Yes"] }) },
         },
      );

      expect(emittedEvents.filter((event) => event.name === "herdr:blocked")).toEqual([
         { name: "herdr:blocked", payload: { active: true, label: "Waiting for user response" } },
         { name: "herdr:blocked", payload: { active: false } },
      ]);
   });

   test("emits Herdr blocked lifecycle while awaiting a freeform answer", async () => {
      const tool = await setupTool();

      await tool.execute(
         "tool-call-id",
         { question: "Why?", options: [] },
         undefined,
         undefined,
         { hasUI: true, ui: { input: async () => "Because" } },
      );

      expect(emittedEvents.filter((event) => event.name === "herdr:blocked")).toEqual([
         { name: "herdr:blocked", payload: { active: true, label: "Waiting for user response" } },
         { name: "herdr:blocked", payload: { active: false } },
      ]);
   });

   test("throws and clears Herdr blocked lifecycle when structured UI rejects", async () => {
      const tool = await setupTool();

      const error = await rejectedError(tool.execute(
         "tool-call-id",
         { question: "Continue?", options: ["Yes"] },
         undefined,
         undefined,
         { hasUI: true, ui: { custom: async () => { throw new Error("UI failed"); } } },
      ));

      expect(error.message).toBe("UI failed");
      expect(emittedEvents.filter((event) => event.name === "herdr:blocked")).toEqual([
         { name: "herdr:blocked", payload: { active: true, label: "Waiting for user response" } },
         { name: "herdr:blocked", payload: { active: false } },
      ]);
   });

   test("throws when interactive UI is unavailable", async () => {
      const tool = await setupTool();

      const error = await rejectedError(tool.execute(
         "tool-call-id",
         { question: "Continue?", options: ["Yes", "No"] },
         undefined,
         undefined,
         { hasUI: false },
      ));

      expect(error.message).toContain("Ask requires interactive mode");
      expect(error.message).toContain("Continue?");
      expect(error.message).toContain("1. Yes");
      expect(error.message).toContain("2. No");
   });

   test("clears Herdr blocked lifecycle when freeform input is cancelled", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         { question: "Why?", options: [] },
         undefined,
         undefined,
         { hasUI: true, ui: { input: async () => undefined } },
      );

      expect(result.details.cancelled).toBe(true);
      expect(emittedEvents.filter((event) => event.name === "herdr:blocked")).toEqual([
         { name: "herdr:blocked", payload: { active: true, label: "Waiting for user response" } },
         { name: "herdr:blocked", payload: { active: false } },
      ]);
   });

   describe("issue #51 event payload redaction", () => {
      const answerFreeform = (tool: RegisteredTool) =>
         tool.execute(
            "tool-call-id",
            { question: "Why?", context: "secret context", options: [] },
            undefined,
            undefined,
            { hasUI: true, ui: { input: async () => "my private answer" } },
         );
      const cancelStructured = (tool: RegisteredTool) =>
         tool.execute(
            "tool-call-id",
            { question: "Pick", context: "secret context", options: ["A", "B"] },
            undefined,
            undefined,
            { hasUI: true, ui: { custom: async () => null } },
         );

      test("ask:answered carries only the question and response kind by default", async () => {
         const tool = await setupTool();
         const result = await answerFreeform(tool);

         expect(result.details.response).toEqual({ kind: "freeform", text: "my private answer" });
         expect(emittedEvents.filter((event) => event.name === "ask:answered")).toEqual([
            { name: "ask:answered", payload: { question: "Why?", response: { kind: "freeform" } } },
         ]);
      });

      test("ask:cancelled carries only the question by default", async () => {
         const tool = await setupTool();
         const result = await cancelStructured(tool);

         expect(result.details.cancelled).toBe(true);
         expect(emittedEvents.filter((event) => event.name === "ask:cancelled")).toEqual([
            { name: "ask:cancelled", payload: { question: "Pick" } },
         ]);
      });

      test("PI_ASK_USER_EMIT_FULL_EVENTS=true restores the full payloads", async () => {
         stubEnv("PI_ASK_USER_EMIT_FULL_EVENTS", "true");
         const tool = await setupTool();
         await answerFreeform(tool);
         await cancelStructured(tool);

         expect(emittedEvents.filter((event) => event.name.startsWith("ask:"))).toEqual([
            {
               name: "ask:answered",
               payload: { question: "Why?", context: "secret context", response: { kind: "freeform", text: "my private answer" } },
            },
            {
               name: "ask:cancelled",
               payload: {
                  question: "Pick",
                  context: "secret context",
                  options: [{ title: "A" }, { title: "B" }],
               },
            },
         ]);
      });
   });

   test("uses overlay mode by default", async () => {
      const tool = await setupTool();
      let capturedOptions: any;

      await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["A", "B"],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (_factory: any, options: any) => {
                  capturedOptions = options;
                  return null;
               },
            },
         },
      );

      expect(capturedOptions.overlay).toBe(true);
      expect(capturedOptions.overlayOptions.visible).toBeUndefined();
      expect(capturedOptions.blocked).toEqual({ kind: "question", message: "Waiting for user response" });
   });

   test("uses non-overlay custom UI when displayMode is inline", async () => {
      const tool = await setupTool();
      let capturedOptions: any;

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["A", "B"],
            displayMode: "inline",
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (_factory: any, options: any) => {
                  capturedOptions = options;
                  return null;
               },
            },
         },
      );

      expect(capturedOptions).toEqual({ blocked: { kind: "question", message: "Waiting for user response" } });
      expect(result.details.cancelled).toBe(true);
   });

   test("batch prompts pass the native blocked descriptor in overlay and inline modes", async () => {
      const tool = await setupTool();
      const expectedBlocked = { kind: "question", message: "Waiting for user response" };
      for (const displayMode of ["overlay", "inline"] as const) {
         let capturedOptions: any;
         await tool.execute(
            "tool-call-id",
            {
               questions: [
                  { question: "First?", options: ["A"] },
                  { question: "Second?", options: ["B"] },
               ],
               displayMode,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     capturedOptions = options;
                     return null;
                  },
               },
            },
         );
         expect(capturedOptions?.blocked).toEqual(expectedBlocked);
         if (displayMode === "inline") {
            expect(capturedOptions?.overlay).toBeUndefined();
         } else {
            expect(capturedOptions?.overlay).toBe(true);
         }
      }
   });

   test("inline mode resolves with the user's selection", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["A", "B"],
            displayMode: "inline",
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) =>
                  await new Promise((resolve) => {
                     factory(
                        { requestRender() { }, terminal: { rows: 24 } },
                        createTheme(),
                        createKeybindings(),
                        resolve,
                     );
                     resolve({ kind: "selection", selections: ["A"] });
                  }),
            },
         },
      );

      expect(result.details.cancelled).toBe(false);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["A"] });
   });

   test("inline mode still respects timeout cancellation", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["A", "B"],
            displayMode: "inline",
            timeout: 5,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) =>
                  await new Promise((resolve) => {
                     factory(
                        { requestRender() { }, terminal: { rows: 24 } },
                        createTheme(),
                        createKeybindings(),
                        resolve,
                     );
                  }),
            },
         },
      );

      expect(result.details.cancelled).toBe(true);
      expect(result.details.response).toBeNull();
   });

   test("uses PI_ASK_USER_DISPLAY_MODE env var when call-level displayMode is omitted", async () => {
      stubEnv("PI_ASK_USER_DISPLAY_MODE", "inline");
      const tool = await setupTool();
      let capturedOptions: any;

      await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["A", "B"],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (_factory: any, options: any) => {
                  capturedOptions = options;
                  return null;
               },
            },
         },
      );

      expect(capturedOptions).toEqual({ blocked: { kind: "question", message: "Waiting for user response" } });
   });

   test("normalizes PI_ASK_USER_DISPLAY_MODE before applying it", async () => {
      stubEnv("PI_ASK_USER_DISPLAY_MODE", " INLINE ");
      const tool = await setupTool();
      let capturedOptions: unknown;

      await tool.execute(
         "tool-call-id",
         { question: "Which option should we use?", options: ["A", "B"] },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (_factory: unknown, options: unknown) => {
                  capturedOptions = options;
                  return null;
               },
            },
         },
      );

      expect(capturedOptions).toEqual({ blocked: { kind: "question", message: "Waiting for user response" } });
   });

   test("call-level displayMode overrides PI_ASK_USER_DISPLAY_MODE env var", async () => {
      stubEnv("PI_ASK_USER_DISPLAY_MODE", "inline");
      const tool = await setupTool();
      let capturedOptions: any;

      await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["A", "B"],
            displayMode: "overlay",
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (_factory: any, options: any) => {
                  capturedOptions = options;
                  return null;
               },
            },
         },
      );

      expect(capturedOptions.overlay).toBe(true);
   });

   test("ignores unrecognised PI_ASK_USER_DISPLAY_MODE value and falls back to overlay", async () => {
      stubEnv("PI_ASK_USER_DISPLAY_MODE", "fullscreen");
      const tool = await setupTool();
      let capturedOptions: any;

      await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["A", "B"],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (_factory: any, options: any) => {
                  capturedOptions = options;
                  return null;
               },
            },
         },
      );

      expect(capturedOptions.overlay).toBe(true);
   });

   describe("overlay hide/show toggle (alt+o)", () => {
      function createOverlayHandle() {
         let hidden = false;
         const calls: boolean[] = [];
         return {
            handle: {
               hide() { },
               setHidden(value: boolean) {
                  hidden = value;
                  calls.push(value);
               },
               isHidden() {
                  return hidden;
               },
               focus() { },
               unfocus() { },
               isFocused() {
                  return false;
               },
            },
            calls,
         };
      }

      test("registers an onTerminalInput listener and passes onHandle in overlay mode", async () => {
         const tool = await setupTool();
         let capturedOptions: any;
         let inputHandler: ((data: string) => any) | undefined;
         let unsubscribed = false;

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"] },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     capturedOptions = options;
                     return null;
                  },
                  onTerminalInput: (handler: (data: string) => any) => {
                     inputHandler = handler;
                     return () => {
                        unsubscribed = true;
                     };
                  },
                  notify: () => { },
               },
            },
         );

         expect(typeof capturedOptions.onHandle).toBe("function");
         expect(typeof inputHandler).toBe("function");
         expect(unsubscribed).toBe(true);
      });

      test("does not register onTerminalInput in inline mode", async () => {
         const tool = await setupTool();
         let registered = false;

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"], displayMode: "inline" },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => null,
                  onTerminalInput: () => {
                     registered = true;
                     return () => { };
                  },
               },
            },
         );

         expect(registered).toBe(false);
      });

      test("alt+o toggles overlay visibility via OverlayHandle.setHidden", async () => {
         const tool = await setupTool();
         const { handle, calls } = createOverlayHandle();
         let inputHandler: ((data: string) => any) | undefined;
         const notifications: Array<{ message: string; type?: string }> = [];

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"] },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     options.onHandle?.(handle);
                     // Kitty progressive keyboard reporting emits repeat and
                     // release events in addition to the initial press. They
                     // must be consumed without toggling the overlay again.
                     const firstResult = inputHandler?.("\x1b[111;3:1u");
                     const repeatResult = inputHandler?.("\x1b[111;3:2u");
                     const releaseResult = inputHandler?.("\x1b[111;3:3u");
                     const secondResult = inputHandler?.("\x1b[111;3:1u");
                     expect(firstResult).toEqual({ consume: true });
                     expect(repeatResult).toEqual({ consume: true });
                     expect(releaseResult).toEqual({ consume: true });
                     expect(secondResult).toEqual({ consume: true });
                     return null;
                  },
                  onTerminalInput: (handler: (data: string) => any) => {
                     inputHandler = handler;
                     return () => { };
                  },
                  notify: (message: string, type?: string) => {
                     notifications.push({ message, type });
                  },
               },
            },
         );

         expect(calls).toEqual([true, false]);
         expect(notifications).toHaveLength(1);
         expect(notifications[0]?.message).toContain("alt+o");
         expect(notifications[0]?.type).toBe("info");
      });

      test("does not consume ctrl+o from the terminal listener", async () => {
         const tool = await setupTool();
         const { handle, calls } = createOverlayHandle();
         let inputHandler: ((data: string) => any) | undefined;

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"] },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     options.onHandle?.(handle);
                     const result = inputHandler?.("ctrl+o");
                     expect(result).toBeUndefined();
                     return null;
                  },
                  onTerminalInput: (handler: (data: string) => any) => {
                     inputHandler = handler;
                     return () => { };
                  },
                  notify: () => { },
               },
            },
         );

         expect(calls).toEqual([]);
      });

      test("does not force a hidden overlay visible during cleanup", async () => {
         const tool = await setupTool();
         const { handle, calls } = createOverlayHandle();
         let inputHandler: ((data: string) => any) | undefined;

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"] },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     options.onHandle?.(handle);
                     // Hide and resolve while still hidden.
                     inputHandler?.("alt+o");
                     return null;
                  },
                  onTerminalInput: (handler: (data: string) => any) => {
                     inputHandler = handler;
                     return () => { };
                  },
                  notify: () => { },
               },
            },
         );

         expect(calls).toEqual([true]);
      });

      test("per-call overlayToggleKey replaces the default alt+o binding", async () => {
         const tool = await setupTool();
         const { handle, calls } = createOverlayHandle();
         let inputHandler: ((data: string) => any) | undefined;
         const notifications: Array<{ message: string; type?: string }> = [];

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"], overlayToggleKey: "alt+h" },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     options.onHandle?.(handle);
                     const ignored = inputHandler?.("alt+o");
                     const consumed = inputHandler?.("alt+h");
                     expect(ignored).toBeUndefined();
                     expect(consumed).toEqual({ consume: true });
                     return null;
                  },
                  onTerminalInput: (handler: (data: string) => any) => {
                     inputHandler = handler;
                     return () => { };
                  },
                  notify: (message: string, type?: string) => {
                     notifications.push({ message, type });
                  },
               },
            },
         );

         expect(calls).toEqual([true]);
         expect(notifications).toHaveLength(1);
         expect(notifications[0]?.message).toContain("alt+h");
      });

      test("PI_ASK_USER_OVERLAY_TOGGLE_KEY env var overrides default", async () => {
         stubEnv("PI_ASK_USER_OVERLAY_TOGGLE_KEY", "alt+h");
         const tool = await setupTool();
         const { handle, calls } = createOverlayHandle();
         let inputHandler: ((data: string) => any) | undefined;

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"] },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     options.onHandle?.(handle);
                     const ignored = inputHandler?.("alt+o");
                     const consumed = inputHandler?.("alt+h");
                     expect(ignored).toBeUndefined();
                     expect(consumed).toEqual({ consume: true });
                     return null;
                  },
                  onTerminalInput: (handler: (data: string) => any) => {
                     inputHandler = handler;
                     return () => { };
                  },
                  notify: () => { },
               },
            },
         );

         expect(calls).toEqual([true]);
      });

      test("per-call overlayToggleKey wins over env var", async () => {
         stubEnv("PI_ASK_USER_OVERLAY_TOGGLE_KEY", "alt+h");
         const tool = await setupTool();
         const { handle, calls } = createOverlayHandle();
         let inputHandler: ((data: string) => any) | undefined;

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"], overlayToggleKey: "alt+x" },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     options.onHandle?.(handle);
                     const ignoredEnv = inputHandler?.("alt+h");
                     const consumed = inputHandler?.("alt+x");
                     expect(ignoredEnv).toBeUndefined();
                     expect(consumed).toEqual({ consume: true });
                     return null;
                  },
                  onTerminalInput: (handler: (data: string) => any) => {
                     inputHandler = handler;
                     return () => { };
                  },
                  notify: () => { },
               },
            },
         );

         expect(calls).toEqual([true]);
      });

      test("overlayToggleKey 'off' disables the listener entirely", async () => {
         const tool = await setupTool();
         let registered = false;

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"], overlayToggleKey: "off" },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => null,
                  onTerminalInput: () => {
                     registered = true;
                     return () => { };
                  },
               },
            },
         );

         expect(registered).toBe(false);
      });

      test("invalid overlayToggleKey falls through to env var", async () => {
         stubEnv("PI_ASK_USER_OVERLAY_TOGGLE_KEY", "alt+h");
         const tool = await setupTool();
         const { handle, calls } = createOverlayHandle();
         let inputHandler: ((data: string) => any) | undefined;

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"], overlayToggleKey: "++bad++" },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     options.onHandle?.(handle);
                     const consumed = inputHandler?.("alt+h");
                     expect(consumed).toEqual({ consume: true });
                     return null;
                  },
                  onTerminalInput: (handler: (data: string) => any) => {
                     inputHandler = handler;
                     return () => { };
                  },
                  notify: () => { },
               },
            },
         );

         expect(calls).toEqual([true]);
      });
   });

   test("renders partial updates as waiting state instead of a successful empty answer", async () => {
      const tool = await setupTool();
      let partialUpdate: any;

      await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["A", "B"],
         },
         undefined,
         (update: any) => {
            partialUpdate = update;
         },
         {
            hasUI: true,
            ui: {
               custom: async () => null,
            },
         },
      );

      const component = tool.renderResult(partialUpdate, { expanded: false, isPartial: true }, createTheme()) as any;
      const rendered = component.render(120).join("\n");

      expect(rendered).toContain("Waiting for user input...");
      expect(rendered).not.toContain("✓");
   });

   test("renders thrown tool failures as errors", async () => {
      const tool = await setupTool();
      const component = tool.renderResult(
         { content: [{ type: "text", text: "UI failed" }], details: undefined },
         { expanded: false, isPartial: false },
         createTheme(),
         { isError: true },
      ) as any;

      const rendered = component.render(120).join("\n");

      expect(rendered).toContain("✗ UI failed");
      expect(rendered).not.toContain("Cancelled");
   });

   test("marks each selected option in expanded multi-select results", async () => {
      const tool = await setupTool();
      const component = tool.renderResult(
         {
            content: [{ type: "text", text: "User answered: A, B" }],
            details: {
               question: "Choose one or more",
               options: [{ title: "A" }, { title: "B" }, { title: "C" }],
               response: { kind: "selection", selections: ["A", "B"] },
               cancelled: false,
            },
         },
         { expanded: true, isPartial: false },
         createTheme(),
      ) as any;

      const rendered = component.render(120).join("\n");

      expect(rendered).toContain("● A");
      expect(rendered).toContain("● B");
      expect(rendered).toContain("○ C");
   });

   test("renders selection comments separately in expanded results", async () => {
      const tool = await setupTool();
      const component = tool.renderResult(
         {
            content: [{ type: "text", text: "User answered: Blue" }],
            details: {
               question: "Pick a color",
               options: [{ title: "Red" }, { title: "Blue" }, { title: "Green" }],
               response: { kind: "selection", selections: ["Blue"], comment: "Match the current brand palette." },
               cancelled: false,
            },
         },
         { expanded: true, isPartial: false },
         createTheme(),
      ) as any;

      const rendered = component.render(120).join("\n");

      expect(rendered).toContain("● Blue");
      expect(rendered).toContain("Comment:");
      expect(rendered).toContain("Match the current brand palette.");
   });


   test("enters freeform mode without editor theme crashes", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["A", "B"],
            allowFreeform: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );

                  component.handleInput("down");
                  component.handleInput("down");
                  component.handleInput("enter");

                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.cancelled).toBe(true);
   });

   test("uses shared confirm keybinding in single-select mode", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["A", "B"],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: string | null | undefined;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings({ "tui.select.confirm": ["x"] }),
                     (value: string | null) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("x");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["A"] });
      expect(result.details.cancelled).toBe(false);
   });

   test("forwards ctrl+enter to the editor instead of submitting freeform mode", async () => {
      const tool = await setupTool();
      editorInputs = [];
      editorText = "draft answer";

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["A", "B"],
            allowFreeform: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: string | null | undefined;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: string | null) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("down");
                  component.handleInput("down");
                  component.handleInput("enter");
                  component.handleInput("ctrl+enter");

                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.cancelled).toBe(true);
      expect(editorInputs).toEqual(["ctrl+enter"]);
   });

   test("filters single-select options from typed search before confirming", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "Beta", "Gamma"],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: string | null | undefined;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: string | null) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("b");
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["Beta"] });
      expect(result.details.cancelled).toBe(false);
   });

   test("navigates single-select options with ctrl+j (vim down)", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "Beta", "Gamma"],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: string | null | undefined;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: string | null) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("ctrl+j");
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["Beta"] });
      expect(result.details.cancelled).toBe(false);
   });

   test("wraps to last option when ctrl+k (vim up) is pressed at the top", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "Beta", "Gamma"],
            allowFreeform: false,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: string | null | undefined;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: string | null) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("ctrl+k");
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["Gamma"] });
      expect(result.details.cancelled).toBe(false);
   });

   test("treats bare j as fuzzy-search input rather than navigation", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "June", "Gamma"],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: string | null | undefined;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: string | null) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("j");
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["June"] });
      expect(result.details.cancelled).toBe(false);
   });

   test("navigates multi-select options with ctrl+j before toggling", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which options should we use?",
            options: ["Alpha", "Beta", "Gamma"],
            allowMultiple: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: any;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: any) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("ctrl+j");
                  component.handleInput("space");
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["Beta"] });
      expect(result.details.cancelled).toBe(false);
   });

   test("multi-select ignores enter until an option is ticked and updates hints per focused row", async () => {
      const tool = await setupTool();
      let initialHelp = "";
      let tickedHelp = "";
      let commentHelp = "";
      let freeformHelp = "";
      let resolvedAfterEmptyEnter: unknown = "unset";

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Toppings?",
            options: ["Cheese", "Olives"],
            allowMultiple: true,
            allowFreeform: true,
            allowComment: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: any;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: any) => {
                        resolved = value;
                     },
                  );

                  initialHelp = component.render(120).join("\n");
                  component.handleInput("down");
                  component.handleInput("enter");
                  resolvedAfterEmptyEnter = resolved;

                  // Move to comment toggle row, then "Type something." row.
                  component.handleInput("down");
                  commentHelp = component.render(120).join("\n");
                  component.handleInput("down");
                  freeformHelp = component.render(120).join("\n");

                  // Tick Cheese via number key and submit.
                  component.handleInput("1");
                  tickedHelp = component.render(120).join("\n");
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(resolvedAfterEmptyEnter).toBeUndefined();
      expect(initialHelp).toContain("space select");
      expect(initialHelp).not.toContain("enter submit");
      expect(commentHelp).toContain("space/enter toggle context");
      expect(commentHelp).not.toContain("enter submit");
      expect(freeformHelp).toContain("space/enter custom response");
      expect(freeformHelp).not.toContain("enter submit");
      expect(tickedHelp).toContain("space toggle");
      expect(tickedHelp).toContain("enter submit");
      expect(result.details.cancelled).toBe(false);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["Cheese"] });
   });

   test("Tern Submit action with nothing ticked on a special multi-select row stays open instead of cancelling", async () => {
      const tool = await setupTool();
      const nativeSymbol = Symbol.for("pi-tern.component.v1");
      let resolvedAfterSubmit: unknown = "unset";

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Toppings?",
            options: ["Cheese", "Olives"],
            allowMultiple: true,
            allowFreeform: true,
            allowComment: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: any;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: any) => {
                        resolved = value;
                     },
                  );

                  // Move focus to the comment row without ticking any option.
                  component.handleInput("down");
                  component.handleInput("down");
                  let handler: ((event: any) => void) | undefined;
                  component[nativeSymbol]({
                     requestRender() { },
                     field() { },
                     onEvent(fn: (event: any) => void) {
                        handler = fn;
                     },
                  });
                  handler?.({ ev: "action", act: "submit" });
                  resolvedAfterSubmit = resolved;

                  // Now tick Cheese and submit.
                  component.handleInput("1");
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(resolvedAfterSubmit).toBeUndefined();
      expect(result.details.cancelled).toBe(false);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["Cheese"] });
   });

   test("keeps single-select search usable when comment toggling is enabled", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Chrome", "Firefox", "Safari"],
            allowComment: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: string | null | undefined;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: string | null) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("c");
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["Chrome"] });
      expect(result.details.cancelled).toBe(false);
   });

   test("uses PI_ASK_USER_ALLOW_COMMENT when allowComment is omitted", async () => {
      stubEnv("PI_ASK_USER_ALLOW_COMMENT", "true");
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         { question: "Which option should we use?", options: ["Chrome", "Firefox"] },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: AskComponentFactory) => {
                  let resolved: unknown;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value) => { resolved = value; },
                  );
                  component.handleInput("ctrl+g");
                  component.handleInput("enter");
                  // Discriminator: with the env preference applied, the first
                  // enter enters comment mode instead of resolving.
                  expect(resolved).toBeUndefined();
                  editorText = "Prefer the default browser everywhere.";
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.details.response).toEqual({
         kind: "selection",
         selections: ["Chrome"],
         comment: "Prefer the default browser everywhere.",
      });
   });

   test("call-level allowComment false overrides PI_ASK_USER_ALLOW_COMMENT", async () => {
      stubEnv("PI_ASK_USER_ALLOW_COMMENT", "true");
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         { question: "Which option should we use?", options: ["Chrome", "Firefox"], allowComment: false },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: AskComponentFactory) => {
                  let resolved: unknown;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value) => { resolved = value; },
                  );
                  component.handleInput("ctrl+g");
                  component.handleInput("enter");
                  // Discriminator: per-call false wins, so ctrl+g is a no-op
                  // and the first enter resolves the selection immediately.
                  expect(resolved).not.toBeUndefined();
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.details.response).toEqual({ kind: "selection", selections: ["Chrome"] });
   });

   test("treats out-of-range number keys as search input in single-select mode", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "Beta 7", "Gamma"],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: string | null | undefined;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: string | null) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("7");
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["Beta 7"] });
      expect(result.details.cancelled).toBe(false);
   });

   test("keeps freeform available when search filters out every option", async () => {
      const tool = await setupTool();
      editorInputs = [];

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "Beta"],
            allowFreeform: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: string | null | undefined;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: string | null) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("z");
                  component.handleInput("z");
                  component.handleInput("z");
                  component.handleInput("enter");
                  editorText = "custom from editor";
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      const answeredEvent = emittedEvents.find((event) => event.name === "ask:answered");

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({ kind: "freeform", text: "custom from editor" });
      expect(result.details.cancelled).toBe(false);
      expect(answeredEvent?.payload).toEqual({ question: "Which option should we use?", response: { kind: "freeform" } });
      expect(editorInputs).toEqual(["enter"]);
   });

   test("shows the remapped cancel key in freeform help text", async () => {
      const tool = await setupTool();
      let helpText = "";

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "Beta"],
            allowFreeform: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings({ "tui.select.cancel": ["q"] }),
                     () => { },
                  );

                  component.handleInput("down");
                  component.handleInput("down");
                  component.handleInput("enter");
                  helpText = (component as any).helpText.render().join("\n");
                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(helpText).toContain("alt+o hide");
      expect(helpText).toContain("q cancel");
      expect(helpText).not.toContain("ctrl+c cancel");
   });

   test("renders a details pane for wide single-select layouts", async () => {
      const tool = await setupTool();
      let rendered = "";

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: [
               { title: "Alpha", description: "The alpha option keeps the rollout conservative." },
               { title: "Beta", description: "The beta option favors faster iteration." },
            ],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  rendered = ((component as any).singleSelectList as any).render(120).join("\n");
                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(rendered).toContain("## Alpha");
      expect(rendered).toContain("The alpha option keeps the rollout conservative.");
   });

   test("keeps wide single-select prompts in one column when requested", async () => {
      const tool = await setupTool();
      let rendered = "";

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: [
               { title: "Alpha", description: "The alpha option stays below its title." },
               { title: "Beta", description: "The beta option stays below its title." },
            ],
            singleSelectLayout: "list",
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: unknown) => {
                  rendered = renderSingleSelectFromFactory(factory);
                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(rendered).toContain("The alpha option stays below its title.");
      expect(rendered).not.toContain("## Alpha");
      expect(rendered).not.toContain(" │ ");
   });

   test("uses PI_ASK_USER_SINGLE_SELECT_LAYOUT unless the call overrides it", async () => {
      stubEnv("PI_ASK_USER_SINGLE_SELECT_LAYOUT", "list");
      const tool = await setupTool();
      const render = async (singleSelectLayout?: "auto") => {
         let output = "";
         await tool.execute(
            "tool-call-id",
            {
               question: "Which option should we use?",
               options: [{ title: "Alpha", description: "Alpha details." }],
               singleSelectLayout,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (factory: unknown) => {
                     output = renderSingleSelectFromFactory(factory);
                     return null;
                  },
               },
            },
         );
         return output;
      };

      expect(await render()).not.toContain("## Alpha");
      expect(await render("auto")).toContain("## Alpha");
   });

   test("shows a custom response preview in the wide details pane", async () => {
      const tool = await setupTool();
      let rendered = "";

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "Beta"],
            allowFreeform: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  component.handleInput("down");
                  component.handleInput("down");
                  rendered = ((component as any).singleSelectList as any).render(120).join("\n");
                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(rendered).toContain("Custom response");
      expect(rendered).toContain("Open the editor to write **any** answer.");
   });

   test("falls back to the single-column list on narrow widths", async () => {
      const tool = await setupTool();
      let rendered = "";

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: [
               { title: "Alpha", description: "The alpha option keeps the rollout conservative." },
               { title: "Beta", description: "The beta option favors faster iteration." },
            ],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  rendered = ((component as any).singleSelectList as any).render(60).join("\n");
                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(rendered).not.toContain("Details");
      expect(rendered).not.toContain(" │ ");
      expect(rendered).toContain("The alpha option keeps the rollout conservative.");
   });

   test("collapses oversized context on small terminals (40x12) and opens it expanded when space allows (60x20)", async () => {
      const tool = await setupTool();
      const renderAt = async (width: number, rows: number) => {
         let rendered: string[] = [];
         await tool.execute(
            "tool-call-id",
            {
               question: "Which deployment strategy should we use?",
               context: "Decision-critical context detail. ".repeat(80),
               options: ["Alpha", "Beta"],
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (factory: any) => {
                     const component = factory(
                        { requestRender() { }, terminal: { rows } },
                        createTheme(),
                        createKeybindings(),
                        () => { },
                     );
                     rendered = component.render(width);
                     return null;
                  },
               },
            },
         );
         return rendered;
      };

      const small = (await renderAt(40, 12)).join("\n").replace(/\s+/g, " ");
      expect(small).toContain("Which deployment strategy should we");
      expect(small).toContain("use?");
      expect(small).toContain("→ 1. Alpha");
      expect(small).toContain("Context (");
      expect(small).toContain("ctrl+e");
      expect(small).not.toContain("Decision-critical context detail.");

      const mediumLines = await renderAt(60, 20);
      const medium = mediumLines.join("\n").replace(/\s+/g, " ");
      expect(mediumLines.length).toBeLessThanOrEqual(17);
      expect(medium).toContain("Which deployment strategy should we use?");
      expect(medium).toContain("Decision-critical context detail.");
      expect(medium).toContain("→ 1. Alpha");
      expect(medium).toContain("ctrl+e collapse context");
      expect(medium).not.toContain("Context (");
   });

   test("expands and re-collapses long context without losing filtered selection", async () => {
      const tool = await setupTool();
      let collapsed = "";
      let expanded = "";
      let recollapsed = "";

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            context: "Context detail. ".repeat(80),
            options: ["Alpha", "Beta"],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: unknown;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 12 } },
                     createTheme(),
                     createKeybindings(),
                     (value: unknown) => { resolved = value; },
                  );
                  component.handleInput("b");
                  collapsed = component.render(50).join("\n");
                  component.handleInput("ctrl+e");
                  component.render(50);
                  component.handleInput("end");
                  expanded = component.render(50).join("\n");
                  component.handleInput("ctrl+e");
                  recollapsed = component.render(50).join("\n");
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(collapsed).toContain("Context (");
      expect(expanded).toContain("Context detail.");
      expect(expanded).toContain("Beta");
      expect(recollapsed).not.toContain("Context detail.");
      expect(result.details.response).toEqual({ kind: "selection", selections: ["Beta"] });
      expect(result.details.context).toContain("Context detail.");
   });

   describe("issue #45 contextExpanded preference", () => {
      const renderFirstFrame = async (tool: RegisteredTool, params: Record<string, unknown>) => {
         let firstFrame = "";
         await tool.execute(
            "tool-call-id",
            {
               question: "Which option should we use?",
               context: "Context detail. ".repeat(80),
               options: ["Alpha", "Beta"],
               ...params,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (factory: any) => {
                     const component = factory(
                        { requestRender() { }, terminal: { rows: 40 } },
                        createTheme(),
                        createKeybindings(),
                        () => { },
                     );
                     firstFrame = component.render(50).join("\n");
                     return null;
                  },
               },
            },
         );
         return firstFrame;
      };

      test("per-call contextExpanded: true opens oversized context expanded", async () => {
         const tool = await setupTool();
         const frame = await renderFirstFrame(tool, { contextExpanded: true });
         expect(frame).toContain("Context detail.");
         expect(frame).not.toContain("Context (");
         expect(frame).toContain("ctrl+e collapse context");
      });

      test("PI_ASK_USER_CONTEXT_EXPANDED=false forces collapsed context even on tall terminals", async () => {
         stubEnv("PI_ASK_USER_CONTEXT_EXPANDED", "false");
         const tool = await setupTool();
         const forcedCollapsed = await renderFirstFrame(tool, {});
         expect(forcedCollapsed).toContain("Context (");
         expect(forcedCollapsed).not.toContain("Context detail.");
      });

      test("PI_ASK_USER_CONTEXT_EXPANDED=true forces expanded context even on small terminals", async () => {
         stubEnv("PI_ASK_USER_CONTEXT_EXPANDED", "true");
         const tool = await setupTool();
         let smallExpanded = "";
         await tool.execute(
            "tool-call-id",
            {
               question: "Which option should we use?",
               context: "Context detail. ".repeat(80),
               options: ["Alpha", "Beta"],
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (factory: any) => {
                     const component = factory(
                        { requestRender() { }, terminal: { rows: 12 } },
                        createTheme(),
                        createKeybindings(),
                        () => { },
                     );
                     smallExpanded = component.render(50).join("\n");
                     return null;
                  },
               },
            },
         );
         expect(smallExpanded).not.toContain("Context (");
         expect(smallExpanded).toContain("ctrl+e collapse context");
      });

      test("per-call contextExpanded: false overrides PI_ASK_USER_CONTEXT_EXPANDED", async () => {
         stubEnv("PI_ASK_USER_CONTEXT_EXPANDED", "true");
         const tool = await setupTool();
         const frame = await renderFirstFrame(tool, { contextExpanded: false });
         expect(frame).toContain("Context (");
         expect(frame).not.toContain("Context detail.");
      });

      test("automatic context expansion adapts to resize until manually toggled with ctrl+e", async () => {
         const tool = await setupTool();
         const terminal = { rows: 24 };
         let tallInitial = "";
         let shrunkAuto = "";
         let grownAuto = "";
         let manualCollapsed = "";
         let afterResizeManual = "";

         await tool.execute(
            "tool-call-id",
            {
               question: "Which option should we use?",
               context: "Context detail. ".repeat(80),
               options: ["Alpha", "Beta"],
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (factory: any) => {
                     const component = factory(
                        { requestRender() { }, terminal },
                        createTheme(),
                        createKeybindings(),
                        () => { },
                     );
                     tallInitial = component.render(60).join("\n");
                     terminal.rows = 12;
                     shrunkAuto = component.render(60).join("\n");
                     terminal.rows = 24;
                     grownAuto = component.render(60).join("\n");
                     component.handleInput("ctrl+e");
                     manualCollapsed = component.render(60).join("\n");
                     terminal.rows = 30;
                     afterResizeManual = component.render(60).join("\n");
                     return null;
                  },
               },
            },
         );

         expect(tallInitial).toContain("Context detail.");
         expect(shrunkAuto).toContain("Context (");
         expect(grownAuto).toContain("Context detail.");
         expect(manualCollapsed).toContain("Context (");
         expect(afterResizeManual).toContain("Context (");
      });
   });

   test("scrolls constrained multi-select overlays to the comment and freeform rows", async () => {
      const tool = await setupTool();
      let initialRendered: string[] = [];
      let commentRendered: string[] = [];
      let freeformRendered: string[] = [];

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Option 1", "Option 2", "Option 3", "Option 4"],
            allowMultiple: true,
            allowFreeform: true,
            allowComment: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 12 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );

                  initialRendered = component.render(50);
                  for (let index = 0; index < 4; index += 1) component.handleInput("down");
                  commentRendered = component.render(50);
                  component.handleInput("down");
                  freeformRendered = component.render(50);
                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(initialRendered.join("\n")).toContain("(1/6)");
      expect(commentRendered.join("\n")).toContain("Add extra context after selection");
      expect(commentRendered.join("\n")).toContain("(5/6)");
      expect(commentRendered.join("\n")).not.toContain("…");
      expect(freeformRendered.join("\n")).toContain("Type something.");
      expect(freeformRendered.join("\n")).toContain("(6/6)");
      expect(freeformRendered.join("\n")).not.toContain("…");
   });

   test("scrolls the prompt pane without hiding answers or help", async () => {
      const tool = await setupTool();
      let initialRendered: string[] = [];
      let scrolledRendered: string[] = [];
      let restoredRendered: string[] = [];

      const question = Array.from({ length: 18 }, (_, index) => `Question line ${index}`).join("\n");
      const context = Array.from({ length: 8 }, (_, index) => `Context line ${index}`).join("\n");

      const result = await tool.execute(
         "tool-call-id",
         {
            question,
            context,
            options: ["Alpha", "Beta"],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 12 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  initialRendered = component.render(50);
                  component.handleInput("ctrl+e");
                  component.render(50);
                  component.handleInput("end");
                  scrolledRendered = component.render(50);
                  component.handleInput("home");
                  restoredRendered = component.render(50);
                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(initialRendered.join("\n")).toContain("Question line 0");
      expect(scrolledRendered.join("\n")).toContain("Context line 7");
      expect(scrolledRendered.join("\n")).toContain("Alpha");
      expect(scrolledRendered.join("\n")).toContain("ctrl+e collapse context");
      expect(scrolledRendered.join("\n")).toContain("PgUp/P");
      expect(restoredRendered.join("\n")).toContain("Question line 0");
   });

   test("keeps multiple freeform editor rows visible in a constrained overlay", async () => {
      const tool = await setupTool();
      let rendered: string[] = [];

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            context: "Short context that should give way to the editor once freeform mode is active.",
            options: ["Alpha", "Beta"],
            allowFreeform: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 12 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  component.handleInput("down");
                  component.handleInput("down");
                  component.handleInput("enter");
                  (component as any).editor.setText(
                     Array.from({ length: 6 }, (_, index) => `editor line ${index}`).join("\n"),
                  );
                  rendered = component.render(50);
                  return null;
               },
            },
         },
      );

      const joined = rendered.join("\n");
      expect(result.isError).not.toBe(true);
      expect(rendered.length).toBeLessThanOrEqual(10);
      expect(joined).toContain("Custom response");
      expect(joined).toContain("editor line 4");
      expect(joined).toContain("editor line 5");
      expect(joined).toContain("enter submit");
   });

   test("routes PageUp/PageDown to the editor in freeform mode instead of prompt scrolling", async () => {
      const tool = await setupTool();
      editorInputs = [];

      const question = Array.from({ length: 18 }, (_, index) => `Question line ${index}`).join("\n");

      const result = await tool.execute(
         "tool-call-id",
         {
            question,
            context: "Long overlay context so the prompt pane has scrollable overflow.",
            options: ["Alpha", "Beta"],
            allowFreeform: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 12 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  // Render once so the prompt pane computes a scrollable overflow.
                  component.render(50);
                  // Enter freeform mode (last option is the freeform sentinel).
                  component.handleInput("down");
                  component.handleInput("down");
                  component.handleInput("enter");
                  component.render(50);
                  // These must reach the editor, not the prompt-scroll intercept.
                  component.handleInput("pageUp");
                  component.handleInput("pageDown");
                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(editorInputs).toContain("pageUp");
      expect(editorInputs).toContain("pageDown");
   });

   test("does not apply overlay viewport clipping in inline mode", async () => {
      const tool = await setupTool();
      let rendered: string[] = [];

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "This is a very long question. ".repeat(80),
            context: "Context detail. ".repeat(80),
            options: ["Alpha", "Beta"],
            displayMode: "inline",
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 12 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  rendered = component.render(50);
                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(rendered.length).toBeGreaterThan(10);
   });

   test("collapses oversized context in inline mode but leaves short context expanded", async () => {
      const tool = await setupTool();
      const render = async (context: string) => {
         let output = "";
         await tool.execute(
            "tool-call-id",
            { question: "Pick one", context, options: ["Alpha", "Beta"], displayMode: "inline" },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (factory: any) => {
                     const component = factory(
                        { requestRender() { }, terminal: { rows: 12 } },
                        createTheme(),
                        createKeybindings(),
                        () => { },
                     );
                     output = component.render(40).join("\n");
                     return null;
                  },
               },
            },
         );
         return output;
      };

      const shortOutput = await render("Short context.");
      const longOutput = await render("Long context detail. ".repeat(80));
      expect(shortOutput).toContain("Short context.");
      expect(shortOutput).not.toContain("Context (");
      expect(longOutput).toContain("Context (");
      expect(longOutput).not.toContain("Long context detail.");
   });

   test("opens medium inline context expanded by default when space allows and keeps manual toggle state", async () => {
      const tool = await setupTool();
      let initialExpanded = "";
      let collapsedOnce = "";
      let collapsedStill = "";
      let reexpanded = "";

      await tool.execute(
         "tool-call-id",
         {
            question: "Pick one",
            context: Array.from({ length: 6 }, (_, index) => `Medium context line ${index}`).join("\n"),
            options: ["Alpha", "Beta"],
            displayMode: "inline",
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  initialExpanded = component.render(60).join("\n");
                  component.handleInput("ctrl+e");
                  collapsedOnce = component.render(60).join("\n");
                  collapsedStill = component.render(60).join("\n");
                  component.handleInput("ctrl+e");
                  reexpanded = component.render(60).join("\n");
                  return null;
               },
            },
         },
      );

      expect(initialExpanded).toContain("Medium context line 5");
      expect(collapsedOnce).toContain("Context (");
      expect(collapsedOnce).not.toContain("Medium context line 5");
      expect(collapsedStill).toContain("Context (");
      expect(reexpanded).toContain("Medium context line 5");
   });

   test("bounds and scrolls expanded context in inline mode", async () => {
      const tool = await setupTool();
      let expanded: string[] = [];
      let scrolled: string[] = [];

      await tool.execute(
         "tool-call-id",
         {
            question: "Pick one",
            context: Array.from({ length: 20 }, (_, index) => `Inline context line ${index}`).join("\n"),
            options: ["Alpha", "Beta"],
            displayMode: "inline",
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 12 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  component.render(50);
                  component.handleInput("ctrl+e");
                  expanded = component.render(50);
                  component.handleInput("end");
                  scrolled = component.render(50);
                  return null;
               },
            },
         },
      );

      expect(expanded.length).toBeLessThanOrEqual(10);
      expect(expanded.join("\n")).toContain("Alpha");
      expect(scrolled.join("\n")).toContain("Inline context line 19");
      expect(scrolled.join("\n")).toContain("Alpha");
      expect(scrolled.join("\n")).toContain("PgUp/P");
   });

   test("moves the context toggle when a configured shortcut owns ctrl+e", async () => {
      const tool = await setupTool();
      let help = "";
      let commentEnabled = false;
      let expanded = "";

      await tool.execute(
         "tool-call-id",
         {
            question: "Pick one",
            context: "Long context detail. ".repeat(80),
            options: ["Alpha", "Beta"],
            allowComment: true,
            commentToggleKey: "ctrl+e",
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 12 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  component.render(50);
                  help = (component as any).helpText.render(120).join("\n");
                  component.handleInput("ctrl+e");
                  commentEnabled = (component as any).singleSelectList.isCommentEnabled();
                  component.handleInput("ctrl+x");
                  component.render(50);
                  component.handleInput("end");
                  expanded = component.render(50).join("\n");
                  return null;
               },
            },
         },
      );

      expect(help).toContain("ctrl+e toggle context");
      expect(help).toContain("ctrl+x expand context");
      expect(commentEnabled).toBe(true);
      expect(expanded).toContain("Long context detail.");
   });

   test("moves the context toggle when the overlay shortcut owns ctrl+e", async () => {
      const tool = await setupTool();
      let help = "";
      let expanded = "";

      await tool.execute(
         "tool-call-id",
         {
            question: "Pick one",
            context: "Long context detail. ".repeat(80),
            options: ["Alpha", "Beta"],
            overlayToggleKey: "ctrl+e",
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 12 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  component.render(50);
                  help = (component as any).helpText.render(120).join("\n");
                  component.handleInput("ctrl+x");
                  component.render(50);
                  component.handleInput("end");
                  expanded = component.render(50).join("\n");
                  return null;
               },
            },
         },
      );

      expect(help).toContain("ctrl+x expand context");
      expect(expanded).toContain("Long context detail.");
   });

   test("submits immediately when the comment toggle is off", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "Beta"],
            allowComment: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: any;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: any) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({ kind: "selection", selections: ["Alpha"] });
      expect(result.details.cancelled).toBe(false);
   });

   test("toggles extra context with the ctrl+g key and shows it in help text", async () => {
      const tool = await setupTool();
      let renderedBefore = "";
      let renderedAfter = "";
      let helpText = "";

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "Beta"],
            allowComment: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );

                  renderedBefore = ((component as any).singleSelectList as any).render(80).join("\n");
                  helpText = (component as any).helpText.render().join("\n");
                  component.handleInput("ctrl+g");
                  renderedAfter = ((component as any).singleSelectList as any).render(80).join("\n");
                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(renderedBefore).toContain("[ ] Add extra context after selection");
      expect(renderedAfter).toContain("[✓] Add extra context after selection");
      expect(helpText).toContain("ctrl+g toggle context");
   });

   test("uses custom commentToggleKey for comment toggling and help text", async () => {
      const tool = await setupTool();
      let renderedBefore = "";
      let renderedAfterIgnored = "";
      let renderedAfterCustom = "";
      let helpText = "";

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "Beta"],
            allowComment: true,
            commentToggleKey: "alt+c",
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );

                  renderedBefore = ((component as any).singleSelectList as any).render(80).join("\n");
                  helpText = (component as any).helpText.render().join("\n");
                  // Default ctrl+g should no longer toggle.
                  component.handleInput("ctrl+g");
                  renderedAfterIgnored = ((component as any).singleSelectList as any).render(80).join("\n");
                  // Configured alt+c should toggle.
                  component.handleInput("alt+c");
                  renderedAfterCustom = ((component as any).singleSelectList as any).render(80).join("\n");
                  return null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(renderedBefore).toContain("[ ] Add extra context after selection");
      expect(renderedAfterIgnored).toContain("[ ] Add extra context after selection");
      expect(renderedAfterCustom).toContain("[✓] Add extra context after selection");
      expect(helpText).toContain("alt+c toggle context");
      expect(helpText).not.toContain("ctrl+g toggle context");
   });

   test("commentToggleKey 'off' hides the toggle hint and ignores ctrl+g", async () => {
      const tool = await setupTool();
      let renderedBefore = "";
      let renderedAfter = "";
      let helpText = "";

      await tool.execute(
         "tool-call-id",
         {
            question: "Q",
            options: ["Alpha", "Beta"],
            allowComment: true,
            commentToggleKey: "off",
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     () => { },
                  );
                  renderedBefore = ((component as any).singleSelectList as any).render(80).join("\n");
                  helpText = (component as any).helpText.render().join("\n");
                  component.handleInput("ctrl+g");
                  renderedAfter = ((component as any).singleSelectList as any).render(80).join("\n");
                  return null;
               },
            },
         },
      );

      expect(renderedBefore).toContain("[ ] Add extra context after selection");
      expect(renderedAfter).toContain("[ ] Add extra context after selection");
      expect(helpText).not.toContain("toggle context");
   });


   test("collects an optional comment after a single selection before resolving", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which option should we use?",
            options: ["Alpha", "Beta"],
            allowComment: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: any;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: any) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("ctrl+g");
                  component.handleInput("enter");
                  expect(resolved).toBeUndefined();
                  editorText = "Needs audit logging before rollout.";
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({
         kind: "selection",
         selections: ["Alpha"],
         comment: "Needs audit logging before rollout.",
      });
      expect(result.details.cancelled).toBe(false);
   });

   test("collects an optional comment for multi-select answers", async () => {
      const tool = await setupTool();

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Which options should we use?",
            options: ["Alpha", "Beta", "Gamma"],
            allowMultiple: true,
            allowComment: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: any;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: any) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("space");
                  component.handleInput("down");
                  component.handleInput("down");
                  component.handleInput("space");
                  component.handleInput("ctrl+g");
                  component.handleInput("enter");
                  expect(resolved).toBeUndefined();
                  editorText = "Roll out both behind the same flag.";
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(result.isError).not.toBe(true);
      expect(result.details.response).toEqual({
         kind: "selection",
         selections: ["Alpha", "Gamma"],
         comment: "Roll out both behind the same flag.",
      });
      expect(result.details.cancelled).toBe(false);
   });

   test("multi-select custom text preserves ticked options as a combined response", async () => {
      stubEnv("PI_ASK_USER_EMIT_FULL_EVENTS", "false");
      const tool = await setupTool();
      let freeformRendered = "";
      let ternFreeformLead: unknown;
      const nativeSymbol = Symbol.for("pi-tern.component.v1");

      const result = await tool.execute(
         "tool-call-id",
         {
            question: "Toppings?",
            options: ["Cheese", "Olives"],
            allowMultiple: true,
            allowFreeform: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: any;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: any) => {
                        resolved = value;
                     },
                  );

                  // Tick Cheese and Olives, then open "Type something."
                  component.handleInput("1");
                  component.handleInput("2");
                  component.handleInput("down");
                  component.handleInput("enter");

                  freeformRendered = component.render(80).join("\n");
                  const ternSheet = component[nativeSymbol]({
                     requestRender() { },
                     field() { },
                     onEvent() { },
                  });
                  ternFreeformLead = ternSheet.c.find((child: any) => child.key === "lead")?.p?.spans;

                  editorText = "extra basil";
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(freeformRendered).toContain("With selected:");
      expect(freeformRendered).toContain("Cheese, Olives");
      expect(ternFreeformLead).toEqual([{ t: "With selected: Cheese, Olives" }]);
      expect(result.details.cancelled).toBe(false);
      expect(result.details.response).toEqual({
         kind: "combined",
         selections: ["Cheese", "Olives"],
         text: "extra basil",
      });
      expect(result.content[0]?.text).toBe('User answered: Cheese, Olives + "extra basil"');
      expect(emittedEvents.find((entry) => entry.name === "ask:answered")?.payload).toEqual({
         question: "Toppings?",
         response: { kind: "combined" },
      });

      const expanded = tool.renderResult(result, { expanded: true, isPartial: false }, createTheme()).render(80).join("\n");
      expect(expanded).toContain("● Cheese");
      expect(expanded).toContain("● Olives");
      expect(expanded).toContain("Custom: extra basil");

      const ternTools = (globalThis as any)[Symbol.for("pi-tern.tools.v1")] as Map<string, (call: any) => any>;
      const card = ternTools.get("ask_user")?.({
         name: "ask_user",
         args: { question: "Toppings?", options: ["Cheese", "Olives"], allowMultiple: true },
         result,
         status: "done",
      });
      const cardJson = JSON.stringify(card);
      expect(cardJson).toContain("Cheese");
      expect(cardJson).toContain("Olives");
      expect(cardJson).toContain("“extra basil”");
   });

   test("multi-select custom text supports comment follow-up, Esc back, and blank text fallback", async () => {
      const tool = await setupTool();

      const combinedWithComment = await tool.execute(
         "tool-call-id",
         {
            question: "Toppings?",
            options: ["Cheese", "Olives"],
            allowMultiple: true,
            allowFreeform: true,
            allowComment: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: any;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: any) => {
                        resolved = value;
                     },
                  );

                  // Tick Cheese, enter freeform, Esc back (ticks survive), enable comment, re-enter freeform.
                  component.handleInput("1");
                  component.handleInput("down");
                  component.handleInput("down");
                  component.handleInput("down");
                  component.handleInput("enter");
                  component.handleInput("escape");
                  component.handleInput("ctrl+g");
                  component.handleInput("enter");
                  editorText = "extra basil";
                  component.handleInput("enter");
                  expect(resolved).toBeUndefined();
                  editorText = "light sauce";
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(combinedWithComment.details.response).toEqual({
         kind: "combined",
         selections: ["Cheese"],
         text: "extra basil",
         comment: "light sauce",
      });

      const blankCustomText = await tool.execute(
         "tool-call-id",
         {
            question: "Toppings?",
            options: ["Cheese", "Olives"],
            allowMultiple: true,
            allowFreeform: true,
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let resolved: any;
                  const component = factory(
                     { requestRender() { }, terminal: { rows: 24 } },
                     createTheme(),
                     createKeybindings(),
                     (value: any) => {
                        resolved = value;
                     },
                  );

                  component.handleInput("1");
                  component.handleInput("down");
                  component.handleInput("down");
                  component.handleInput("enter");
                  editorText = "   ";
                  component.handleInput("enter");
                  return resolved ?? null;
               },
            },
         },
      );

      expect(blankCustomText.details.cancelled).toBe(false);
      expect(blankCustomText.details.response).toEqual({
         kind: "selection",
         selections: ["Cheese"],
      });
   });


   test("does not crash when host theme singleton is uninitialised (regression for #17)", async () => {
      // The shared `getMarkdownTheme` mock above returns a bag of closures
      // that throw on every property read of the underlying theme proxy,
      // mirroring what happens on pre-rename hosts where our bundled copy of
      // pi-coding-agent has its own (uninitialised) `globalThis` slot. The
      // `Markdown` mock above also calls `theme.bold` during render. So if
      // the extension ever stops gating through `safeMarkdownTheme()`, the
      // throw surfaces at one of the two callsites: the constructor's
      // context branch, or the split-pane preview built by
      // `buildPreviewLines` — both must remain quiet.
      const tool = await setupTool();
      let constructionError: unknown;
      let previewError: unknown;
      let preview = "";

      await tool.execute(
         "tool-call-id",
         {
            question: "Pick one",
            context: "Some **markdown** context",
            options: [
               { title: "Alpha", description: "First **emphasised** option" },
               { title: "Beta", description: "Second option" },
            ],
         },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async (factory: any) => {
                  let component: any;
                  try {
                     component = factory(
                        { requestRender() { }, terminal: { rows: 24 } },
                        createTheme(),
                        createKeybindings(),
                        () => { },
                     );
                  } catch (err) {
                     constructionError = err;
                     return null;
                  }
                  try {
                     // Width 120 forces the split-pane preview, which is the
                     // path that constructs and renders the Markdown
                     // component over the option description.
                     preview = (component.singleSelectList as any).render(120).join("\n");
                  } catch (err) {
                     previewError = err;
                  }
                  return null;
               },
            },
         },
      );

      expect(constructionError).toBeUndefined();
      expect(previewError).toBeUndefined();
      // Confirm the raw markdown fell through to plain Text rendering rather
      // than getting silently dropped when the theme proxy was unavailable.
      expect(preview).toContain("## Alpha");
      expect(preview).toContain("First **emphasised** option");
   });



   describe("issue #22 option normalization", () => {
      test("salvages common option title aliases when schema proxies mangle the shape", async () => {
         const tool = await setupTool();
         let selectOptions: string[] = [];

         const result = await tool.execute(
            "tool-call-id",
            {
               question: "Pick one",
               options: [
                  { label: "A" },
                  { text: "B" },
                  { value: "C" },
                  { name: "D" },
                  { option: "E" },
               ],
               allowFreeform: false,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => undefined,
                  select: async (_title: string, opts: string[]) => {
                     selectOptions = opts;
                     return "C";
                  },
                  input: async () => undefined,
               },
            },
         );

         expect(selectOptions).toEqual(["A", "B", "C", "D", "E"]);
         expect(result.details.response).toEqual({ kind: "selection", selections: ["C"] });
         expect(result.details.options.map((option: { title: string }) => option.title)).toEqual(["A", "B", "C", "D", "E"]);
      });

      test("filters blank labels, coerces primitive options, and keeps only non-blank descriptions", async () => {
         const tool = await setupTool();
         let selectOptions: string[] = [];

         const result = await tool.execute(
            "tool-call-id",
            {
               question: "Pick one",
               options: [
                  "  ",
                  "",
                  42,
                  true,
                  "Real",
                  { title: "A", description: "  " },
                  { label: "B", description: "why" },
               ],
               allowFreeform: false,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => undefined,
                  select: async (_title: string, opts: string[]) => {
                     selectOptions = opts;
                     return "B";
                  },
                  input: async () => undefined,
               },
            },
         );

         expect(selectOptions).toEqual(["42", "true", "Real", "A", "B — why"]);
         expect(result.details.options).toEqual([
            { title: "42" },
            { title: "true" },
            { title: "Real" },
            { title: "A" },
            { title: "B", description: "why" },
         ]);
      });

      test("throws instead of opening UI when every supplied option is malformed", async () => {
         const tool = await setupTool();
         let calls = 0;

         const error = await rejectedError(tool.execute(
            "tool-call-id",
            {
               question: "Pick one",
               options: [{}, { foo: "x" }, "   "],
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => {
                     calls += 1;
                     return undefined;
                  },
                  select: async () => {
                     calls += 1;
                     return undefined;
                  },
                  input: async () => {
                     calls += 1;
                     return undefined;
                  },
               },
            },
         ));

         expect(error.message).toContain("option(s) were malformed");
         expect(error.message).toContain("{ \"title\": \"Short label\", \"description\": \"Optional detail\" }");
         expect(calls).toBe(0);
      });
   });

   describe("issue #38 typebox shim compatibility", () => {
      // Fakes stand in for the real builders; their signatures are narrower than
      // TypeBox's generics, so the cast is the only way to hand them to StringEnum.
      const realTypeBoxLike = {
         Unsafe: (schema: Record<string, unknown>) => ({ ...schema }),
         Optional: (schema: unknown) => schema,
         Union: () => {
            throw new Error("union path must not run on real TypeBox");
         },
         Literal: (value: unknown) => value,
      } as unknown as StringEnumBuilder;

      type RuntimeSchema = {
         runtime: true;
         members: unknown[];
         meta: Record<string, unknown>;
         or: () => RuntimeSchema;
         describe: (text: string) => RuntimeSchema;
         default: (value: unknown) => RuntimeSchema;
      };
      const runtimeSchema = (members: unknown[], meta: Record<string, unknown> = {}): RuntimeSchema => ({
         runtime: true,
         members,
         meta,
         or: () => runtimeSchema(members, meta),
         describe: (text) => runtimeSchema(members, { ...meta, description: text }),
         default: (value) => runtimeSchema(members, { ...meta, default: value }),
      });
      const isRuntimeSchema = (value: unknown): value is RuntimeSchema =>
         typeof value === "object" && value !== null && "or" in value && typeof value.or === "function";
      // Mirrors oh-my-pi's legacy-typebox shim: Unsafe yields a plain object,
      // Optional evaluates `asRuntime(schema).or(...)`, Union ignores options.
      const ompOptional = (schema: unknown) => {
         if (!isRuntimeSchema(schema)) throw new TypeError("asRuntime(schema).or is not a function");
         return schema.or();
      };
      const ompLike = {
         Unsafe: (schema: Record<string, unknown>) => ({ ...schema }),
         Optional: ompOptional,
         Union: (members: unknown[]) => runtimeSchema(members),
         Literal: (value: unknown) => ({ literal: value }),
      } as unknown as StringEnumBuilder;

      test("emits the flat enum on hosts whose Type.Optional accepts Type.Unsafe", async () => {
         const { StringEnum } = await import("./index");
         const schema: unknown = StringEnum(["overlay", "inline"] as const, { description: "mode", default: "overlay" }, realTypeBoxLike);
         expect(schema).toEqual({ type: "string", enum: ["overlay", "inline"], description: "mode", default: "overlay" });
      });

      test("falls back to a literal union that Type.Optional can wrap on omp-style shims", async () => {
         const { StringEnum } = await import("./index");
         const schema: unknown = StringEnum(["overlay", "inline"] as const, { description: "mode" }, ompLike);
         if (!isRuntimeSchema(schema)) throw new Error("expected a runtime union schema");
         expect(schema.members).toEqual([{ literal: "overlay" }, { literal: "inline" }]);
         expect(schema.meta).toEqual({ description: "mode" });
         expect(() => ompOptional(schema)).not.toThrow();
      });
   });

   describe("RPC fallback (custom() returns undefined)", () => {
      // Picks the first choice containing each fragment, one per select() call.
      function scriptedSelect(...fragments: string[]) {
         const shown: string[][] = [];
         const select = async (_title: string, choices: string[]) => {
            shown.push(choices);
            const fragment = fragments[shown.length - 1];
            if (fragment === undefined) throw new Error("unexpected extra select()");
            return choices.find((choice) => choice.includes(fragment)) ?? fragment;
         };
         return { shown, select };
      }

      async function askMultiple(params: Record<string, unknown>, ui: Record<string, unknown>) {
         const tool = await setupTool();
         return await tool.execute(
            "id", { question: "Pick colors", options: ["Red", "Blue", "Green"], allowMultiple: true, ...params },
            undefined, undefined, { hasUI: true, ui: { custom: async () => undefined, ...ui } },
         );
      }

      test("single-select falls back to ctx.ui.select()", async () => {
         const tool = await setupTool();
         let selectTitle = "";
         let selectOptions: string[] = [];

         const result = await tool.execute(
            "tool-call-id",
            {
               question: "Pick a color",
               options: ["Red", "Blue"],
               allowFreeform: false,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => undefined,
                  select: async (title: string, opts: string[]) => {
                     selectTitle = title;
                     selectOptions = opts;
                     return "Blue";
                  },
                  input: async () => undefined,
               },
            },
         );

         expect(result.isError).not.toBe(true);
         expect(result.details.response).toEqual({ kind: "selection", selections: ["Blue"] });
         expect(result.details.cancelled).toBe(false);
         expect(selectTitle).toContain("Pick a color");
         expect(selectOptions).toEqual(["Red", "Blue"]);
      });

      test("single-select with freeform appends sentinel option", async () => {
         const tool = await setupTool();
         let selectOptions: string[] = [];

         const result = await tool.execute(
            "tool-call-id",
            {
               question: "Pick a color",
               options: ["Red", "Blue"],
               allowFreeform: true,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => undefined,
                  select: async (_title: string, opts: string[]) => {
                     selectOptions = opts;
                     return "Red";
                  },
                  input: async () => undefined,
               },
            },
         );

         expect(result.isError).not.toBe(true);
         expect(result.details.response).toEqual({ kind: "selection", selections: ["Red"] });
         // Last option should be the freeform sentinel
         expect(selectOptions).toHaveLength(3);
         expect(selectOptions[2]).toContain("Type custom response");
      });

      test("selecting freeform sentinel follows up with input()", async () => {
         const tool = await setupTool();
         let inputCalled = false;
         const sentinel = "\u270f\ufe0f Type custom response...";

         const result = await tool.execute(
            "tool-call-id",
            {
               question: "Pick a color",
               options: ["Red", "Blue"],
               allowFreeform: true,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => undefined,
                  select: async () => sentinel,
                  input: async () => {
                     inputCalled = true;
                     return "Purple";
                  },
               },
            },
         );

         expect(result.isError).not.toBe(true);
         expect(inputCalled).toBe(true);
         expect(result.details.response).toEqual({ kind: "freeform", text: "Purple" });
      });

      test("T3 submits one choice or several numbers without reopening the question", async () => {
         stubEnv("T3_PI_MCP_EXTENSION_PATH", process.argv[1]!);
         const shown: string[][] = [];
         for (const [answer, expected] of [
            [undefined, { kind: "selection", selections: ["Blue"] }],
            ["3, 1, 3", { kind: "selection", selections: ["Red", "Green"] }],
            ["1, 2 + Purple", { kind: "combined", selections: ["Red", "Blue"], text: "Purple" }],
            ["Other", { kind: "freeform", text: "Other" }],
         ] as const) {
            const before = shown.length;
            const result = await askMultiple({}, {
               select: async (_title: string, choices: string[]) => {
                  if (shown.length !== before) throw new Error("Question reopened");
                  shown.push(choices);
                  return answer ?? choices[1];
               },
            });
            expect(result.details.response).toEqual(expected);
         }
         expect(shown).toEqual(Array(4).fill(["1. Red", "2. Blue", "3. Green"]));
      });

      test("multi-select toggles options in a repeated select() until Done", async () => {
         const { shown, select } = scriptedSelect("Green", "Blue", "Red", "Blue", "Done");
         const result = await askMultiple({ allowFreeform: false }, { select });

         expect(shown).toEqual([
            ["☐ Red", "☐ Blue", "☐ Green"],
            ["☐ Red", "☐ Blue", "☑ Green", "✔ Done (1 selected)"],
            ["☐ Red", "☑ Blue", "☑ Green", "✔ Done (2 selected)"],
            ["☑ Red", "☑ Blue", "☑ Green", "✔ Done (3 selected)"],
            ["☑ Red", "☐ Blue", "☑ Green", "✔ Done (2 selected)"],
         ]);
         expect(result.details.response).toEqual({ kind: "selection", selections: ["Red", "Green"] });
      });

      test("multi-select returns custom text together with the checked options", async () => {
         const { select } = scriptedSelect("Red", "Type custom response");
         const result = await askMultiple({}, { select, input: async () => "Purple" });
         expect(result.details.response).toEqual({ kind: "combined", selections: ["Red"], text: "Purple" });
      });

      test("multi-select accepts an answer typed into the select() dialog", async () => {
         const { select } = scriptedSelect("Red", "whatever is cheapest");
         const result = await askMultiple({}, { select });
         expect(result.details.response).toEqual({ kind: "combined", selections: ["Red"], text: "whatever is cheapest" });
      });

      test("dismissing multi-select after checking an option cancels", async () => {
         let calls = 0;
         const result = await askMultiple({}, { select: async (_title: string, choices: string[]) => calls++ === 0 ? choices[0] : undefined });
         expect(calls).toBe(2);
         expect(result.details.cancelled).toBe(true);
         expect(result.details.response).toBeNull();
      });

      for (const allowMultiple of [false, true]) {
         test(`${allowMultiple ? "multi" : "single"}-select shows descriptions and answers with the title`, async () => {
            const { shown, select } = scriptedSelect("Blue", "Done");
            const result = await askMultiple(
               { allowMultiple, allowFreeform: false, options: [{ title: "Red" }, { title: "Blue", description: "Cool,\n  calm" }] },
               { select },
            );
            expect(shown[0]).toEqual(allowMultiple ? ["☐ Red", "☐ Blue — Cool, calm"] : ["Red", "Blue — Cool, calm"]);
            expect(result.details.response).toEqual({ kind: "selection", selections: ["Blue"] });
         });
      }

      test("single-select can collect an optional comment after choosing an option", async () => {
         const tool = await setupTool();
         let inputCalls = 0;

         const result = await tool.execute(
            "tool-call-id",
            {
               question: "Pick a color",
               options: ["Red", "Blue"],
               allowComment: true,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => undefined,
                  select: async () => "Blue",
                  input: async () => {
                     inputCalls += 1;
                     return "Keep it aligned with the settings screen.";
                  },
               },
            },
         );

         expect(inputCalls).toBe(1);
         expect(result.isError).not.toBe(true);
         expect(result.details.response).toEqual({
            kind: "selection",
            selections: ["Blue"],
            comment: "Keep it aligned with the settings screen.",
         });
         expect(result.details.cancelled).toBe(false);
      });


      test("returns cancelled when select() returns undefined", async () => {
         const tool = await setupTool();

         const result = await tool.execute(
            "tool-call-id",
            {
               question: "Pick a color",
               options: ["Red", "Blue"],
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => undefined,
                  select: async () => undefined,
                  input: async () => undefined,
               },
            },
         );

         expect(result.details.cancelled).toBe(true);
         expect(result.details.response).toBeNull();
      });

      test("passes context into the dialog prompt", async () => {
         const tool = await setupTool();
         let selectTitle = "";

         await tool.execute(
            "tool-call-id",
            {
               question: "Pick a color",
               context: "The sky is blue today.",
               options: ["Red", "Blue"],
               allowFreeform: false,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => undefined,
                  select: async (title: string) => {
                     selectTitle = title;
                     return "Blue";
                  },
                  input: async () => undefined,
               },
            },
         );

         expect(selectTitle).toContain("Pick a color");
         expect(selectTitle).toContain("The sky is blue today.");
      });

      test("passes timeout to dialog methods", async () => {
         const tool = await setupTool();
         let capturedOpts: any;

         await tool.execute(
            "tool-call-id",
            {
               question: "Pick a color",
               options: ["Red", "Blue"],
               allowFreeform: false,
               timeout: 5000,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async () => undefined,
                  select: async (_title: string, _opts: string[], opts: any) => {
                     capturedOpts = opts;
                     return "Red";
                  },
                  input: async () => undefined,
               },
            },
         );

         expect(capturedOpts).toEqual({ timeout: 5000 });
      });
   });
});

describe("cancellation correctness", () => {
   const stages = [
      { name: "no-options input", params: { options: [] }, stage: "input", value: "late answer" },
      { name: "RPC select", params: {}, stage: "select", value: "A" },
      { name: "RPC multi select", params: { allowMultiple: true }, stage: "select", value: "☐ A" },
      { name: "RPC multi freeform input", params: { allowMultiple: true }, stage: "input", value: "late answer", freeform: true },
      { name: "RPC freeform input", params: {}, stage: "input", value: "late answer", freeform: true },
      { name: "RPC single comment", params: { allowComment: true }, stage: "input", value: "late comment" },
      { name: "RPC multi comment", params: { allowMultiple: true, allowComment: true }, stage: "input", value: "late comment" },
   ];

   for (const stage of stages) {
      for (const honorsSignal of [true, false]) {
         test(`${stage.name}: abort cancels ${honorsSignal ? "pending" : "late"} response without another dialog`, async () => {
            const tool = await setupTool();
            const controller = new AbortController();
            let opened!: () => void;
            const pending = new Promise<void>((resolve) => { opened = resolve; });
            let finish!: (value: string | undefined) => void;
            let dialogOpts: any;
            let dismissed = false;
            let calls = 0;
            const waitForAnswer = (opts: any) => {
               dialogOpts = opts;
               opened();
               return new Promise<string | undefined>((resolve) => {
                  finish = resolve;
                  if (honorsSignal) opts?.signal?.addEventListener("abort", () => {
                     dismissed = true;
                     resolve(undefined);
                  }, { once: true });
               });
            };
            const execution = tool.execute(
               "id",
               { question: "Pick", context: "private context", options: ["A"], timeout: 5000, ...stage.params },
               controller.signal,
               undefined,
               { hasUI: true, ui: {
                  custom: async () => undefined,
                  select: async (_title: string, options: string[], opts: any) => {
                     calls++;
                     if (stage.stage === "select") return waitForAnswer(opts);
                     if (stage.freeform) return options[options.length - 1];
                     return options.find((option) => option.includes("Done")) ?? options[0];
                  },
                  input: async (_title: string, _placeholder: string, opts: any) => {
                     calls++;
                     return waitForAnswer(opts);
                  },
               } },
            );
            await pending;
            const callsBeforeAbort = calls;
            controller.abort();
            // Release a host which ignores the signal too, so regressions fail without hanging.
            finish(stage.value);
            const result = await execution;
            expect(dialogOpts).toEqual({ signal: controller.signal, timeout: 5000 });
            expect(dismissed).toBe(honorsSignal);
            expect(result.details.cancelled).toBe(true);
            expect(result.details.response).toBeNull();
            expect(calls).toBe(callsBeforeAbort);
            expect(emittedEvents.filter((event) => event.name.startsWith("ask:"))).toEqual([
               { name: "ask:cancelled", payload: { question: "Pick" } },
            ]);
         });
      }
   }

   for (const allowMultiple of [false, true]) {
      for (const comment of [undefined, null, "", "   "]) {
         test(`RPC ${allowMultiple ? "multi" : "single"} comment distinguishes ${JSON.stringify(comment)} from cancellation`, async () => {
            const tool = await setupTool();
            const result = await tool.execute(
               "id", { question: "Pick", options: ["A"], allowMultiple, allowComment: true },
               undefined, undefined,
               { hasUI: true, ui: {
                  custom: async () => undefined,
                  select: async (_title: string, options: string[]) => options.find((option) => option.includes("Done")) ?? options[0],
                  input: async () => comment,
               } },
            );
            const cancelled = comment == null;
            expect(result.details.cancelled).toBe(cancelled);
            expect(result.details.response).toEqual(cancelled ? null : { kind: "selection", selections: ["A"] });
            expect(emittedEvents.filter((event) => event.name.startsWith("ask:")).map((event) => event.name))
               .toEqual([cancelled ? "ask:cancelled" : "ask:answered"]);
         });
      }
   }

   for (const params of [{ allowComment: true }, { allowFreeform: true }, { allowMultiple: true, allowComment: true }]) {
      test(`abort after first RPC answer prevents follow-up ${JSON.stringify(params)}`, async () => {
         const tool = await setupTool();
         const controller = new AbortController();
         let calls = 0;
         const result = await tool.execute(
            "id", { question: "Pick", options: ["A"], ...params }, controller.signal, undefined,
            { hasUI: true, ui: {
               custom: async () => undefined,
               select: async (_title: string, options: string[]) => {
                  calls++;
                  controller.abort();
                  return params.allowFreeform ? options[options.length - 1] : "A";
               },
               input: async () => { calls++; controller.abort(); return "A"; },
            } },
         );
         expect(calls).toBe(1);
         expect(result.details.cancelled).toBe(true);
      });
   }

   test("abort while custom UI is unavailable prevents opening an RPC dialog", async () => {
      const tool = await setupTool();
      const controller = new AbortController();
      let dialogs = 0;
      const result = await tool.execute(
         "id", { question: "Pick", options: ["A"] }, controller.signal, undefined,
         { hasUI: true, ui: {
            custom: async () => { controller.abort(); return undefined; },
            select: async () => { dialogs++; return "A"; },
         } },
      );
      expect(dialogs).toBe(0);
      expect(result.details.cancelled).toBe(true);
   });

   for (const fullEvents of [false, true]) {
      for (const answer of [undefined, null, "", "   "]) {
         test(`displayed freeform cancellation emits one ${fullEvents ? "full" : "redacted"} event: ${JSON.stringify(answer)}`, async () => {
            stubEnv("PI_ASK_USER_EMIT_FULL_EVENTS", String(fullEvents));
            const tool = await setupTool();
            const result = await tool.execute(
               "id", { question: "Why?", context: "private context" }, undefined, undefined,
               { hasUI: true, ui: { input: async () => answer } },
            );
            expect(result.details.cancelled).toBe(true);
            expect(emittedEvents.filter((event) => event.name.startsWith("ask:"))).toEqual([
               { name: "ask:cancelled", payload: fullEvents
                  ? { question: "Why?", context: "private context", options: [] }
                  : { question: "Why?" } },
            ]);
         });
      }
   }

   test("abort between an RPC answer and its caller resuming still cancels", async () => {
      const tool = await setupTool();
      const controller = new AbortController();
      const result = await tool.execute(
         "id", { question: "Pick", options: ["A"] }, controller.signal, undefined,
         { hasUI: true, ui: {
            custom: async () => undefined,
            select: async () => {
               queueMicrotask(() => queueMicrotask(() => controller.abort()));
               return "A";
            },
         } },
      );
      expect(result.details.cancelled).toBe(true);
      expect(result.details.response).toBeNull();
   });

   test("already-aborted calls do not display or emit an outcome", async () => {
      const tool = await setupTool();
      const controller = new AbortController();
      controller.abort();
      const result = await tool.execute("id", { question: "Pick" }, controller.signal, undefined, { hasUI: true, ui: {} });
      expect(result.details.cancelled).toBe(true);
      expect(emittedEvents).toEqual([]);
   });

   for (const outcome of ["answer", "escape", "timeout", "abort", "factory-abort", "construction-error", "host-error"]) {
      test(`custom ${outcome} releases owned resources and completes at most once`, async () => {
         const tool = await setupTool();
         const controller = new AbortController();
         const timers = new Map<number, () => void>();
         const callbacks: Array<() => void> = [];
         const setTimer = spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void) => {
            callbacks.push(callback);
            const id = callbacks.length;
            timers.set(id, callback);
            return id;
         }) as any);
         const clearTimer = spyOn(globalThis, "clearTimeout").mockImplementation(((id: number) => { timers.delete(id); }) as any);
         onTestFinished(() => { setTimer.mockRestore(); clearTimer.mockRestore(); });
         let completions = 0;
         let component: any;
         let completedAtFactoryReturn = false;
         const execution = tool.execute(
            "id", { question: "Pick", options: ["A"], timeout: 3600000 }, controller.signal, undefined,
            { hasUI: true, ui: {
               custom: async (factory: any) => {
                  if (outcome === "factory-abort") controller.abort();
                  let resolve!: (value: any) => void;
                  const completion = new Promise((done) => { resolve = done; });
                  component = factory(
                     { requestRender() {}, terminal: { rows: 24 } },
                     outcome === "construction-error" ? { ...createTheme(), fg() { throw new Error("bad theme"); } } : createTheme(),
                     createKeybindings(),
                     (value: any) => { completions++; resolve(value); },
                  );
                  completedAtFactoryReturn = completions === 1;
                  if (outcome === "host-error") throw new Error("host rejected custom UI");
                  if (outcome === "answer") component.handleInput("enter");
                  if (outcome === "escape") component.handleInput("escape");
                  if (outcome === "timeout") callbacks[0]?.();
                  if (outcome === "abort") controller.abort();
                  // A broken factory-abort path must fail rather than leave the test pending.
                  if (outcome === "factory-abort" && !completedAtFactoryReturn) component.handleInput("enter");
                  return completion;
               },
            } },
         );
         const isError = outcome.endsWith("error");
         if (isError) {
            await expect(execution).rejects.toThrow(outcome === "construction-error" ? "bad theme" : "host rejected custom UI");
         } else {
            const result = await execution;
            expect(result.details.cancelled).toBe(outcome !== "answer");
         }
         if (outcome === "factory-abort") expect(completedAtFactoryReturn).toBe(true);
         expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
         expect(timers.size).toBe(0);
         callbacks.forEach((callback) => callback());
         controller.abort();
         component?.handleInput("enter");
         expect(completions).toBe(isError ? 0 : 1);
         expect(emittedEvents.filter((event) => event.name === "herdr:blocked").at(-1)?.payload).toEqual({ active: false });
      });
   }
});

describe("questions batch", () => {
   type Ui = Record<string, (...args: any[]) => Promise<unknown>>;

   function countingUi(calls: { count: number }): Ui {
      const open = async () => {
         calls.count++;
         return undefined;
      };
      return { custom: open, select: open, input: open };
   }

   // Mounts the batch prompt synchronously; keys go to `state.component`.
   function mountBatchPrompt(rows = 24) {
      const state: { component?: any; settled: boolean } = { settled: false };
      const custom = async (factory: any) => await new Promise((resolve) => {
         state.component = factory(
            { requestRender() { }, terminal: { rows } },
            createTheme(),
            createKeybindings(),
            (value: unknown) => {
               state.settled = true;
               resolve(value);
            },
         );
      });
      return { state, custom };
   }

   const press = (component: any, ...keys: string[]) => keys.forEach((key) => component.handleInput(key));

   const twoQuestions = [{ question: "First?" }, { question: "Second?" }];
   const validationCases: Array<{ name: string; params: Record<string, unknown>; expected: string[]; noUI?: boolean }> = [
      { name: "neither question nor questions", params: {}, expected: ["needs question"] },
      { name: "a single entry", params: { questions: [{ question: "Only?" }] }, expected: ["got 1", "use question instead"] },
      { name: "five entries", params: { questions: ["A?", "B?", "C?", "D?", "E?"].map((question) => ({ question })) }, expected: ["at most 4"] },
      { name: "a non-array questions value", params: { questions: "First?" }, expected: ["must be an array"] },
      { name: "a blank question", params: { questions: [{ question: "  " }, { question: "Second?" }] }, expected: ["questions[0].question must be a non-empty string"] },
      { name: "a duplicate question", params: { questions: [{ question: "Same?" }, { question: "same?" }] }, expected: ["questions[1] repeats the question"] },
      {
         name: "an entry whose options are all malformed",
         params: { questions: [{ question: "First?" }, { question: "Second?", options: [{}, "  "] }] },
         expected: ["in questions[1] were malformed", "{ \"title\": \"Short label\""],
      },
      {
         name: "no interactive UI",
         params: { questions: [{ question: "First?", context: "Why it matters", options: ["Yes", "No"] }, { question: "Second?" }] },
         expected: ["requires interactive mode", "1. First?", "Context: Why it matters", "   1. Yes", "   2. No", "2. Second?"],
         noUI: true,
      },
   ];

   for (const { name, params, expected, noUI } of validationCases) {
      test(`throws before any UI or event for ${name}`, async () => {
         const tool = await setupTool();
         const calls = { count: 0 };
         const error = await rejectedError(tool.execute(
            "id", params, undefined, undefined,
            noUI ? { hasUI: false } : { hasUI: true, ui: countingUi(calls) },
         ));
         for (const fragment of expected) expect(error.message).toContain(fragment);
         expect(calls.count).toBe(0);
         expect(emittedEvents).toEqual([]);
      });
   }

   test("a top-level question sent with questions becomes the batch heading, not a question (#80)", async () => {
      const tool = await setupTool();
      const { state, custom } = mountBatchPrompt();
      const execution = tool.execute(
         "id",
         { question: "Project setup\nChoose defaults", questions: [{ question: "Which database?", options: ["Postgres", "SQLite"] }, { question: "Which ORM?", options: ["Drizzle", "Prisma"] }] },
         undefined,
         undefined,
         { hasUI: true, ui: { custom } },
      );
      const prompt = state.component;
      expect(prompt.render(100).join("\n")).toContain("ask_user · Project setup Choose defaults [1] 2 · review");
      expect(prompt.render(100).some((row: string) => row.includes("\n"))).toBe(false);
      press(prompt, "enter", "enter");
      expect(prompt.render(100).join("\n")).toContain("Project setup");
      press(prompt, "enter");
      const result = await execution;
      expect(result.details.heading).toBe("Project setup\nChoose defaults");
      expect(result.details.questions.map((entry: { question: string }) => entry.question)).toEqual(["Which database?", "Which ORM?"]);
      expect(result.content[0].text).toBe("Project setup\nChoose defaults\nUser answered 2 of 2 questions:\n1. Which database? → Postgres\n2. Which ORM? → Drizzle");
   });

test("top-level single-question fields sent with questions are ignored (#88)", async () => {
      const tool = await setupTool();
      const { state, custom } = mountBatchPrompt();
      const execution = tool.execute(
         "id",
         { context: "", options: [], allowMultiple: false, allowFreeform: false, questions: [{ question: "Which database?", options: ["Postgres", "SQLite"] }, { question: "Which ORM?", options: ["Drizzle", "Prisma"] }] },
         undefined,
         undefined,
         { hasUI: true, ui: { custom } },
      );
      press(state.component, "enter", "enter", "enter");
      const result = await execution;
      expect(result.content[0].text).toBe("User answered 2 of 2 questions:\n1. Which database? → Postgres\n2. Which ORM? → Drizzle");
   });

   test("records each page's answer and publishes nothing until the review page submits", async () => {
      stubEnv("PI_ASK_USER_EMIT_FULL_EVENTS", "false");
      const tool = await setupTool();
      const { state, custom } = mountBatchPrompt();
      const execution = tool.execute(
         "id",
         {
            questions: [
               { question: "Which database?", context: "private context", options: ["Postgres", "SQLite"] },
               { question: "Anything else?" },
            ],
         },
         undefined,
         undefined,
         { hasUI: true, ui: { custom } },
      );
      const prompt = state.component;
      expect(prompt.render(100).join("\n")).toContain("ask_user [1] 2 · review");

      press(prompt, "enter"); // page 1 records Postgres and moves to page 2
      editorText = "No"; // page 2 has no options, so it opens straight in the editor
      press(prompt, "enter");
      const review = prompt.render(100).join("\n");
      expect(review).toContain("ask_user 1✓ 2✓ · [review]");
      expect(review).toContain("→ Postgres");
      expect(review).toContain("→ No");
      expect(state.settled).toBe(false);
      expect(emittedEvents.filter((event) => event.name.startsWith("ask:"))).toEqual([]);

      press(prompt, "enter");
      const result = await execution;
      expect(result.details).toEqual({
         kind: "batch",
         questions: [
            { question: "Which database?", context: "private context", options: [{ title: "Postgres" }, { title: "SQLite" }] },
            { question: "Anything else?", options: [] },
         ],
         answers: [
            { status: "answered", response: { kind: "selection", selections: ["Postgres"] } },
            { status: "answered", response: { kind: "freeform", text: "No" } },
         ],
         cancelled: false,
      });
      expect(result.content).toEqual([{
         type: "text",
         text: "User answered 2 of 2 questions:\n1. Which database? → Postgres\n2. Anything else? → No",
      }]);
      expect(emittedEvents).toEqual([
         { name: "herdr:blocked", payload: { active: true, label: "Waiting for user response" } },
         { name: "herdr:blocked", payload: { active: false } },
         { name: "ask:answered", payload: { question: "Which database?", response: { kind: "selection" }, batch: { index: 0, total: 2 } } },
         { name: "ask:answered", payload: { question: "Anything else?", response: { kind: "freeform" }, batch: { index: 1, total: 2 } } },
      ]);
   });

   test("falls back to dialogs per question with each entry's own selection mode", async () => {
      const tool = await setupTool();
      const selects: Array<{ title: string; choices: string[] }> = [];
      const picks = ["B", "☐ X", "☐ Z", "✔ Done (2 selected)"];
      const result = await tool.execute(
         "id",
         {
            questions: [
               { question: "Pick one", options: [{ label: "A" }, { label: "B" }], allowFreeform: false },
               { question: "Pick many", options: ["X", "Y", "Z"], allowMultiple: true },
            ],
         },
         undefined,
         undefined,
         { hasUI: true, ui: {
            custom: async () => undefined,
            select: async (title: string, choices: string[]) => {
               selects.push({ title, choices });
               return picks[selects.length - 1];
            },
         } },
      );

      expect(selects).toHaveLength(4);
      expect(selects[0]).toEqual({ title: "(1/2) Pick one", choices: ["A", "B"] });
      for (const { title } of selects.slice(1)) expect(title).toContain("(2/2) Pick many");
      expect(result.details.answers).toEqual([
         { status: "answered", response: { kind: "selection", selections: ["B"] } },
         { status: "answered", response: { kind: "selection", selections: ["X", "Z"] } },
      ]);
   });

   test("tab moves between pages without moving the option selection, and pages keep their state", async () => {
      const tool = await setupTool();
      const { state, custom } = mountBatchPrompt();
      const execution = tool.execute(
         "id",
         { questions: [{ question: "First?", options: ["A", "B", "C"] }, { question: "Second?", options: ["X"] }] },
         undefined,
         undefined,
         { hasUI: true, ui: { custom } },
      );
      const prompt = state.component;
      press(prompt, "down", "tab"); // highlight B, then leave page 1 unanswered
      expect(prompt.render(100).join("\n")).toContain("ask_user 1 [2] · review");
      press(prompt, "shift+tab", "enter", "enter", "enter"); // back to page 1, answer both, submit
      const result = await execution;
      expect(result.details.answers).toEqual([
         { status: "answered", response: { kind: "selection", selections: ["B"] } },
         { status: "answered", response: { kind: "selection", selections: ["X"] } },
      ]);
   });

   test("submitting with unanswered questions needs a second confirmation and reports the skips", async () => {
      stubEnv("PI_ASK_USER_EMIT_FULL_EVENTS", "false");
      const tool = await setupTool();
      const { state, custom } = mountBatchPrompt();
      const execution = tool.execute(
         "id",
         { questions: [{ question: "First?", options: ["A"] }, { question: "Second?", options: ["B"] }] },
         undefined,
         undefined,
         { hasUI: true, ui: { custom } },
      );
      const prompt = state.component;
      press(prompt, "enter", "tab", "enter"); // answer page 1, go to review, try to submit
      expect(state.settled).toBe(false);
      const review = prompt.render(100).join("\n");
      expect(review).toContain("○ 2. Second?");
      expect(review).toContain("1 unanswered — press enter again to submit with skips");

      press(prompt, "enter");
      const result = await execution;
      expect(result.details.answers).toEqual([
         { status: "answered", response: { kind: "selection", selections: ["A"] } },
         { status: "skipped" },
      ]);
      expect(result.content).toEqual([{
         type: "text",
         text: "User answered 1 of 2 questions:\n1. First? → A\n2. Second? → (skipped)",
      }]);
      expect(emittedEvents.filter((event) => event.name.startsWith("ask:"))).toEqual([
         { name: "ask:answered", payload: { question: "First?", response: { kind: "selection" }, batch: { index: 0, total: 2 } } },
      ]);
   });

   test("re-answering a question from the review page replaces its earlier answer", async () => {
      const tool = await setupTool();
      const { state, custom } = mountBatchPrompt();
      const execution = tool.execute(
         "id",
         { questions: [{ question: "First?", options: ["A", "B"] }, { question: "Second?", options: ["X"] }] },
         undefined,
         undefined,
         { hasUI: true, ui: { custom } },
      );
      // Answer A and X, jump back to question 1 from the review page, choose B, submit.
      press(state.component, "enter", "enter", "1", "down", "enter", "enter");
      const result = await execution;
      expect(result.details.answers).toEqual([
         { status: "answered", response: { kind: "selection", selections: ["B"] } },
         { status: "answered", response: { kind: "selection", selections: ["X"] } },
      ]);
   });

   // Overlay: the 80x8 case where markers used to hide every answer. Inline:
   // Pi's fullscreen dock clips inline prompts, so the review must stay short.
   for (const { displayMode, rows, cap } of [
      { displayMode: "overlay", rows: 8, cap: 6 },
      // Two answer rows: overflow markers must not cover them.
      { displayMode: "overlay", rows: 7, cap: 5 },
      { displayMode: "inline", rows: 12, cap: 7 },
   ]) {
      test(`every answer stays reachable and the hints stay visible on a short ${displayMode} review`, async () => {
         const tool = await setupTool();
         const { state, custom } = mountBatchPrompt(rows);
         const questions = ["First?", "Second?", "Third?", "Fourth?"];
         const execution = tool.execute(
            "id",
            { questions: questions.map((question) => ({ question, options: [`Answer ${question}`] })), displayMode },
            undefined,
            undefined,
            { hasUI: true, ui: { custom } },
         );
         const prompt = state.component;
         press(prompt, "enter", "enter", "enter", "enter"); // all answered, now on the review page
         const seen = new Set<string>();
         for (let step = 0; step < 12; step++) {
            const frame = prompt.render(80);
            expect(frame.length).toBeLessThanOrEqual(cap);
            expect(frame.join("\n")).toContain("submit");
            for (const question of questions) {
               if (frame.some((line: string) => line.includes(`. ${question}`))) seen.add(question);
               if (frame.some((line: string) => line.includes(`→ Answer ${question}`))) seen.add(`→ ${question}`);
            }
            press(prompt, "down");
         }
         expect([...seen].sort()).toEqual([...questions, ...questions.map((question) => `→ ${question}`)].sort());

         press(prompt, "enter");
         expect((await execution).details.cancelled).toBe(false);
      });
   }

   for (const outcome of ["esc on a page", "esc on the review page", "abort after the first answer", "timeout", "already aborted"] as const) {
      test(`publishes no answers when the batch ends by ${outcome}`, async () => {
         const timers: Array<{ callback: () => void; ms: number }> = [];
         if (outcome === "timeout") {
            const setTimer = spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, ms: number) => {
               timers.push({ callback, ms });
               return timers.length;
            }) as any);
            const clearTimer = spyOn(globalThis, "clearTimeout").mockImplementation((() => { }) as any);
            onTestFinished(() => {
               setTimer.mockRestore();
               clearTimer.mockRestore();
            });
         }
         const tool = await setupTool();
         const controller = new AbortController();
         if (outcome === "already aborted") controller.abort();
         const { state, custom } = mountBatchPrompt();
         let prompts = 0;
         const execution = tool.execute(
            "id",
            { questions: [{ question: "First?", options: ["A"] }, { question: "Second?", options: ["B"] }], timeout: 1000 },
            controller.signal,
            undefined,
            { hasUI: true, ui: { custom: async (factory: any) => { prompts++; return custom(factory); } } },
         );
         if (outcome !== "already aborted") {
            press(state.component, "enter"); // the first answer is recorded, then the batch ends
            if (outcome === "esc on a page") press(state.component, "escape");
            if (outcome === "esc on the review page") press(state.component, "tab", "escape");
            if (outcome === "abort after the first answer") controller.abort();
            if (outcome === "timeout") {
               expect(timers.map((timer) => timer.ms)).toEqual([1000]); // one timer for the whole batch
               timers[0]!.callback();
            }
         }
         const result = await execution;

         expect(result.details).toMatchObject({ kind: "batch", answers: [], cancelled: true });
         expect(emittedEvents.some((event) => event.name === "ask:answered")).toBe(false);
         if (outcome === "already aborted") {
            expect(prompts).toBe(0);
            expect(emittedEvents).toEqual([]);
            return;
         }
         expect(prompts).toBe(1);
         expect(result.content).toEqual([{ type: "text", text: "User cancelled the questions" }]);
         expect(emittedEvents.filter((event) => event.name.startsWith("ask:"))).toEqual([
            { name: "ask:cancelled", payload: { question: "First?", batch: { index: 0, total: 2 } } },
            { name: "ask:cancelled", payload: { question: "Second?", batch: { index: 1, total: 2 } } },
         ]);
      });
   }

   test("an abort during the initial update cancels the batch before any prompt opens", async () => {
      const tool = await setupTool();
      const controller = new AbortController();
      let prompts = 0;
      const open = async () => {
         prompts++;
         return "answer";
      };
      const result = await tool.execute(
         "id",
         { questions: [{ question: "First?" }, { question: "Second?" }] },
         controller.signal,
         () => controller.abort(),
         { hasUI: true, ui: { custom: open, select: open, input: open } },
      );
      expect(prompts).toBe(0);
      expect(result.details).toMatchObject({ kind: "batch", answers: [], cancelled: true });
      expect(emittedEvents.some((event) => event.name === "ask:answered")).toBe(false);
   });

   for (const honorsSignal of [true, false]) {
      test(`the batch deadline closes an open dialog and rejects a late answer (host ${honorsSignal ? "honors" : "ignores"} the signal)`, async () => {
         let now = 0;
         const timers: Array<{ callback: () => void; ms: number }> = [];
         const clock = spyOn(Date, "now").mockImplementation(() => now);
         const setTimer = spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, ms: number) => {
            timers.push({ callback, ms });
            return timers.length;
         }) as any);
         const clearTimer = spyOn(globalThis, "clearTimeout").mockImplementation((() => { }) as any);
         onTestFinished(() => {
            clock.mockRestore();
            setTimer.mockRestore();
            clearTimer.mockRestore();
         });
         const tool = await setupTool();
         const selectTimeouts: number[] = [];
         let answerLate!: (value: string) => void;
         let secondOpened!: () => void;
         const opened = new Promise<void>((resolve) => { secondOpened = resolve; });
         const execution = tool.execute(
            "id",
            { questions: [{ question: "First?", options: ["A"] }, { question: "Second?", options: ["B"] }], timeout: 1000 },
            undefined,
            undefined,
            { hasUI: true, ui: {
               custom: async () => undefined,
               select: async (_title: string, choices: string[], opts: any) => {
                  selectTimeouts.push(opts?.timeout);
                  if (selectTimeouts.length === 1) {
                     now = 600;
                     return choices[0];
                  }
                  secondOpened();
                  return new Promise((resolve) => {
                     answerLate = resolve;
                     if (honorsSignal) opts?.signal?.addEventListener("abort", () => resolve(undefined), { once: true });
                  });
               },
            } },
         );
         await opened;
         // The second dialog shows the remaining 400ms, but one batch timer owns the deadline.
         expect(selectTimeouts).toEqual([1000, 400]);
         expect(timers.map((timer) => timer.ms)).toEqual([1000]);
         timers[0]!.callback();
         answerLate("B"); // only reaches the batch when the host ignores the signal
         const result = await execution;

         expect(result.details).toMatchObject({ kind: "batch", answers: [], cancelled: true });
         expect(emittedEvents.some((event) => event.name === "ask:answered")).toBe(false);
      });
   }

   test("renders batch calls and results without falling back to the single-question renderer", async () => {
      const tool = await setupTool();
      const theme = createTheme();
      const call = (tool as any).renderCall(
         { questions: [{ question: "Which database?", options: ["Postgres", "SQLite"] }, { question: "Anything else?" }] },
         theme,
      ).render(200).join("\n");
      expect(call).toContain("2 questions");
      expect(call).toContain("1. Which database? (2 option(s))");
      expect(call).toContain("2. Anything else?");

      const details = {
         kind: "batch",
         questions: [
            { question: "Which database?", context: "private context", options: [{ title: "Postgres" }, { title: "SQLite" }] },
            { question: "Anything else?", options: [] },
         ],
         answers: [
            { status: "answered", response: { kind: "selection", selections: ["Postgres"] } },
            { status: "answered", response: { kind: "freeform", text: "No" } },
         ],
         cancelled: false,
      };
      const render = (renderDetails: unknown, expanded: boolean, context?: unknown) => tool.renderResult(
         { content: [{ type: "text", text: "boom" }], details: renderDetails },
         { expanded, isPartial: false },
         theme,
         context,
      ).render(200).join("\n");

      const collapsed = render(details, false);
      expect(collapsed).toContain("✓ 2 of 2 answered");
      expect(collapsed).toContain("1. Which database? → Postgres");
      expect(collapsed).toContain("2. Anything else? → (wrote) No");
      expect(collapsed).not.toContain("private context");

      const expanded = render(details, true);
      expect(expanded).toContain("private context");
      expect(expanded).toContain("● Postgres");
      expect(expanded).toContain("○ SQLite");

      const skipped = render({ ...details, answers: [details.answers[0], { status: "skipped" }] }, false);
      expect(skipped).toContain("✓ 1 of 2 answered");
      expect(skipped).toContain("2. Anything else? → (skipped)");

      expect(render({ ...details, answers: [], cancelled: true }, false)).toBe("Cancelled");
      expect(render(details, false, { isError: true })).toBe("✗ boom");
   });

   describe("ask-user.json settings file", () => {
      function stubSettingsFile(contents: string): void {
         const dir = mkdtempSync(join(tmpdir(), "ask-user-agent-dir-"));
         writeFileSync(join(dir, "ask-user.json"), contents, "utf8");
         stubEnv("PI_CODING_AGENT_DIR", dir);
      }

      async function executeWithCapturedOptions(params: Record<string, unknown>): Promise<any> {
         const tool = await setupTool();
         let capturedOptions: any;
         await tool.execute(
            "tool-call-id",
            { question: "Which option should we use?", options: ["A", "B"], ...params },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     capturedOptions = options;
                     return null;
                  },
               },
            },
         );
         return capturedOptions;
      }

      test("uses ask-user.json displayMode when the env var and call-level value are unset", async () => {
         stubSettingsFile(JSON.stringify({ displayMode: "inline" }));
         const capturedOptions = await executeWithCapturedOptions({});
         expect(capturedOptions).toEqual({ blocked: { kind: "question", message: "Waiting for user response" } });
      });

      test("PI_ASK_USER_DISPLAY_MODE env var overrides ask-user.json", async () => {
         stubSettingsFile(JSON.stringify({ displayMode: "overlay" }));
         stubEnv("PI_ASK_USER_DISPLAY_MODE", "inline");
         const capturedOptions = await executeWithCapturedOptions({});
         expect(capturedOptions).toEqual({ blocked: { kind: "question", message: "Waiting for user response" } });
      });

      test("call-level displayMode overrides ask-user.json", async () => {
         stubSettingsFile(JSON.stringify({ displayMode: "inline" }));
         const capturedOptions = await executeWithCapturedOptions({ displayMode: "overlay" });
         expect(capturedOptions.overlay).toBe(true);
      });

      test("ignores unrecognised ask-user.json displayMode and falls back to overlay", async () => {
         stubSettingsFile(JSON.stringify({ displayMode: "fullscreen" }));
         const capturedOptions = await executeWithCapturedOptions({});
         expect(capturedOptions.overlay).toBe(true);
      });

      test("malformed ask-user.json fails the call with the file path", async () => {
         stubSettingsFile("{ not json");
         const tool = await setupTool();
         await expect(
            tool.execute(
               "tool-call-id",
               { question: "Which option should we use?", options: ["A", "B"] },
               undefined,
               undefined,
               { hasUI: true, ui: { custom: async () => null } },
            ),
         ).rejects.toThrow(/ask-user\.json/);
      });

      async function renderSingleSelectWithSettings(params: Record<string, unknown> = {}): Promise<string> {
         const tool = await setupTool();
         let rendered = "";
         await tool.execute(
            "tool-call-id",
            {
               question: "Which option should we use?",
               options: [{ title: "Alpha", description: "Alpha details." }],
               ...params,
            },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (factory: unknown) => {
                     rendered = renderSingleSelectFromFactory(factory);
                     return null;
                  },
               },
            },
         );
         return rendered;
      }

      test("applies singleSelectLayout from ask-user.json when the env var is unset", async () => {
         stubSettingsFile(JSON.stringify({ singleSelectLayout: "list" }));
         const rendered = await renderSingleSelectWithSettings();
         expect(rendered).not.toContain("## Alpha");
      });

      test("PI_ASK_USER_SINGLE_SELECT_LAYOUT=auto overrides ask-user.json singleSelectLayout", async () => {
         stubSettingsFile(JSON.stringify({ singleSelectLayout: "list" }));
         stubEnv("PI_ASK_USER_SINGLE_SELECT_LAYOUT", "auto");
         const rendered = await renderSingleSelectWithSettings();
         expect(rendered).toContain("## Alpha");
      });

      test("valid overlayToggleKey in ask-user.json replaces the default alt+o", async () => {
         stubSettingsFile(JSON.stringify({ overlayToggleKey: "alt+h" }));
         const tool = await setupTool();
         const calls: boolean[] = [];
         let inputHandler: ((data: string) => any) | undefined;

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"] },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     options.onHandle?.({
                        hide() { },
                        setHidden(value: boolean) { calls.push(value); },
                        isHidden() { return false; },
                        focus() { },
                     });
                     const ignored = inputHandler?.("alt+o");
                     const consumed = inputHandler?.("alt+h");
                     expect(ignored).toBeUndefined();
                     expect(consumed).toEqual({ consume: true });
                     return null;
                  },
                  onTerminalInput: (handler: (data: string) => any) => {
                     inputHandler = handler;
                     return () => { };
                  },
                  notify: () => { },
               },
            },
         );

         expect(calls).toEqual([true]);
      });

      test("invalid overlayToggleKey in ask-user.json falls back to the default alt+o", async () => {
         stubSettingsFile(JSON.stringify({ overlayToggleKey: "alt+ space" }));
         const tool = await setupTool();
         const calls: boolean[] = [];
         let inputHandler: ((data: string) => any) | undefined;

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["A"] },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (_factory: any, options: any) => {
                     options.onHandle?.({
                        hide() { },
                        setHidden(value: boolean) { calls.push(value); },
                        isHidden() { return false; },
                        focus() { },
                     });
                     const consumed = inputHandler?.("alt+o");
                     expect(consumed).toEqual({ consume: true });
                     return null;
                  },
                  onTerminalInput: (handler: (data: string) => any) => {
                     inputHandler = handler;
                     return () => { };
                  },
                  notify: () => { },
               },
            },
         );

         expect(calls).toEqual([true]);
      });

      test("invalid commentToggleKey in ask-user.json falls back to the default ctrl+g", async () => {
         stubSettingsFile(JSON.stringify({ commentToggleKey: "alt+ space" }));
         const tool = await setupTool();
         let renderedAfter = "";

         await tool.execute(
            "tool-call-id",
            { question: "Q", options: ["Alpha", "Beta"], allowComment: true },
            undefined,
            undefined,
            {
               hasUI: true,
               ui: {
                  custom: async (factory: any) => {
                     const component = factory(
                        { requestRender() { }, terminal: { rows: 24 } },
                        createTheme(),
                        createKeybindings(),
                        () => { },
                     );
                     component.handleInput("ctrl+g");
                     renderedAfter = ((component as any).singleSelectList as any).render(80).join("\n");
                     return null;
                  },
               },
            },
         );

         expect(renderedAfter).toContain("[✓] Add extra context after selection");
      });
   });
});

describe("Tern native presentation", () => {
   // pi-tern names list children and the emitting node by full id, as Tern does.
   const list = "dock.dialog.options";

   interface NativePrompt {
      [NATIVE_COMPONENT](native: TernContext): TernNode;
   }
   type TuiStub = { requestRender(): void; terminal: { rows: number } };
   type ThemeStub = { fg(color: string, text: string): string; bold(text: string): string };
   type KeybindingsStub = { matches(data: string, keybinding: string): boolean; getKeys(keybinding: string): string[] };
   type NativePromptFactory<Answer> = (tui: TuiStub, theme: ThemeStub, keybindings: KeybindingsStub, done: (answer: Answer) => void) => NativePrompt;

   /** The prompt's native sheet and a way to send it Tern events, as pi-tern does on each render. */
   function present(component: NativePrompt) {
      let handler: ((event: TernEvent) => void) | undefined;
      const node = component[NATIVE_COMPONENT]({ requestRender() { }, onEvent(listener) { handler = listener; }, field() { } });
      return { node, fire: (event: TernEvent) => handler?.(event) };
   }

   /** Run ask_user with a UI that hands the created prompt to `drive`. */
   type AskArgs = { question?: string; options?: string[]; questions?: { question: string; options: string[]; allowMultiple?: boolean }[] };
   async function run(params: AskArgs, drive: (component: NativePrompt) => void) {
      const tool = await setupTool();
      return tool.execute("tool-call-id", { ...params, displayMode: "inline" }, undefined, undefined, {
         hasUI: true,
         ui: {
            custom<Answer>(factory: NativePromptFactory<Answer>): Promise<Answer> {
               const { promise, resolve } = Promise.withResolvers<Answer>();
               drive(factory({ requestRender() { }, terminal: { rows: 24 } }, createTheme(), createKeybindings(), resolve));
               return promise;
            },
         },
      });
   }

   test("a click on an option answers a single question", async () => {
      const result = await run({ question: "Which one?", options: ["A", "B"] }, (component) => {
         const { node, fire } = present(component);
         expect(node).toMatchObject({ k: "col", p: { role: "omp.editor.ask" } });
         fire({ ev: "select", id: list, item: `${list}.o1` });
      });
      expect(result.details.response).toEqual({ kind: "selection", selections: ["B"] });
   });

   test("a batch is answered by clicks: a choice, a multi-select toggle with Submit, then the review's Submit", async () => {
      const result = await run({
         questions: [
            { question: "Region?", options: ["us", "eu"] },
            { question: "Features?", options: ["Backups", "Metrics"], allowMultiple: true },
         ],
      }, (component) => {
         present(component).fire({ ev: "select", id: list, item: `${list}.o1` });
         // A multi-select click ticks the option; it is not an answer until Submit.
         present(component).fire({ ev: "select", id: list, item: `${list}.o1` });
         const options = present(component).node.c.find((child) => child.key === "options");
         expect(options?.c[1]?.p.icon).toBe("check");
         present(component).fire({ ev: "action", act: "submit" });
         const review = present(component);
         expect(JSON.stringify(review.node)).toContain("Review");
         review.fire({ ev: "action", act: "submit" });
      });
      expect(result.details.answers).toEqual([
         { status: "answered", response: { kind: "selection", selections: ["eu"] } },
         { status: "answered", response: { kind: "selection", selections: ["Metrics"] } },
      ]);
   });

      test("a batch heading shows on every native question sheet and the review", async () => {
      await run({
         question: "Project setup",
         questions: [{ question: "Region?", options: ["us", "eu"] }, { question: "Tier?", options: ["free", "pro"] }],
      }, (component) => {
         const headingOf = () => JSON.stringify(present(component).node.c.find((child) => child.key === "heading")?.p.spans);
         expect(headingOf()).toBe(JSON.stringify([{ t: "Project setup" }]));
         present(component).fire({ ev: "select", id: list, item: `${list}.o0` });
         present(component).fire({ ev: "select", id: list, item: `${list}.o0` });
         expect(JSON.stringify(present(component).node)).toContain("Review");
         expect(headingOf()).toBe(JSON.stringify([{ t: "Project setup" }]));
         present(component).fire({ ev: "action", act: "submit" });
      });
   });
});

describe("issue #87 terminal bell", () => {
   function writeSettingsFile(contents: string): void {
      const dir = mkdtempSync(join(tmpdir(), "ask-user-bell-"));
      writeFileSync(join(dir, "ask-user.json"), contents, "utf8");
      stubEnv("PI_CODING_AGENT_DIR", dir);
   }

   /** Create a `ui.custom` mock that calls the factory with a tui whose terminal.write is tracked. */
   function makeCustom(writes: string[], answer?: any): (factory: any) => Promise<any> {
      const resolvedAnswer = answer ?? { kind: "selection", selections: ["A"] };
      return async (factory: any) => {
         const { promise, resolve } = Promise.withResolvers<any>();
         const tui = {
            requestRender() {},
            terminal: {
               rows: 24,
               write(data: string) { writes.push(data); },
            },
         };
         factory(tui, createTheme(), createKeybindings(), resolve);
         resolve(resolvedAnswer);
         return promise;
      };
   }

   test("default off: custom prompt does not write \\x07 to tui.terminal.write", async () => {
      const tool = await setupTool();
      const writes: string[] = [];
      await tool.execute(
         "tool-call-id",
         { question: "Continue?", options: ["A"] },
         undefined,
         undefined,
         { hasUI: true, ui: { custom: makeCustom(writes) } },
      );
      expect(writes).not.toContain("\x07");
   });

   test("PI_ASK_USER_TERMINAL_BELL=true writes \\x07 once to tui.terminal.write (single-question)", async () => {
      stubEnv("PI_ASK_USER_TERMINAL_BELL", "true");
      const tool = await setupTool();
      const writes: string[] = [];
      await tool.execute(
         "tool-call-id",
         { question: "Continue?", options: ["A"] },
         undefined,
         undefined,
         { hasUI: true, ui: { custom: makeCustom(writes) } },
      );
      expect(writes.filter((w) => w === "\x07")).toHaveLength(1);
   });

   test("PI_ASK_USER_TERMINAL_BELL=true writes \\x07 once to tui.terminal.write (batch)", async () => {
      stubEnv("PI_ASK_USER_TERMINAL_BELL", "true");
      const tool = await setupTool();
      const writes: string[] = [];
      await tool.execute(
         "tool-call-id",
         { questions: [{ question: "Q1?", options: ["A"] }, { question: "Q2?", options: ["X"] }] },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: { custom: makeCustom(writes, [{ status: "skipped" }, { status: "skipped" }]) },
         },
      );
      expect(writes.filter((w) => w === "\x07")).toHaveLength(1);
   });

   test("ask-user.json terminalBell:true enables the bell; PI_ASK_USER_TERMINAL_BELL=false overrides it", async () => {
      writeSettingsFile(JSON.stringify({ terminalBell: true }));
      const tool = await setupTool();

      const writesEnabled: string[] = [];
      await tool.execute(
         "tool-call-id",
         { question: "Continue?", options: ["A"] },
         undefined,
         undefined,
         { hasUI: true, ui: { custom: makeCustom(writesEnabled) } },
      );
      expect(writesEnabled.filter((w) => w === "\x07")).toHaveLength(1);

      stubEnv("PI_ASK_USER_TERMINAL_BELL", "false");
      const writesOverridden: string[] = [];
      await tool.execute(
         "tool-call-id",
         { question: "Continue?", options: ["A"] },
         undefined,
         undefined,
         { hasUI: true, ui: { custom: makeCustom(writesOverridden) } },
      );
      expect(writesOverridden).not.toContain("\x07");
   });

   test("already-aborted prompt does not write \\x07", async () => {
      stubEnv("PI_ASK_USER_TERMINAL_BELL", "true");
      const tool = await setupTool();
      const writes: string[] = [];
      await tool.execute(
         "tool-call-id",
         { question: "Continue?", options: ["A"] },
         AbortSignal.abort(),
         undefined,
         { hasUI: true, ui: { custom: makeCustom(writes) } },
      );
      expect(writes).not.toContain("\x07");
   });

   function stubStdout(isTTY: boolean): string[] {
      const stdoutWrites: string[] = [];
      const isTTYDescriptor = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
      Object.defineProperty(process.stdout, "isTTY", { value: isTTY, configurable: true, writable: true });
      onTestFinished(() => {
         if (isTTYDescriptor) {
            Object.defineProperty(process.stdout, "isTTY", isTTYDescriptor);
         } else {
            delete (process.stdout as any).isTTY;
         }
      });
      const originalWrite = process.stdout.write.bind(process.stdout);
      (process.stdout as any).write = (chunk: any, ...rest: any[]) => {
         if (typeof chunk === "string") stdoutWrites.push(chunk);
         if (chunk === "\x07") return true;
         return originalWrite(chunk, ...rest);
      };
      onTestFinished(() => { (process.stdout as any).write = originalWrite; });
      return stdoutWrites;
   }

   test("pure-freeform with isTTY=true writes \\x07 to process.stdout", async () => {
      stubEnv("PI_ASK_USER_TERMINAL_BELL", "true");
      const stdoutWrites = stubStdout(true);
      const tool = await setupTool();
      await tool.execute(
         "tool-call-id",
         { question: "What?", options: [] },
         undefined,
         undefined,
         { hasUI: true, ui: { input: async () => "my answer" } },
      );
      expect(stdoutWrites.filter((w) => w === "\x07")).toHaveLength(1);
   });

   test("pure-freeform with isTTY=false does not write \\x07 to process.stdout", async () => {
      stubEnv("PI_ASK_USER_TERMINAL_BELL", "true");
      const stdoutWrites = stubStdout(false);
      const tool = await setupTool();
      await tool.execute(
         "tool-call-id",
         { question: "What?", options: [] },
         undefined,
         undefined,
         { hasUI: true, ui: { input: async () => "my answer" } },
      );
      expect(stdoutWrites.filter((w) => w === "\x07")).toHaveLength(0);
   });

   test("RPC fallback never writes \\x07 to process.stdout even when isTTY=true", async () => {
      stubEnv("PI_ASK_USER_TERMINAL_BELL", "true");
      const stdoutWrites = stubStdout(true);
      const tool = await setupTool();
      await tool.execute(
         "tool-call-id",
         { question: "Pick one", options: ["A"], allowFreeform: false },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               custom: async () => undefined,
               select: async () => "A",
               input: async () => undefined,
            },
         },
      );
      expect(stdoutWrites.filter((w) => w === "\x07")).toHaveLength(0);
   });

   test("pure-freeform RPC dialog skips \\x07 even when process.stdout.isTTY=true", async () => {
      stubEnv("PI_ASK_USER_TERMINAL_BELL", "true");
      const stdoutWrites = stubStdout(true);
      const tool = await setupTool();
      await tool.execute(
         "tool-call-id",
         { question: "What?", options: [] },
         undefined,
         undefined,
         {
            hasUI: true,
            ui: {
               getAllThemes: () => [],
               input: async () => "my answer",
            },
         },
      );
      expect(stdoutWrites.filter((w) => w === "\x07")).toHaveLength(0);
   });
});
