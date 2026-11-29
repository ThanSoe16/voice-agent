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
const { NavigationController, resolveNavigationCommand } = require("../app/lib/voice-navigation.ts");
const { buildVoiceAgentSettings } = require("../app/lib/emotional-delivery.ts");
const { defaultSettings } = require("../app/lib/types.ts");
const call = (id, page, extra = {}) => ({ id, name: "navigate_to_page", client_side: true, arguments: JSON.stringify({ page }), ...extra });

test("navigation registers alongside expressive tools on initial connections, reconnects, and Aura fallback", () => {
  const settings = { ...defaultSettings, emotionalDelivery: { ...defaultSettings.emotionalDelivery, enabled: true } };
  for (const options of [{}, { resuming: true }, { forceAura: true }]) {
    const result = buildVoiceAgentSettings(settings, { sampleRate: 24000, resuming: false, history: [], navigation: true, ...options });
    assert.deepEqual(result.agent.think.functions.map(fn => fn.name), ["set_response_tone", "navigate_to_page", "get_current_page"]);
    for (const fn of result.agent.think.functions) { assert.equal("client_side" in fn, false); assert.equal("endpoint" in fn, false); }
    assert.match(result.agent.think.prompt, /do not claim to have navigated until the tool succeeds/i);
  }
});

test("a navigation tool acknowledges once before changing route and keeps tone calls separate", () => {
  const events = [];
  const navigation = new NavigationController({ navigate: page => events.push(page.href), currentPath: () => "/" });
  const calls = [call("1", "history"), { id: "tone", name: "set_response_tone", client_side: true, arguments: '{"tone":"happy"}' }];
  navigation.request(calls, response => events.push(response));
  navigation.request(calls, response => events.push(response));
  assert.equal(events.length, 2);
  assert.equal(events[0].type, "FunctionCallResponse");
  assert.equal(JSON.parse(events[0].content).href, "/history");
  assert.equal(events[1], "/history");
});

test("malformed and unsupported destinations return tool errors without navigating", () => {
  const replies = [];
  const navigation = new NavigationController({ navigate: () => assert.fail("Unexpected route"), currentPath: () => "/" });
  navigation.request([null, call("server", "history", { client_side: false }), call("bad", "history", { arguments: "broken" }), call("url", "https://example.com"), call("script", "javascript:alert(1)"), call("empty", "history", { arguments: null })], response => replies.push(response));
  assert.equal(replies.length, 4);
  assert.ok(replies.every(reply => JSON.parse(reply.content).error));
});

test("current-page queries read the latest route during the same conversation", () => {
  let path = "/";
  const replies = [];
  const navigation = new NavigationController({ navigate: () => {}, currentPath: () => path });
  navigation.request([call("location-1", null, { name: "get_current_page", arguments: "{}" })], response => replies.push(JSON.parse(response.content)));
  path = "/settings";
  navigation.request([call("location-2", null, { name: "get_current_page", arguments: "{}" })], response => replies.push(JSON.parse(response.content)));
  assert.deepEqual(replies.map(reply => reply.id), ["playground", "settings"]);
});

test("text testing accepts navigation requests and rejects negated or unrelated commands", () => {
  for (const command of ["Open settings", "I would like to go to the agent settings page please.", "Could you please take me to settings?"]) assert.equal(resolveNavigationCommand(command)?.href, "/settings");
  assert.equal(resolveNavigationCommand("take me to session history")?.href, "/history");
  assert.equal(resolveNavigationCommand("go to playground")?.href, "/");
  for (const command of ["do not open settings", "delete history", "explain the history of music", "open https://example.com", "settings and history"]) assert.equal(resolveNavigationCommand(command), undefined);
});
