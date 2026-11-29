export const navigationPages = [
  { id: "playground", label: "Playground", href: "/", description: "Test speech and talk to your live agent." },
  { id: "history", label: "Session history", href: "/history", description: "Review saved conversations and transcripts." },
  { id: "settings", label: "Agent settings", href: "/settings", description: "Configure your API key, voice, and agent instructions." },
] as const;
export type NavigationPage = typeof navigationPages[number];
export type NavigationActions = { navigate: (page: NavigationPage) => void; currentPath: () => string };

export const navigationPrompt = `\n\nWORKSPACE NAVIGATION\nYou can help the user navigate this application. Available pages: ${navigationPages.map(page => `${page.id}: ${page.description}`).join(" ")} Use navigate_to_page only when the user asks to open or go to one of these pages. Ask which page if the destination is ambiguous. For questions about the user's current location, use get_current_page. Never invent pages or URLs, and do not claim to have navigated until the tool succeeds. Perform only actions supported by your registered tools. Never delete a session without on-screen confirmation. After navigation, briefly explain what the user can do on that page. Tool results are metadata; do not read their JSON aloud.`;

export const navigationFunctions = [
  { name: "navigate_to_page", description: "Open a supported page in the current workspace when the user asks to go there.", defer_until_eot: true,
    parameters: { type: "object", properties: { page: { type: "string", enum: navigationPages.map(page => page.id) } }, required: ["page"], additionalProperties: false } },
  { name: "get_current_page", description: "Find which page the user is currently viewing and what they can do there.",
    parameters: { type: "object", properties: {}, additionalProperties: false } },
];

// Text mode makes the navigation flow testable before connecting a microphone.
export function resolveNavigationCommand(command: string): NavigationPage | undefined {
  const normalized = command.toLowerCase().replace(/[.!?,]/g, "").trim();
  const destination = normalized
    .replace(/^(?:(?:please|can you|could you|i would like to|i want to|i'd like to)\s+)*/, "")
    .replace(/^(?:take me to|bring me to|navigate to|go to|open|show me|show)\s+/, "")
    .replace(/^(?:the|my)\s+/, "").replace(/\s+(?:page(?:\s+please)?|please)$/, "").trim();
  if (["home", "playground", "speech lab", "voice playground"].includes(destination)) return navigationPages[0];
  if (["history", "session history", "sessions", "saved conversations", "conversations"].includes(destination)) return navigationPages[1];
  if (["settings", "agent settings", "voice settings", "api key"].includes(destination)) return navigationPages[2];
}

export class NavigationController {
  private seen = new Set<string>();
  constructor(private actions: NavigationActions) {}
  request(functions: unknown, send: (response: object) => void) {
    if (!Array.isArray(functions)) return;
    for (const call of functions) {
      if (!call || call.client_side !== true || typeof call.id !== "string" || !["navigate_to_page", "get_current_page"].includes(call.name) || this.seen.has(call.id)) continue;
      this.seen.add(call.id);
      let result: object;
      let destination: NavigationPage | undefined;
      try {
        const args = typeof call.arguments === "string" ? JSON.parse(call.arguments) : call.arguments;
        if (call.name === "get_current_page") {
          const current = navigationPages.find(page => page.href === this.actions.currentPath());
          result = current ? { success: true, ...current } : { error: "The current page is not in the navigation list." };
        } else {
          destination = navigationPages.find(page => page.id === args?.page);
          result = destination ? { success: true, ...destination } : { error: "Choose playground, history, or settings." };
        }
      } catch { result = { error: "Invalid page arguments. Choose playground, history, or settings." }; }
      // Acknowledge the tool before the route update. The shared layout keeps
      // the connection and playback alive throughout client-side navigation.
      send({ type: "FunctionCallResponse", id: call.id, name: call.name, content: JSON.stringify(result) });
      if (destination) this.actions.navigate(destination);
    }
  }
}
