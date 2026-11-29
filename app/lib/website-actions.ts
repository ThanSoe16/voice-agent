import type { StoreApi } from "zustand/vanilla";
import type { WorkspaceState } from "../stores/workspace-store";
import type { Conversation } from "./types";
import { voices } from "./types";
import { defaultEmotionalDelivery } from "./types";

export const websiteCommands = [
  { action: "new_session", example: "Start a new session", description: "Clear the playground for a new session. The assistant keeps listening." },
  { action: "set_mode", example: "Switch to speech lab", description: "Set value to lab or live. Does not start a microphone recording." },
  { action: "search_sessions", example: "Search history for coffee", description: "Search session titles and transcript text. value is the search query; an empty value clears it." },
  { action: "open_session", example: "Open my latest session", description: "Open a saved transcript. Use its session_id from get_workspace_state or latest." },
  { action: "export_session", example: "Export the current transcript", description: "Download a transcript. Optional session_id; otherwise use the current transcript." },
  { action: "copy_transcript", example: "Copy the current transcript", description: "Copy the current transcript to the clipboard. The browser may require a click." },
  { action: "request_delete_session", example: "Delete my latest session", description: "Show the on-screen delete confirmation for an explicit session_id or latest. This never deletes anything automatically." },
  { action: "cancel_dialog", example: "Cancel", description: "Dismiss a dialog or a pending delete confirmation." },
  { action: "open_help", example: "Show help", description: "Open the workspace help dialog." },
  { action: "set_theme", example: "Switch to dark mode", description: "Set value to light or dark." },
  { action: "set_voice", example: "Change the voice to Apollo", description: `Set value to a supported Aura voice name: ${voices.map(voice => voice.name).join(", ")}. Applies to the next session.` },
  { action: "rename_agent", example: "Name my agent Alex", description: "Set the agent name using value, up to 60 characters." },
  { action: "set_greeting", example: "Set the greeting to Hello there", description: "Set the next session greeting using value, up to 500 characters." },
  { action: "set_instructions", example: "Set the instructions to Be a friendly guide", description: "Replace agent instructions with the user's explicit value, up to 10,000 characters." },
  { action: "scroll_page", example: "Scroll down", description: "Set value to up, down, top, or bottom to scroll the main page." },
] as const;
export type WebsiteAction = typeof websiteCommands[number]["action"];
export type WebsiteCommand = { action: WebsiteAction; value?: string; session_id?: string };
export type ActionResult = { success?: boolean; message?: string; error?: string; [key: string]: unknown };
export type WebsiteControls = {
  execute: (command: WebsiteCommand) => Promise<ActionResult>;
  getState: () => object;
};

export const websiteFunctions = [
  { name: "control_website", defer_until_eot: true, description: websiteCommands.map(command => `${command.action}: ${command.description}`).join("\n"),
    parameters: { type: "object", properties: { action: { type: "string", enum: websiteCommands.map(command => command.action) }, value: { type: "string" }, session_id: { type: "string" } }, required: ["action"], additionalProperties: false } },
  { name: "get_workspace_state", description: "Read the current mode, theme, agent name, available voices, and saved sessions (IDs and titles). Contains no API keys.",
    parameters: { type: "object", properties: {}, additionalProperties: false } },
];
export const websitePrompt = `\n\nWEBSITE CONTROLS\nUse control_website for explicit requests to perform supported actions. Use get_workspace_state to inspect saved sessions and current settings before selecting a session; never invent IDs. For the user's latest saved session use session_id latest. Agent settings changes apply to future sessions and do not change your current voice. Do not modify API keys, submit forms, or perform arbitrary clicks. Deletion always opens an on-screen confirmation: tell the user to click Delete session, and never claim it is deleted while confirmation is pending. Ask for clarification when an action or session is ambiguous. For a denied action, explain the tool error. Never claim an action succeeded before receiving its result. A new playground session does not start recording. The assistant's own conversation is separate from playground sessions.`;

export function isWebsiteCommand(value: unknown): value is WebsiteCommand {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return websiteCommands.some(command => command.action === item.action)
    && Object.keys(item).every(key => ["action", "value", "session_id"].includes(key))
    && (item.value === undefined || typeof item.value === "string" && item.value.length <= 10000)
    && (item.session_id === undefined || typeof item.session_id === "string" && item.session_id.length <= 200);
}

export function matchingSessions(sessions: Conversation[], query: string) {
  const search = query.toLowerCase().trim();
  return sessions.filter(session => `${session.title} ${session.messages.map(message => message.content).join(" ")}`.toLowerCase().includes(search));
}

