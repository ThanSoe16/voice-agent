import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
require.extensions[".ts"] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};
const { createWebsiteControls, WebsiteActionController, isWebsiteCommand, resolveWebsiteCommand, websiteCommands } = require("../app/lib/website-actions.ts");
const { createWorkspaceStore } = require("../app/stores/workspace-store.ts");
const { buildVoiceAgentSettings } = require("../app/lib/emotional-delivery.ts");
const { defaultSettings } = require("../app/lib/types.ts");

function harness() {
  const data = new Map();
  const workspace = createWorkspaceStore();
  workspace.getState().hydrate({ getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) });
  workspace.getState().saveSession({ id: "old", title: "Coffee testing", startedAt: 1, duration: 5, voice: defaultSettings.voice, messages: [{ id: "1", role: "user", at: 1, content: "I like oat milk" }] });
  workspace.getState().saveSession({ id: "recent", title: "Latest test", startedAt: 2, duration: 5, voice: defaultSettings.voice, messages: [{ id: "2", role: "assistant", at: 2, content: "Hello" }] });
  let busy = false;
  const events = [];
  const controls = createWebsiteControls({ workspace, busy: () => busy,
    navigate: path => events.push(["navigate", path]), newSession: () => { workspace.getState().newSession(); events.push(["new-session"]); },
    currentSession: () => workspace.getState().selected,
    exportSession: session => events.push(["export", session.id]),
    copyTranscript: async session => events.push(["copy", session.id]),
    scroll: direction => events.push(["scroll", direction]),
  });
  return { workspace, data, controls, events, setBusy: value => { busy = value; } };
}
const call = (id, args, extra = {}) => ({ id, name: "control_website", client_side: true, arguments: JSON.stringify(args), ...extra });

test("every advertised example resolves to its real website action", () => {
  for (const command of websiteCommands) assert.equal(resolveWebsiteCommand(command.example)?.action, command.action, command.example);
  for (const invalid of ["do not delete my latest session", "please don't switch to dark mode", "delete all sessions", "save my API key abc", "confirm deletion", "click every button"]) assert.equal(resolveWebsiteCommand(invalid), undefined);
});

test("search reads transcript text and synchronizes the actual history query", async () => {
  const h = harness();
  const result = await h.controls.execute({ action: "search_sessions", value: "oat milk" });
  assert.deepEqual(result.matches, [{ id: "old", title: "Coffee testing" }]);
  assert.equal(h.workspace.getState().historyQuery, "oat milk");
  assert.deepEqual(h.events, [["navigate", "/history"]]);
  assert.deepEqual(h.controls.getState().sessions.map(session => session.id), ["old"]);
  await h.controls.execute({ action: "search_sessions", value: "" });
  assert.equal(h.controls.getState().sessions.length, 2);
});

test("saved sessions can be opened, copied, exported, and replaced by a new playground session", async () => {
  const h = harness();
  assert.ok((await h.controls.execute({ action: "copy_transcript" })).error);
  await h.controls.execute({ action: "open_session", session_id: "latest" });
  assert.equal(h.workspace.getState().selected.id, "recent");
  await h.controls.execute({ action: "copy_transcript" });
  await h.controls.execute({ action: "export_session" });
  await h.controls.execute({ action: "export_session", session_id: "old" });
  assert.ok((await h.controls.execute({ action: "export_session", session_id: "missing" })).error);
  await h.controls.execute({ action: "new_session" });
  assert.equal(h.workspace.getState().selected, null);
  assert.deepEqual(h.events, [["navigate", "/"], ["copy", "recent"], ["export", "recent"], ["export", "old"], ["new-session"]]);
});

test("deletion only creates a confirmation, blocks other mutations, and can be cancelled", async () => {
  const h = harness();
  assert.ok((await h.controls.execute({ action: "request_delete_session" })).error);
  const result = await h.controls.execute({ action: "request_delete_session", session_id: "latest" });
  assert.equal(result.confirmationRequired, true);
  assert.equal(h.workspace.getState().pendingDelete.id, "recent");
  assert.equal(h.workspace.getState().sessions.length, 2);
  assert.ok((await h.controls.execute({ action: "set_theme", value: "dark" })).error);
  assert.ok((await h.controls.execute({ action: "confirm_delete_session" })).error);
  await h.controls.execute({ action: "cancel_dialog" });
  assert.equal(h.workspace.getState().pendingDelete, null);
  assert.equal(h.workspace.getState().sessions.length, 2);
});

