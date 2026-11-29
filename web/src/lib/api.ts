// The server's API. Every change carries X-Everysaid: 1 (the server refuses changes without it); every
// request says the interface's language (X-Lang), in which the server words a source's errors.
import i18n from "./i18n";
import type { Notice } from "./notice";
import type { Style } from "./styles";

export class ApiError extends Error {
  // final: trying again cannot help (the server says so)
  constructor(public status: number, message: string, public final = false) {
    super(message);
  }
}

/** A server's error in the user's language: its code (errors.*), a source's own words, or the reason. */
function explain(d: { code?: string; params?: Record<string, unknown>; text?: string } | unknown) {
  const e = (d ?? {}) as { code?: string; params?: Record<string, unknown>; text?: string };
  if (e.text) return e.text;
  if (!e.code) return i18n.t("errors.failed");               // e.g. a malformed request
  const said = i18n.t(`errors.${e.code}`, { ...e.params, defaultValue: e.code });
  return e.code === "failed" && e.params?.reason ? `${said}: ${e.params.reason}` : said;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: {
      "X-Lang": i18n.language,
      ...(method !== "GET" ? { "X-Everysaid": "1" } : {}),
      ...(body !== undefined && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
    },
    body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    let msg = r.statusText;
    let final = false;
    try {
      const j = await r.json();
      msg = typeof j.detail === "string" ? j.detail : explain(j.detail);
      final = j.detail?.final === true;
    } catch {
      /* not JSON */
    }
    if (r.status === 401) window.dispatchEvent(new Event("everysaid:logged-out"));
    throw new ApiError(r.status, msg, final);
  }
  return r.json() as Promise<T>;
}

export const api = {
  get: <T>(p: string) => call<T>("GET", p),
  post: <T>(p: string, b?: unknown) => call<T>("POST", p, b ?? {}),
  form: <T>(p: string, f: FormData) => call<T>("POST", p, f),       // with a file
  patch: <T>(p: string, b: unknown) => call<T>("PATCH", p, b),
  put: <T>(p: string, b: unknown) => call<T>("PUT", p, b),
  del: <T>(p: string) => call<T>("DELETE", p),
};

export function qs(params: Record<string, string | number | boolean | undefined | null>) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
}

/** A picture's or video's thumbnail. Served as immutable: `v` changes when the way they are made
 *  does, so that a browser does not keep showing the old ones. */
export const thumbUrl = (sha256: string) => `/api/media/${sha256}/thumb?v=2`;

// ---- types ----------------------------------------------------------------------------------------

export type ChatType = "person" | "group" | "conversation";

export interface LastItem {
  type: "message" | "call";
  ts: number;
  outgoing: boolean;
  kind?: string;
  text?: string;
  service: string;
  sender?: string | null;
  subtype?: string | null;
  deleted?: boolean;
  answered?: boolean;
  video?: boolean;
  detail?: string | null;
  notice?: Notice | null;
  mentions?: Mention[];
}

export interface ChatSummary {
  id: string;
  type: ChatType;
  title: string;
  person_id?: number | null;
  conversation_id?: number | null;
  services: string[];
  last_ts: number;
  last: LastItem | null;
  unread: number;
  pinned: boolean;
  muted: boolean;
  archived: boolean;
  avatar: string | null;     // a key of the person's or group's photo (it changes with it); null: initials
  sendable?: string[];       // asked for (sendable=1): the services it can be sent to now
}

export interface Handle {
  kind: string;
  value: string;
  service: string | null;
  label: string;
  address_id: number;
  account_label?: string | null;  // the user's own name for it (two accounts on one service told apart)
}