type Environment = {
  workspace: StoreApi<WorkspaceState>;
  busy: () => boolean;
  navigate: (path: "/" | "/history" | "/settings") => void;
  newSession: () => void;
  currentSession: () => Conversation | null;
  exportSession: (session: Conversation) => void;
  copyTranscript: (session: Conversation) => Promise<void>;
  scroll: (direction: "up" | "down" | "top" | "bottom") => void;
};

export function createWebsiteControls(env: Environment): WebsiteControls {
  return {
    getState: () => {
      const state = env.workspace.getState();
      return { mode: state.mode, theme: state.theme, agentName: state.settings.name, voice: state.settings.voice, availableVoices: voices.map(voice => voice.name),
        activeSession: env.currentSession()?.id ?? null, busy: env.busy(), pendingConfirmation: state.pendingDelete?.id ?? null,
        search: state.historyQuery, totalSessions: state.sessions.length,
        sessions: matchingSessions(state.sessions, state.historyQuery).slice(0, 20).map(session => ({ id: session.id, title: session.title, messages: session.messages.length })) };
    },
    execute: async command => {
      if (!isWebsiteCommand(command)) return { error: "Unsupported action or invalid arguments." };
      const state = env.workspace.getState();
      if (!state.hydrated) return { error: "Your workspace is still loading. Please try again." };
      if (state.pendingDelete && command.action !== "cancel_dialog") return { error: "Confirm or cancel the pending deletion on screen first." };
      const value = command.value?.trim() ?? "";
      const session = command.session_id === "latest" ? state.sessions[0] : command.session_id ? state.sessions.find(item => item.id === command.session_id) : undefined;
      const success = (message: string): ActionResult => ({ success: true, message });
      switch (command.action) {
        case "new_session":
          if (env.busy()) return { error: "End the playground recording or conversation before starting a new session." };
          env.newSession();
          return success("A new playground session is ready. Your assistant is still listening.");
        case "set_mode":
          if (value !== "lab" && value !== "live") return { error: "Choose lab or live." };
          if (env.busy()) return { error: "End the playground recording or conversation before switching modes." };
          state.changeMode(value); env.navigate("/");
          return success(`Switched to ${value === "lab" ? "Speech lab" : "Live agent"}. Use the start button when you are ready.`);
        case "search_sessions": {
          if (value.length > 200) return { error: "Use a search query of 200 characters or fewer." };
          state.setHistoryQuery(value); env.navigate("/history");
          const matches = matchingSessions(state.sessions, value);
          return { ...success(value ? `Found ${matches.length} matching sessions for “${value}”.` : "History search cleared."), matches: matches.slice(0, 20).map(item => ({ id: item.id, title: item.title })) };
        }
        case "open_session":
          if (!session) return { error: "That saved session was not found. Ask for the available sessions first." };
          if (env.busy()) return { error: "End the playground recording or conversation before opening a saved session." };
          state.openSession(session); env.navigate("/");
          return success(`Opened “${session.title}”.`);
        case "export_session": {
          const target = command.session_id ? session : env.currentSession();
          if (!target?.messages.length) return { error: "There is no transcript to export. Open a saved session first." };
          env.exportSession(target);
          return success(`Requested a download of “${target.title}”. If it does not appear, use the Export button.`);
        }
        case "copy_transcript": {
          const target = env.currentSession();
          if (!target?.messages.length) return { error: "There is no current transcript to copy. Open a saved session first." };
          try { await env.copyTranscript(target); return success("Transcript copied to the clipboard."); }
          catch { return { error: "The browser blocked clipboard access. Click the Copy transcript button to copy it." }; }
        }
        case "request_delete_session":
          if (!session || !command.session_id) return { error: "Choose an existing saved session to delete." };
          if (env.busy()) return { error: "End the playground recording or conversation before deleting a session." };
          state.requestDelete(session);
          return { ...success(`Please confirm deletion of “${session.title}” using the on-screen Delete session button.`), confirmationRequired: true };
        case "cancel_dialog": state.requestDelete(null); state.setDialog(null); return success("Dialog closed. Any pending deletion was cancelled.");
        case "open_help": state.setDialog("help"); return success("Opened workspace help.");
        case "set_theme":
          if (value !== "light" && value !== "dark") return { error: "Choose light or dark mode." };
          state.setTheme(value); return success(`Switched to ${value} mode.`);
        case "set_voice":
        case "rename_agent":
        case "set_greeting":
        case "set_instructions": {
          if (env.busy()) return { error: "End the playground recording or conversation before changing agent settings." };
          const next = { ...state.settings };
          if (command.action === "set_voice") {
            const voice = voices.find(voice => voice.name.toLowerCase() === value.toLowerCase() || voice.id === value);
            if (!voice) return { error: `Choose ${voices.map(voice => voice.name).join(", ")}.` };
            next.voice = voice.id;
            next.emotionalDelivery = { ...defaultEmotionalDelivery, ...next.emotionalDelivery, enabled: false };
          } else {
            const field = command.action === "rename_agent" ? "name" : command.action === "set_greeting" ? "greeting" : "prompt";
            const limit = field === "name" ? 60 : field === "greeting" ? 500 : 10000;
            if ((!value && field !== "greeting") || value.length > limit) return { error: `Use ${field === "greeting" ? "up to" : "1 to"} ${limit} characters.` };
            next[field] = value;
          }
          state.setSettings(next, true);
          return success("Agent preferences updated. Changes apply to your next session.");
        }
        case "scroll_page":
          if (!["up", "down", "top", "bottom"].includes(value)) return { error: "Choose up, down, top, or bottom." };
          env.scroll(value as "up" | "down" | "top" | "bottom"); return success(`Scrolled ${value}.`);
      }
    },
  };
}

