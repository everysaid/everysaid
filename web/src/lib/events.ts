import { useEffect, useState } from "react";
import { QueryClient } from "@tanstack/react-query";
import { flushUnsent } from "./outbox";
import type { PluginQuestion } from "./api";

export type LiveEvent =
  | { type: "hello" | "ping" | "changed" | "reconnected" }
  | { type: "new"; chats: Record<string, number>; calls: number; notify?: LiveNotification[] }
  | { type: "plugin"; instance: number; running?: string | null; stopping?: "gently" | "now"; live?: boolean }
  | { type: "plugin_log"; instance: number; line: string }
  | { type: "plugin_progress"; instance: number; line: string }     // a line drawn again (a progress bar)
  | { type: "plugin_qr"; instance: number; code: string }           // a code to link a device (WhatsApp, Signal): shown as a QR
  | { type: "plugin_ask"; instance: number; question?: PluginQuestion }  // what a run asks now; without one, it asks no more
  | { type: "alert"; title: string; body: string }                   // a plugin's warning, in the user's words
  | { type: "reach"; chat: string; service: string; state: string }   // a source's answer: whether a person is on its service
  | { type: "outbox"; chat: string };                                   // what of a chat waits to be sent changed

/** What a push would say, for the browsers without push (lib/push localNotify). */
export type LiveNotification = { title: string; body: string; chat: string; ts: number; tag: string };

type Listener = (e: LiveEvent) => void;
const listeners = new Set<Listener>();
let socket: WebSocket | null = null;
let connected = false;
const statusListeners = new Set<(c: boolean) => void>();

/** One WebSocket for the whole app, reconnecting with a growing pause; events refresh the queries. */
export function connectEvents(qc: QueryClient) {
  let pause = 1000;
  let stopped = false;
  let opened = false;
  const open = () => {
    if (stopped) return;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(`${proto}//${location.host}/api/events`);
    socket.onopen = () => {
      pause = 1000;
      if (opened) listeners.forEach((f) => f({ type: "reconnected" }));    // what came meanwhile was not said
      opened = true;
      flushUnsent();                    // what this device kept while the server could not be reached
      connected = true;
      statusListeners.forEach((f) => f(true));
    };
    socket.onmessage = (m) => {
      const e = JSON.parse(m.data) as LiveEvent;
      if (e.type === "new") {
        qc.invalidateQueries({ queryKey: ["chats"] });
        for (const id of Object.keys(e.chats)) qc.invalidateQueries({ queryKey: ["stream", id] });
        if (e.calls) qc.invalidateQueries({ queryKey: ["calls"] });
      } else if (e.type === "changed") {
        qc.invalidateQueries();
      } else if (e.type === "plugin") {
        qc.invalidateQueries({ queryKey: ["plugins"] });
      } else if (e.type === "reach") {
        qc.invalidateQueries({ queryKey: ["chat", e.chat] });
      } else if (e.type === "outbox") {
        qc.invalidateQueries({ queryKey: ["outbox", e.chat] });
      }
      listeners.forEach((f) => f(e));
    };
    socket.onclose = () => {
      connected = false;
      statusListeners.forEach((f) => f(false));
      if (!stopped) setTimeout(open, pause);
      pause = Math.min(pause * 2, 30000);
    };
  };
  open();
  // a page frozen or hidden (a browser's background tab, an app as Ferdium that sets its services to
  // sleep) may have missed what was said meanwhile: as after a lost connection, once it is back
  const back = () => {
    if (document.visibilityState !== "visible") return;
    listeners.forEach((f) => f({ type: "reconnected" }));
    qc.invalidateQueries({ queryKey: ["outbox"] });
    qc.invalidateQueries({ queryKey: ["chats"] });
  };
  document.addEventListener("visibilitychange", back);
  document.addEventListener("resume", back);
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", back);
    document.removeEventListener("resume", back);
    socket?.close();
  };
}

export function onEvent(f: Listener) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

export function useConnected() {
  const [c, setC] = useState(connected);
  useEffect(() => {
    statusListeners.add(setC);
    return () => {
      statusListeners.delete(setC);
    };
  }, []);
  return c;
}