export interface Person {
  id: number;
  name: string;
  given_name: string | null;
  note: string | null;
  handles: Handle[];
  me: boolean;
  contact: { id: number; name: string; organization: string | null; gone: boolean } | null;   // gone: no longer in the address book
  contacts: { id: number; name: string }[];      // more than one contact lists their handles
  name_from: string;                             // user, contacts, <service>/<kind>, handle
  name_source: string | null;                    // where the user pinned it to come from
  self_named: boolean;                           // a name they chose themselves
  aka: { name: string; source: string; first_seen: number; last_seen: number; current: boolean }[];
  avatar: string | null;                          // a key of the photo shown (it changes with it); null: initials
  photo_source: string | null;                    // where the user pinned it to come from: contacts, a service, address:<id>, none
  photo_from: string | null;                      // where the photo shown comes from
  photo_choices: PhotoChoice[];                   // what it may be pinned to
  photo_history: PhotoSeen[];                     // every photo the services have shown, the latest first
  stats: { messages: number; calls: number; first: number | null; last: number | null; by_service: Record<string, number> };
  groups: { chat_id: string; title: string | null }[];
  labels?: PersonLabel[];                         // the user's, and the models' where the user shows them
  guess?: Guess | null;                           // a name found for someone without one
  analysed?: { at: number; messages: number } | null;     // when the local models read their chat
}

/** A choice of where a person's photo comes from: a source, or one handle of a source with several. */
export interface PhotoChoice {
  pin: string;
  source: string;
  address_id: number | null;
  label: string | null;
}

/** A photo a service showed for one of a person's handles. */
export interface PhotoSeen {
  source: string;
  address_id: number;
  label: string | null;
  sha: string;
  first_seen: number;       // Unix seconds
  last_seen: number;
  removed_at: number | null;
  current: boolean;         // the handle's latest
  available: boolean;       // its file is here
}

export type LabelKind = "tone" | "relation";

/** A label of the user's lists: one the app brings has a key (its words by key) until renamed. */
export interface Label {
  id: number;
  kind: LabelKind;
  key: string | null;
  name: string | null;
  meaning: string | null;               // what the models read; null: the app's own (default_meaning); "": never the models'
  default_meaning: string | null;
  sensitive: boolean;
  uses: { yes: number; suggested: number };
}

export interface PersonLabel {
  id: number;
  kind: LabelKind;
  key: string | null;
  name: string | null;
  sensitive: boolean;
  state: "yes" | "suggested";
  votes: number | null;
  models: number | null;
  evidence: string | null;
}

export interface Guess {
  name: string;
  how: "models" | "handle";
  votes: number | null;
  models: number | null;
  evidence: string | null;
}

export type StateField = "archived" | "muted" | "pinned" | "read_until";

export interface ChatDetail {
  id: string;
  type: ChatType;
  title: string;
  services: string[];
  sendable: string[];       // the services something can send to now
  replyable: string[];      // those where an answer to a given message can be sent
  mentionable: string[];    // those where people of a group can be named with @
  fileable: string[];       // those where a file can be sent
  styles?: Record<string, string[]>;   // the styles a text sent shows, by service (bold, italic, strike, code, spoiler)
  unsendable: Record<string, string>;   // those a source reaches but may not send to now: what it says is missing
  findable?: boolean;       // a person's chat that a source could look for on a service it has none of
  reach?: Record<string, "asking" | "found" | "none" | "failed">;   // what was asked lately, by service: found, a first message can go there
  reactions?: Record<string, string[] | null>;   // where a reaction can be put now: the emoji (null: any)
  free_reactions?: Record<string, boolean>;      // where any other emoji can be put too
  editable?: Record<string, number>;             // where the user's message can be edited: for how many seconds (0: always)
  deletable?: Record<string, number>;            // where it can be deleted for everyone: for how many seconds (0: always)
  deletable_for_me?: Record<string, boolean>;    // where any message can be deleted for the user alone
  last_service: string | null;   // where the chat was last active: the way to answer by default
  avatar?: string | null;        // a key of the person's or group's photo; null: initials
  person_id?: number | null;
  conversation_id?: number | null;
  conversations: number[];
  // each conversation where a message may go, the last active first: a person's with their handle on it
  // and the name it goes by, a group's (those merged into it) with its name
  // (handle: a number, an address or a username, never a service's bare id; label: the user's own name for it)
  accounts?: { conversation_id: number; service: string; address_id: number | null; name: string | null; handle: string | null; label?: string | null; last_ts: number | null }[];
  last_ts: number;
  unread_after: number;     // Unix ms: what came later is unread (read_until, or the `unread_since` setting)
  pinned: boolean;
  muted: boolean;
  archived: boolean;
  state_from: Partial<Record<StateField, string | null>>;                    // "user" or the service that decided
  state_reports: Partial<Record<StateField, { service: string; value: number | boolean }[]>>;
  state_user: Partial<Record<StateField, { value: number; set_at: number; always: number }>>;
  person?: Person;
  members?: Member[];
  groups?: { conversation_id: number; service: string; title: string | null; messages: number; first_ts: number | null; last_ts: number | null }[];   // a group: those it is made of
}