export class WebsiteActionController {
  private seen = new Set<string>();
  private cancelled = new Set<string>();
  private disposed = false;
  constructor(private controls: WebsiteControls) {}
  dispose() { this.disposed = true; }
  cancel(functions: unknown) {
    if (!Array.isArray(functions)) return;
    for (const call of functions) if (call && typeof call.id === "string") this.cancelled.add(call.id);
  }
  async request(functions: unknown, send: (response: object) => void) {
    if (!Array.isArray(functions)) return;
    for (const call of functions) {
      if (this.disposed) return;
      if (!call || call.client_side !== true || typeof call.id !== "string" || !["control_website", "get_workspace_state"].includes(call.name) || this.seen.has(call.id) || this.cancelled.has(call.id)) continue;
      this.seen.add(call.id);
      let result: object;
      try {
        const args: unknown = typeof call.arguments === "string" ? JSON.parse(call.arguments) : call.arguments;
        result = call.name === "get_workspace_state" ? this.controls.getState() : isWebsiteCommand(args) ? await this.controls.execute(args) : { error: "Unsupported action or invalid arguments." };
      } catch { result = { error: "The website could not complete that action. Please try the on-screen control." }; }
      if (!this.disposed && !this.cancelled.has(call.id)) send({ type: "FunctionCallResponse", id: call.id, name: call.name, content: JSON.stringify(result) });
    }
  }
}

export function resolveWebsiteCommand(text: string): WebsiteCommand | undefined {
  const command = text.trim().replace(/[.!?]+$/, "").replace(/^(?:(?:please|can you|could you|i would like to|i want to)\s+)*/i, "").trim();
  const exact: Record<string, WebsiteCommand> = {
    "new session": { action: "new_session" }, "start a new session": { action: "new_session" }, "create a new session": { action: "new_session" },
    "switch to speech lab": { action: "set_mode", value: "lab" }, "switch to live agent": { action: "set_mode", value: "live" },
    "open my latest session": { action: "open_session", session_id: "latest" }, "open latest session": { action: "open_session", session_id: "latest" },
    "export the current transcript": { action: "export_session" }, "copy the current transcript": { action: "copy_transcript" },
    "export my latest session": { action: "export_session", session_id: "latest" }, "delete my latest session": { action: "request_delete_session", session_id: "latest" },
    "clear search": { action: "search_sessions", value: "" }, "cancel": { action: "cancel_dialog" }, "cancel deletion": { action: "cancel_dialog" },
    "show help": { action: "open_help" }, "open help": { action: "open_help" },
  };
  if (Object.hasOwn(exact, command.toLowerCase())) return exact[command.toLowerCase()];
  const patterns: [RegExp, (value: string) => WebsiteCommand][] = [
    [/^(?:search (?:history|sessions) for|find sessions about) (.+)$/i, value => ({ action: "search_sessions", value })],
    [/^(?:switch to|turn on|use) (dark|light) mode$/i, value => ({ action: "set_theme", value: value.toLowerCase() })],
    [/^(?:change|set) (?:the |my )?voice to (.+)$/i, value => ({ action: "set_voice", value })],
    [/^(?:name|rename) (?:my |the )?agent (.+)$/i, value => ({ action: "rename_agent", value })],
    [/^set (?:the )?greeting to (.*)$/i, value => ({ action: "set_greeting", value })],
    [/^set (?:the )?instructions to (.+)$/i, value => ({ action: "set_instructions", value })],
    [/^scroll (up|down|top|bottom)$/i, value => ({ action: "scroll_page", value: value.toLowerCase() })],
    [/^scroll to (?:the )?(top|bottom)$/i, value => ({ action: "scroll_page", value: value.toLowerCase() })],
  ];
  for (const [pattern, create] of patterns) { const match = command.match(pattern); if (match) return create(match[1]); }
}
