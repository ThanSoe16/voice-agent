"use client";

import { useEffect, useRef, useState } from "react";
import type { useVoiceAgent } from "../lib/use-voice-agent";
import { navigationPages, resolveNavigationCommand, type NavigationPage } from "../lib/voice-navigation";
import { Icon } from "./ui-icon";
import styles from "./voice-assistant.module.css";
import { resolveWebsiteCommand, websiteCommands, type WebsiteControls } from "../lib/website-actions";

type Props = {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  voice: ReturnType<typeof useVoiceAgent>;
  configured: boolean;
  ready: boolean;
  currentPage: string;
  navigationNotice: string;
  onNavigate: (page: NavigationPage) => void;
  onConfigure: () => void;
  onStart: () => void;
  controls: WebsiteControls;
};

export function VoiceAssistant({ open, onOpen, onClose, voice, configured, ready, currentPage, navigationNotice, onNavigate, onConfigure, onStart, controls }: Props) {
  const [command, setCommand] = useState("");
  const [feedback, setFeedback] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const connected = voice.status !== "idle";
  const latestMessages = voice.messages.slice(-6);

  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => { transcript.current?.scrollTo({ top: transcript.current.scrollHeight }); }, [voice.messages.length, open]);

  function close() { onClose(); launcher.current?.focus(); }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const content = command.trim();
    if (!content || submitting) return;
    const action = resolveWebsiteCommand(content);
    const page = resolveNavigationCommand(content);
    if (action) {
      setSubmitting(true);
      try {
        const result = await controls.execute(action);
        setFeedback(result.error || result.message || "Action completed.");
      } catch { setFeedback("The action could not be completed. Please try the on-screen control."); }
      finally { setSubmitting(false); }
    }
    else if (page) { onNavigate(page); setFeedback(""); }
    else if (/^(where am i|what page (?:am i on|is this))[?.!]*$/i.test(content)) setFeedback(`You are on ${currentPage}.`);
    else if (voice.sendText(content)) setFeedback("");
    else setFeedback("Choose an example from What can I say? below, or start voice to make a natural-language request.");
    setCommand("");
  }

  return <div className={styles.widget}>
    {open && <section className={styles.panel} role="dialog" aria-modal="false" aria-labelledby="voice-assistant-title" id="voice-assistant" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
      <header className={styles.header}>
        <span className={styles.avatar}><Icon name="wave" size={23} /></span>
        <div><h2 id="voice-assistant-title">Your voice assistant</h2><p>Navigate, search, and control your workspace.</p></div>
        <button className="icon-button" onClick={close} aria-label="Close voice assistant"><Icon name="close" size={19} /></button>
      </header>
      <div className={styles.body}>
        <span className={styles.location}><Icon name="grid" size={14} />You’re on {currentPage}</span>
        <div className={`${styles.orb} ${connected ? styles.active : ""}`} aria-hidden="true"><Icon name={voice.status === "connecting" ? "wave" : "mic"} size={31} /></div>
        <div className={styles.intro} aria-live="polite"><strong>{({ idle: "What would you like to do?", connecting: "Connecting your voice…", listening: "I’m listening.", thinking: "Let me help with that…", speaking: "Here’s what’s next." })[voice.status]}</strong><p>Try “search history for coffee” or “switch to dark mode”.</p></div>
        {!configured && <p className={styles.setup}>Try typing below, or <button onClick={onConfigure}>add a Deepgram API key</button> to use your voice.</p>}
        {voice.error && <p className={styles.error} role="alert">{voice.error}</p>}
        {voice.warning && <p className={styles.feedback} role="status">{voice.warning}</p>}
        <div className={styles.controls}>
          {connected && <button className="round-control" onClick={voice.toggleMute} disabled={voice.status === "connecting"} aria-label={voice.muted ? "Unmute assistant microphone" : "Mute assistant microphone"}><Icon name={voice.muted ? "muted" : "mic"} size={17} /></button>}
          <button className={`button ${connected ? "button-outline" : "button-purple"}`} disabled={!ready} onClick={connected ? voice.stop : configured ? onStart : onConfigure}><Icon name={connected ? "stop" : "mic"} size={17} />{connected ? "End voice" : configured ? "Start voice" : "Set up voice"}</button>
        </div>
        <p className={styles.privacy}>{connected ? voice.muted ? "Microphone muted · End voice to disconnect" : "Microphone active · End voice to disconnect" : "Microphone starts only when you choose Start voice."}</p>
        {latestMessages.length > 0 && <div className={styles.transcript} ref={transcript} role="log" aria-label="Assistant conversation" aria-live="polite">{latestMessages.map(message => <p key={message.id}><strong>{message.role === "user" ? "You" : "Assistant"}</strong>{message.content}</p>)}</div>}
        <div className={styles.destinations} aria-label="Try a destination">{navigationPages.map(page => <button key={page.id} onClick={() => { onNavigate(page); setFeedback(""); }}><Icon name={page.id === "playground" ? "wave" : page.id === "history" ? "history" : "settings"} size={14} />{page.label}</button>)}</div>
        <details className={styles.guide}><summary>What can I say? <span>{websiteCommands.length} actions</span></summary><p>Choose an example to put it in the message box, then send it. Deletions require confirmation on screen.</p><div>{websiteCommands.map(item => <button key={item.action} type="button" onClick={() => { setCommand(item.example); input.current?.focus(); }}>{item.example}<Icon name="chevron" size={13} /></button>)}</div></details>
        <p className={styles.feedback} role="status">{feedback || navigationNotice}</p>
      </div>
      <form className={styles.composer} onSubmit={submit}>
        <label className={styles.srOnly} htmlFor="assistant-command">Type a website command</label>
        <input ref={input} id="assistant-command" value={command} onChange={event => setCommand(event.target.value)} placeholder="Or type what you want to do…" maxLength={10000} autoComplete="off" />
        <button className="icon-button" type="submit" disabled={!command.trim() || submitting || !ready} aria-label="Send website command"><Icon name="send" size={18} /></button>
      </form>
    </section>}
    <button ref={launcher} className={styles.launcher} onClick={open ? close : onOpen} aria-expanded={open} aria-controls={open ? "voice-assistant" : undefined} aria-label={open ? "Close voice assistant" : "Open voice assistant"}><Icon name={open ? "close" : "wave"} size={22} /><span>{open ? "Close assistant" : "Ask Vocal"}</span>{!open && <span className={styles.launcherDot} />}</button>
  </div>;
}