export interface Member {
  person_id: number | null;
  name: string | null;
  address_id: number;
  services: string[];       // the services of the group's conversations they are in
  conversations?: number[]; // those conversations
}

export interface Mention {
  token: string | null;     // how the text names them ("@306912345678", "@username", "@Name", a name)
  person_id: number | null;
  name: string | null;
  me: boolean;
}

/** Of one of the user's messages: how many it went to, and how many got, read and played it. */
export interface Receipts {
  to: number;
  delivered: number;
  read: number;
  played: number;
}

export interface Receipt {
  person_id: number | null;
  name: string | null;
  delivered_at: number | null;   // Unix ms; 0: so, but when is not known; null: not (yet)
  read_at: number | null;
  played_at: number | null;
}

export interface Attachment {
  sha256: string;
  mime: string | null;
  size: number;
  name?: string | null;     // the file's name as it was sent
  available: "local" | "library" | "gone";
}

/** A file of this device's (an object URL), shown in place of an attachment the server has not yet. */
export interface Local {
  url: string;
  video: boolean;
}

export interface Reaction {
  emoji: string | null;
  code: string | null;
  count: number;
  mine: boolean;
  who: string | null;
}

/** A link's preview, as its service sent it; its picture from /api/previews/{sha256}. */
export interface LinkPreview {
  url: string | null;
  site: string | null;
  title: string | null;
  description: string | null;
  image: { sha256: string; width: number; height: number } | null;
}

export interface MessageItem {
  type: "message";
  id: number;
  ts: number;
  cursor: string;
  service: string;
  conversation_id: number;
  outgoing: boolean;
  kind: string;
  subtype: string | null;
  text: string | null;
  sender_id: number | null;
  sender: string | null;
  sender_self_named?: boolean;  // a name they chose themselves (shown marked)
  reply_to: number | null;
  reply_text: string | null;
  reply?: { id: number; text: string; outgoing: boolean; sender: string | null; kind: string };
  edited: boolean;
  deleted: boolean;
  forwarded: boolean;
  forward_from?: string | null; // who it first came from, as the service names them
  broadcast?: boolean;          // through the sender's broadcast list, not to the user alone
  album?: string | null;        // the service's key of the files sent together
  pinned?: boolean;             // pinned in its chat now
  starred: boolean;
  status: string | null;
  keyed?: boolean;          // the service's own id is known: an answer to it can be sent
  location: { lat: number | null; lon: number | null; place: string | null } | null;
  preview?: LinkPreview | null;
  reactions: Reaction[];
  attachments: Attachment[];
  file_coming?: boolean;    // its file not in the archive yet, a source still getting it (shown as on its way)
  mentions?: Mention[];
  styles?: Style[];         // of its text: bold, a link... (in UTF-16 units, as the text counts)
  receipts?: Receipts | null;
  chat_id?: string;
  chat_title?: string;
  highlight?: [string, boolean][];
  loose?: boolean;          // a message being sent whose text the service may write otherwise (mentions, a file)
  above?: number;          // a message being sent: the newest message shown when it was written (it is one after it)
  local?: Local;            // the picture or video this device sent, shown until the server has its own
  outbox?: string;          // a message waiting to be sent: its id in the outbox (status: sending, waiting, queued, failed)
  notice?: Notice | null;   // what a notice (or the message's context) says, for noticeLines
}