test("voice preferences validate values, preserve unrelated settings, and refresh open forms", async () => {
  const h = harness();
  const original = h.workspace.getState().settings;
  for (const command of [{ action: "set_voice", value: "Apollo" }, { action: "rename_agent", value: "Alex" }, { action: "set_greeting", value: "Hello there" }, { action: "set_instructions", value: "Be a friendly guide" }]) assert.equal((await h.controls.execute(command)).success, true);
  const state = h.workspace.getState();
  assert.equal(state.settings.voice, "aura-2-apollo-en");
  assert.equal(state.settings.name, "Alex");
  assert.equal(state.settings.greeting, "Hello there");
  assert.equal(state.settings.prompt, "Be a friendly guide");
  assert.deepEqual(state.settings.emotionalDelivery, original.emotionalDelivery);
  assert.equal(state.formRevision, 4);
  for (const command of [{ action: "set_voice", value: "unknown" }, { action: "rename_agent", value: "x".repeat(61) }, { action: "set_greeting", value: "x".repeat(501) }, { action: "set_instructions", value: "" }]) assert.ok((await h.controls.execute(command)).error);
  assert.equal(h.workspace.getState().formRevision, 4);
  h.workspace.getState().setSettings({ ...state.settings, emotionalDelivery: { ...original.emotionalDelivery, enabled: true } });
  await h.controls.execute({ action: "set_voice", value: "Thalia" });
  assert.equal(h.workspace.getState().settings.emotionalDelivery.enabled, false);
  assert.equal(h.workspace.getState().settings.voice, "aura-2-thalia-en");
});

test("theme persists separately and search is transient; mode, help and scroll update real controls", async () => {
  const h = harness();
  await h.controls.execute({ action: "set_theme", value: "dark" });
  assert.equal(h.data.get("vocal.theme.v1"), "dark");
  const reloaded = createWorkspaceStore();
  reloaded.getState().hydrate({ getItem: key => h.data.get(key), setItem: () => {} });
  assert.equal(reloaded.getState().theme, "dark");
  assert.equal(reloaded.getState().historyQuery, "");
  await h.controls.execute({ action: "set_mode", value: "live" });
  assert.equal(h.workspace.getState().mode, "live");
  await h.controls.execute({ action: "open_help" });
  assert.equal(h.workspace.getState().dialog, "help");
  await h.controls.execute({ action: "scroll_page", value: "bottom" });
  assert.deepEqual(h.events.at(-1), ["scroll", "bottom"]);
});

test("active playground sessions block conflicting changes but permit navigation-related searches", async () => {
  const h = harness(); h.setBusy(true);
  for (const command of [{ action: "new_session" }, { action: "set_mode", value: "lab" }, { action: "open_session", session_id: "latest" }, { action: "set_voice", value: "Apollo" }, { action: "request_delete_session", session_id: "latest" }]) assert.ok((await h.controls.execute(command)).error);
  assert.deepEqual(h.events, []);
  assert.equal((await h.controls.execute({ action: "search_sessions", value: "coffee" })).success, true);
  assert.equal((await h.controls.execute({ action: "set_theme", value: "dark" })).success, true);
});

test("tool dispatch rejects arbitrary actions and duplicates without affecting tone or navigation tools", async () => {
  const h = harness(); const controller = new WebsiteActionController(h.controls); const replies = [];
  const calls = [call("theme", { action: "set_theme", value: "dark" }), call("bad", { action: "eval", value: "alert(1)" }), call("broken", {}, { arguments: "invalid JSON" }), call("server", { action: "new_session" }, { client_side: false }), call("tone", {}, { name: "set_response_tone" }), call("navigation", {}, { name: "navigate_to_page" })];
  await controller.request(calls, response => replies.push(response));
  await controller.request(calls, response => replies.push(response));
  assert.equal(replies.length, 3);
  assert.equal(h.workspace.getState().theme, "dark");
  assert.ok(replies.slice(1).every(reply => JSON.parse(reply.content).error));
  for (const input of [null, [], { action: "set_theme", value: 2 }, { action: "set_theme", value: "dark", url: "javascript:alert(1)" }]) assert.equal(isWebsiteCommand(input), false);
});

test("cancelled and disposed tool calls cannot execute later actions or send late replies", async () => {
  const h = harness(); const controller = new WebsiteActionController(h.controls);
  controller.cancel([{ id: "cancelled" }]);
  await controller.request([call("cancelled", { action: "set_theme", value: "dark" })], () => assert.fail("Cancelled response"));
  assert.equal(h.workspace.getState().theme, "light");
  controller.dispose();
  await controller.request([call("disposed", { action: "new_session" })], () => assert.fail("Disposed response"));
  assert.deepEqual(h.events, []);
  let finish;
  const pending = new WebsiteActionController({ getState: () => ({}), execute: () => new Promise(resolve => { finish = resolve; }) });
  const request = pending.request([call("async", { action: "copy_transcript" })], () => assert.fail("Late response"));
  pending.dispose(); finish({ success: true }); await request;
});

test("workspace state excludes credential fields, and controls remain registered on reconnect and fallback", async () => {
  const h = harness(); const replies = [];
  await new WebsiteActionController(h.controls).request([call("state", {}, { name: "get_workspace_state" })], reply => replies.push(JSON.parse(reply.content)));
  assert.equal(replies[0].totalSessions, 2);
  assert.equal(JSON.stringify(replies).includes("apiKey"), false);
  for (const options of [{}, { resuming: true }, { forceAura: true }]) {
    const result = buildVoiceAgentSettings(defaultSettings, { sampleRate: 24000, resuming: false, history: [], navigation: true, websiteControl: true, ...options });
    assert.deepEqual(result.agent.think.functions.map(fn => fn.name), ["navigate_to_page", "get_current_page", "control_website", "get_workspace_state"]);
    for (const fn of result.agent.think.functions) assert.equal("client_side" in fn, false);
    assert.match(result.agent.think.prompt, /Deletion always opens an on-screen confirmation/);
  }
});