export interface CallItem {
  type: "call";
  id: number;
  ts: number;
  cursor: string;
  service: string;
  outgoing: boolean;
  answered: boolean;
  duration: number;
  detail: string | null;
  video: boolean;
  attempts: number;
  with: string | null;
  chat_id?: string | null;
  chat_title?: string | null;
}

export type StreamItem = MessageItem | CallItem;

export interface StreamPage {
  items: StreamItem[];
  has_older: boolean;
  has_newer: boolean;
}

export interface MediaItem {
  sha256: string;
  mime: string | null;
  size: number;
  available: "local" | "library" | "gone";
  message_id: number;
  ts: number;
  chat_id: string | null;
  service: string;
  decision: "keep" | "remove" | "library" | null;
}

export interface SettingField {
  key: string;
  label: string;
  type: "text" | "path" | "url" | "number" | "bool" | "secret" | "select";
  required: boolean;
  default: unknown;
  help: string;
  options: { value: string; label: string }[];
  keeps: Record<string, { key: string; label: string }>;   // choosing that option asks for this secret, kept
}

export interface PluginManifest {
  id: string;
  name: string;
  kind: "source" | "library" | "contacts" | "analysis";
  services: string[];
  description: string;
  modes: string[];
  platforms: string[];
  available: boolean;
  needs: string[];
  settings: SettingField[];
  can_send: boolean;
  actions: { id: string; label: string; confirm?: string }[];  // confirm: asked before it runs
  has_chats: boolean;
  has_screen: boolean;     // its program runs on a screen of its own, shown on request
}

export interface PluginChat {
  id: number;
  kind: string;
  title: string | null;
  archived: boolean;
  messages: number;
  first: number;
  last: number;
  import: boolean;
  media: boolean;
}

/** A question a source's run asks while it goes on; a secret is not shown as it is typed. */
export interface PluginQuestion {
  key: string;
  label: string;
  secret: boolean;
}

export interface PluginInstance {
  id: number;
  plugin: string;
  kind: "source" | "library" | "contacts" | "analysis";
  label: string;
  settings: Record<string, unknown>;
  enabled: boolean;
  is_default: boolean;
  last_run: number | null;
  last_status: string | null;
  known: boolean;
  name: string;
  running: string | null;
  stopping: "gently" | "now" | null;   // the user asked the run to stop
  ready: boolean;
  ready_text: string;
  live_capable: boolean;
  live: boolean;
  connected: boolean | null;      // while live: whether the connection is up now (null: the source does not say)
  can_send: boolean;
  log: string[];
  bar: string;                    // a progress bar's line, drawn in place under the log
  asks: { key: string; label: string }[];      // typed in for each run, kept nowhere (a password)
  idle_actions?: string[];                     // actions with nothing to do now: not shown
  asking?: PluginQuestion | null;              // what a run asks now (a code just arrived)
  info: { label: string; value: string }[];    // a few facts for its card (where its backup is, of when)
}

export interface Stats {
  messages: number;
  calls: number;
  people: number;
  groups: number;
  by_service: Record<string, number>;
  calls_by_service: Record<string, number>;
  by_year: Record<string, number>;
  first: number | null;
  last: number | null;
  top_people: { chat_id: string; title: string; messages: number }[];
  top_groups: { chat_id: string; title: string; messages: number }[];
}

export interface Account {
  user: { id: number; name: string; archive: string; created_at: number };
  passkeys: { id: string; name: string | null; created_at: number; last_used: number | null }[];
  sessions: { id: string; created_at: number; last_seen: number; agent: string; ip: string; via: string; current: boolean }[];
  recovery_left: number;
  audit: { ts: number; event: string; detail: string | null }[];
  mcp_tokens?: { id: string; label: string | null; created_at: number; last_used: number | null }[];
  has_password: boolean;
}

/** Where people's names come from, most trusted first (the plugins' weights, or the user's order). */
export interface NameSources {
  order: { id: string; label: string; weight: number }[];
  default: { id: string; label: string; weight: number }[];
  custom: boolean;
}
