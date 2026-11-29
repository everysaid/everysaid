import { lazy, memo, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, CheckCheck, Clock, Copy, CornerUpLeft, EllipsisVertical, FileText, Forward, ImageOff, Link2, Loader2, MapPin, Megaphone, Mic, Pencil, Phone, Pin, PhoneIncoming, PhoneMissed, PhoneOutgoing, Play, Plus, Trash2, TriangleAlert, Video } from "lucide-react";
import { api, thumbUrl, type Attachment, type LinkPreview, type Local, type CallItem, type Mention, type MessageItem, type Receipts } from "@/lib/api";
import { bytes, duration, time } from "@/lib/format";
import { service } from "@/lib/services";
import { noticeLines, pollOf } from "@/lib/notice";
import { cn } from "@/lib/utils";
import { Avatar, Menu, MenuContent, MenuItem, MenuTrigger } from "./ui";
import { EmojiPicker } from "./EmojiPicker";
import { copyFile, copyText } from "@/lib/clip";
import { LOOK, parts as styledParts, type Style } from "@/lib/styles";
import { Sending } from "./Sending";
import type { DocumentKind } from "./DocumentViewer";
import type { AuthStatus } from "@/routes/Root";

const URL_RE = /(https?:\/\/[^\s<>"')\]]+)/g;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/g;      // direction marks around a name (Viber writes "\u202a@Name\u202c")

/** Text with its links made clickable (http and https only), the people it names shown by name
 * (a link to them), search matches marked, and its styles shown (bold, a link with its own words, a
 * spoiler hidden until tapped). */
export function RichText({ text, marks, mentions, styles }: { text: string; marks?: [string, boolean][]; mentions?: Mention[]; styles?: Style[] }) {
  if (marks?.length) {
    return <>{marks.map(([s, m], i) => (m ? <mark key={i} className="mark">{s}</mark> : <span key={i}>{s}</span>))}</>;
  }
  if (styles?.length) {
    return <>{styledParts(text, styles).map((p, i) => {
      const inner = <RichText text={p.text} mentions={mentions} />;
      if (!p.kinds.length) return <span key={i}>{inner}</span>;
      const look = cn(p.kinds.filter((k) => k !== "spoiler").map((k) => LOOK[k]));
      const shown = p.url && /^https?:\/\//i.test(p.url)
        ? <a key={i} data-k={p.kinds.join(" ")} href={p.url} target="_blank" rel="noopener noreferrer" title={p.url} className={look}>{p.text}</a>
        : <span key={i} data-k={p.kinds.join(" ")} className={look}>{inner}</span>;
      return p.kinds.includes("spoiler") ? <Spoiler key={i}>{shown}</Spoiler> : shown;
    })}</>;
  }
  const parts = text.split(URL_RE);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="break-all underline decoration-current/40 underline-offset-2 hover:decoration-current">
            {p}
          </a>
        ) : (
          <Named key={i} text={p} mentions={mentions} />
        ),
      )}
    </>
  );
}

/** Words hidden until tapped (a spoiler), then shown. */
function Spoiler({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span data-spoiler={open ? "open" : "closed"} onClick={(e) => { if (!open) { e.stopPropagation(); setOpen(true); } }}
      className={cn("rounded transition-colors", !open && "cursor-pointer bg-muted text-transparent [&_*]:text-transparent")}>
      {children}
    </span>
  );
}

/** The text cut at each mention's token (as the service writes it), the tokens at the odd places;
 *  null when it names no one. */
function mentionParts(text: string, mentions?: Mention[]): { text: string; mention?: Mention }[] | null {
  const known = (mentions ?? []).filter((m) => m.token && text.includes(m.token));
  if (!known.length) return null;
  const by = new Map(known.map((m) => [m.token!, m]));
  // each a whole: a name not inside a longer word (one name the start of another), a number not inside a longer one
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])(${[...by.keys()].sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}_])`, "u");
  return text.split(re).map((p, i) => ({ text: p, mention: i % 2 === 1 ? by.get(p) : undefined }));
}

function mentionLabel(bare: string, m: Mention, me: string) {
  const name = m.me ? m.name || me : m.name || bare.replace(/^@/, "");
  return bare.startsWith("@") ? `@${name}` : name;
}

/** How the user is said where someone mentions them with no name of theirs known: by the name they
 *  sign in with, else "me". */
export function useMeSaid() {
  const { t } = useTranslation();
  return useQueryClient().getQueryData<AuthStatus>(["auth"])?.user?.name || t("common.me");
}

/** A text with each mention said by name, as plain text (where a chat is listed). */
export function mentionsSaid(text: string, mentions: Mention[] | undefined, me: string) {
  return mentionParts(text, mentions)?.map((p) => (p.mention ? mentionLabel(p.text.replace(BIDI, ""), p.mention, me) : p.text)).join("") ?? text;
}

/** A piece of text with each mention's token (as the service writes it) said as the person's name. */
function Named({ text, mentions }: { text: string; mentions?: Mention[] }) {
  const me = useMeSaid();
  const parts = mentionParts(text, mentions);
  if (!parts) return <span>{text}</span>;
  return (
    <span>
      {parts.map((p, i) => {
        const m = i % 2 === 1 ? p.mention : undefined;
        if (!m) return p.text;
        const bare = p.text.replace(BIDI, "");
        const label = mentionLabel(bare, m, me);
        return m.person_id && !m.me ? (
          <Link key={i} to="/people/$personId" params={{ personId: String(m.person_id) }} data-mention className="mention" title={bare}>{label}</Link>
        ) : (
          <span key={i} data-mention className={cn("mention", m.me && "mention-me")} title={bare}>{label}</span>
        );
      })}
    </span>
  );
}

/** ✓ sent, ✓✓ delivered to all it went to, coloured when all read it; a button to who and when. */
function Ticks({ r, onInfo }: { r: Receipts; onInfo?: () => void }) {
  const { t } = useTranslation();
  const read = r.read >= r.to, delivered = r.delivered >= r.to;
  const label = read ? t("chat.readAll") : delivered ? t("chat.deliveredAll") : t("chat.sent");
  const Icon = delivered ? CheckCheck : Check;
  return (
    <button data-ticks={read ? "read" : delivered ? "delivered" : "sent"} onClick={onInfo} aria-label={`${label} · ${t("chat.messageInfo")}`}
      title={label} className="-my-1 rounded px-0.5 py-1 hover:bg-white/15">
      <Icon className={cn("size-3.5", read && "text-tick-read")} />
    </button>
  );
}

// LoopVideo is a GIF (sent as a short video without sound): played in place, silent, twice each time
// it comes into view, then left still; fetched only once it first comes into view.
function LoopVideo({ a, className }: { a: Attachment; className: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [seen, setSeen] = useState(false);
  const plays = useRef(0);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setSeen(true);
        plays.current = 0;
        v.currentTime = 0;
        v.play().catch(() => {});
      } else v.pause();
    });
    io.observe(v);
    return () => io.disconnect();
  }, []);
  const ended = () => {
    plays.current++;
    if (plays.current < 2) ref.current?.play().catch(() => {});
  };
  return (
    <video ref={ref} src={seen ? `/api/media/${a.sha256}/original` : undefined} poster={thumbUrl(a.sha256)}
      muted playsInline autoPlay preload="none" onEnded={ended} className={className} />
  );
}

const thumbSize = "block max-h-80 min-h-24 w-full min-w-40 max-w-72 object-cover";

// LocalThumb is the picture or video this device is sending, from the file itself: in the place of
// the server's, until it has it
export function LocalThumb({ l }: { l: Local }) {
  return (
    <div data-local className="relative mx-auto block w-fit max-w-full overflow-hidden rounded-xl bg-black/10">
      {l.video
        ? <video src={`${l.url}#t=0.1`} muted playsInline preload="metadata" className={thumbSize} />
        : <img src={l.url} alt="" decoding="async" className={thumbSize}
            onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")} />}
    </div>
  );
}

// Coming is the place of a file its source is still getting, until it comes (the chat is told then):
// a picture's place for a picture, a video or a sticker, a line for a voice message or a file
function Coming({ kind, out }: { kind: string; out: boolean }) {
  const { t } = useTranslation();
  const tint = out ? "bg-white/15" : "bg-accent/8";
  if (["image", "video", "sticker"].includes(kind)) {
    return (
      <div data-file-coming role="status" aria-label={t("chat.fileComing")} title={t("chat.fileComing")}
        className={cn("relative mx-auto grid place-items-center overflow-hidden rounded-xl", tint, kind === "sticker" ? "size-32" : "h-48 w-64 max-w-full")}>
        <span className="absolute inset-0 animate-pulse bg-black/5" />
        <Loader2 className="size-7 animate-spin opacity-60" />
      </div>
    );
  }
  return (
    <div data-file-coming role="status" aria-label={t("chat.fileComing")} title={t("chat.fileComing")}
      className={cn("my-1 flex w-56 max-w-full items-center gap-2 rounded-xl px-3 py-2 text-sm", tint)}>
      {kind === "voice" ? <Mic className="size-5 shrink-0 opacity-70" /> : <FileText className="size-5 shrink-0 opacity-70" />}
      <span className="min-w-0 flex-1 truncate opacity-70">{t(`kind.${kind}`, { defaultValue: kind })}</span>
      <Loader2 className="size-4 shrink-0 animate-spin opacity-60" />
    </div>
  );
}

export function Thumb({ a, onOpen, className, loop }: { a: Attachment; onOpen?: () => void; className?: string; loop?: boolean }) {
  const { t } = useTranslation();
  const isVideo = a.mime?.startsWith("video/");
  // a picture smaller than the place for one: at its own size, not blown up and cut
  const [small, setSmall] = useState(false);
  const size = small ? "block max-h-80 max-w-72" : thumbSize;
  if (a.available === "gone") {
    return (
      // a line, not a picture's place: nothing is there to see
      <div data-gone className="flex items-center gap-2 py-0.5 text-sm opacity-70">
        <ImageOff className="size-4 shrink-0" />{t("chat.gone")}
      </div>
    );
  }
  return (
    <button onClick={onOpen} className={cn("relative block overflow-hidden rounded-xl bg-black/10", small && "w-fit", className)} aria-label={isVideo ? t("kind.video") : t("kind.image")}>
      {isVideo && loop ? <LoopVideo a={a} className={size} /> : <img
        src={thumbUrl(a.sha256)}
        alt=""
        loading="lazy"
        decoding="async"
        className={size}
        onLoad={(e) => { const i = e.currentTarget; setSmall(i.naturalWidth < 160 || i.naturalHeight < 96); }}
        onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")}
      />}
      {isVideo && !loop && (
        <span className="absolute inset-0 grid place-items-center">
          <span className="grid size-12 place-items-center rounded-full bg-black/55 text-white backdrop-blur"><Play className="size-6 translate-x-0.5" /></span>
        </span>
      )}
    </button>
  );
}

function AttachmentView({ a, onOpen }: { a: Attachment; onOpen: (a: Attachment) => void }) {
  const { t } = useTranslation();
  const mime = a.mime ?? "";
  if (mime.startsWith("image/") || mime.startsWith("video/")) return <Thumb a={a} onOpen={() => onOpen(a)} />;
  if (mime.startsWith("audio/")) {
    return a.available === "gone" ? (
      <span className="text-xs opacity-70">{t("kind.voice")} · {t("chat.gone")}</span>
    ) : (
      <audio controls preload="none" src={`/api/media/${a.sha256}/original`} className="h-10 w-64 max-w-full" />
    );
  }
  return <FileView a={a} />;
}

const DocumentViewer = lazy(() => import("./DocumentViewer"));

/** Text shown as it is, and Markdown, by type and by extension. */
const textTypes: Record<string, DocumentKind> = { "text/plain": "text", "text/markdown": "markdown", "text/x-markdown": "markdown" };
const textExtensions: Record<string, DocumentKind> = { txt: "text", md: "markdown", markdown: "markdown" };

/** A file: opened in the document viewer when it can be shown (text, Markdown, a PDF, an office
 *  document where the server has a program for it), else downloaded. */
function FileView({ a }: { a: Attachment }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const shown = useQuery({
    queryKey: ["documents"],
    queryFn: () => api.get<{ types: string[]; extensions: string[] }>("/api/documents"),
    staleTime: Infinity,
  }).data;
  const mime = (a.mime ?? "").split(";")[0].trim();
  const ext = (a.name ?? "").toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  const unknown = !mime || mime === "application/octet-stream";
  const kind: DocumentKind | null = a.available === "gone" ? null
    : textTypes[mime] ?? (unknown ? textExtensions[ext] : undefined)
      ?? (shown && (shown.types.includes(mime) || (unknown && shown.extensions.includes(ext))) ? "pdf" : null);
  const viewable = kind != null;
  const body = (
    <>
      <FileText className="size-8 shrink-0 opacity-80" />
      <span className="min-w-0">
        <span className="block truncate font-medium">{a.name || mime || t("kind.file")}</span>
        <span className="text-xs opacity-70">{a.available === "gone" ? t("chat.gone") : bytes(a.size)}</span>
      </span>
    </>
  );
  const card = "flex items-center gap-3 rounded-xl bg-black/10 px-3 py-2 text-sm";
  if (!viewable) {
    return (
      <a href={a.available === "gone" ? undefined : `/api/media/${a.sha256}/original`} download={a.name ?? ""} className={card}>{body}</a>
    );
  }
  return (
    <>
      <button onClick={() => setOpen(true)} className={cn(card, "text-left")} data-document>{body}</button>
      {open && kind && <Suspense><DocumentViewer sha256={a.sha256} name={a.name ?? ""} kind={kind} onClose={() => setOpen(false)} /></Suspense>}
    </>
  );
}

export const SystemLine = memo(function SystemLine({ m }: { m: MessageItem }) {
  const { t } = useTranslation();
  const lines = m.notice ? noticeLines(m.notice, t) : [];
  return (
    <div className="flex justify-center px-4 py-1">
      <span className="max-w-[80%] rounded-2xl bg-panel/80 px-3 py-1 text-center text-xs text-muted shadow-sm backdrop-blur">
        {lines.length ? lines.map((l, i) => <span key={i} className="block">{l}{i === lines.length - 1 && <> · {time(m.ts)}</>}</span>)
          : <>{m.text || m.subtype || "—"} · {time(m.ts)}</>}
      </span>
    </div>
  );
});

/** A poll with how many chose each option. */
function PollView({ poll }: { poll: NonNullable<ReturnType<typeof pollOf>> }) {
  const { t } = useTranslation();
  const most = Math.max(1, ...poll.options.map((o) => o.votes ?? 0));
  return (
    <div className="min-w-48">
      <div className="font-medium">{poll.question}</div>
      {poll.multiple && <div className="text-xs opacity-70">{t("notice.multiple")}</div>}
      {poll.ended && <div className="text-xs opacity-70">{t("notice.ended")}</div>}
      {poll.voters != null && poll.voters > 0 && <div className="text-xs opacity-70">{t("notice.voters", { count: poll.voters })}</div>}
      <ul className="mt-1 space-y-1">
        {poll.options.map((o, i) => (
          <li key={i} className="text-sm">
            <div className="flex justify-between gap-3"><span>{o.text}</span>{o.votes != null && <span className="shrink-0 text-xs opacity-70">{t("notice.votes", { count: o.votes })}</span>}</div>
            {o.votes != null && <div className="mt-0.5 h-1 rounded-full bg-current/15"><div className="h-1 rounded-full bg-current/60" style={{ width: `${(o.votes / most) * 100}%` }} /></div>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export const CallLine = memo(function CallLine({ c }: { c: CallItem }) {
  const { t } = useTranslation();
  const missed = !c.outgoing && !c.answered;
  const Icon = c.video ? Video : missed ? PhoneMissed : c.outgoing ? PhoneOutgoing : c.answered ? PhoneIncoming : Phone;
  const label = c.detail && c.detail !== "missed" ? t(`call.${c.detail}`, { defaultValue: c.detail })
    : missed ? t("call.missed") : c.outgoing ? t("call.outgoing") : t("call.incoming");
  return (
    <div className="flex justify-center px-4 py-1.5">
      <span className={cn("inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3.5 py-1.5 text-xs shadow-sm",
        missed && "text-danger")}>
        <Icon className="size-4" />
        <span className="font-medium">{c.video ? t("call.video") + " · " : ""}{label}</span>
        {c.duration > 0 && <span className="text-muted">{duration(c.duration)}</span>}
        {c.attempts > 1 && <span className="text-muted">{t("call.times", { n: c.attempts })}</span>}
        <span className="text-muted">· {service(c.service).name} · {time(c.ts)}</span>
      </span>
    </div>
  );
});

export interface BubbleProps {
  m: MessageItem;
  group: boolean;            // a group chat: senders' names and avatars
  first: boolean;            // first of a run by the same sender
  last: boolean;             // last of a run
  above?: number;            // the run's message before this one, and after (ids): the far corners
  below?: number;            // round only where this bubble reaches out past theirs
  showService: boolean;      // the service changed: say it
  account?: string;          // which of the person's accounts on the service (more than one): said beside it
  highlight?: boolean;
  onOpen: (a: Attachment, m: MessageItem) => void;
  onJump: (id: number) => void;
  onReply?: (m: MessageItem) => void;    // where an answer to this message can be sent
  onInfo?: (m: MessageItem) => void;     // who got and read it (the user's own messages)
  // what can be done to it through its service now: a reaction ("" takes the user's back), an edit,
  // a deletion: for everyone (the user's own, while the service allows), else for the user alone; in
  // the user's notes, where no one else is, just a deletion
  react?: { quick: string[]; all: string[] | null; free: boolean; on: (m: MessageItem, emoji: string) => void };
  onEdit?: (m: MessageItem) => void;
  onDelete?: (m: MessageItem) => void;
  deleteFor?: DeleteFor;
  onForward?: (m: MessageItem) => void;  // sent on to other chats
  // one waiting to be sent (or refused): why (on its sign), and to send it again or let it go
  waiting?: { why: string | null; again?: () => void; discard: () => void };   // again: none where it cannot help
}

/** The actions of a message: its service's quick reactions, any other it takes, copy, edit,
 * forward, delete for everyone, answer. Opened by its button, or by a long press on a touch screen (open). */
// The menu's button when it is what the menu opens from; else the button alone.
function Trigger({ as, children }: { as: boolean; children: React.ReactElement }) {
  return as ? <MenuTrigger asChild>{children}</MenuTrigger> : children;
}

export type DeleteFor = "all" | "me" | "notes";
export const deleteLabel = { all: "chat.deleteForAll", me: "chat.deleteForMe", notes: "chat.deleteNote" } as const;

function Actions({ m, react, onReply, onEdit, onDelete, deleteFor, onForward, open, onOpenChange, at }: {
  m: MessageItem; react?: BubbleProps["react"]; onReply?: (m: MessageItem) => void; onEdit?: (m: MessageItem) => void;
  onDelete?: (m: MessageItem) => void; deleteFor?: DeleteFor; onForward?: (m: MessageItem) => void; open: boolean; onOpenChange: (o: boolean) => void;
  at?: { x: number; y: number; link?: string } | null;     // opened by a right click: where (in the bubble), the menu there; on a link, which
}) {
  const { t } = useTranslation();
  const [more, setMore] = useState(false);
  useEffect(() => { if (!open) setMore(false); }, [open]);
  const toComposer = useRef(false);      // an answer or an edit: the field keeps the focus, not this button
  const mine = m.reactions.find((r) => r.mine)?.emoji ?? null;
  const put = (e: string) => { onOpenChange(false); react?.on(m, e === mine ? "" : e); };
  const others = react && !react.free ? react.all ?? [] : [];      // any emoji: the picker instead
  const file = m.attachments.find((a) => a.available !== "gone");    // the first, to paste in a chat (any service's)
  const label = react ? t("chat.actions") : t("chat.messageActions");     // the reactions said where there are any
  const copy = (p: Promise<void>) => p.then(() => toast.success(t("common.copied")), () => toast.error(t("chat.actionFailed")));
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      {/* the menu opens from its button, or from where the right click was (as a context menu does: its
          corner there, turned up or left where it does not fit) */}
      {at && <MenuTrigger asChild><span aria-hidden className="pointer-events-none absolute size-0" style={{ left: at.x, top: at.y }} /></MenuTrigger>}
      <Trigger as={!at}>
        <button data-actions aria-label={label} title={label} onClick={at ? () => onOpenChange(false) : undefined}
          className={cn("absolute top-1/2 -translate-y-1/2 rounded-full p-1.5 text-fg/70 opacity-0 transition hover:bg-fg/12 hover:text-fg focus:opacity-100 group-hover/msg:opacity-100 data-[state=open]:bg-fg/12 data-[state=open]:opacity-100",
            // beside the bubble, at the middle of the bubble itself (not of its sender's name and reactions)
            m.outgoing ? "right-full mr-1.5" : "left-full ml-1.5")}>
          <EllipsisVertical className="size-4" strokeWidth={3} />
        </button>
      </Trigger>
      <MenuContent align={at || !m.outgoing ? "start" : "end"} className="w-72" sideOffset={at ? 2 : undefined}
        onCloseAutoFocus={(e) => { if (at || toComposer.current) { e.preventDefault(); toComposer.current = false; } }}>
        {react && (
          <div data-reactions className="flex items-center gap-0.5 px-1 pb-2 pt-1">
            {react.quick.slice(0, 6).map((e) => (
              <button key={e} data-react={e} onClick={() => put(e)} aria-label={`${t("chat.react")} ${e}`}
                className={cn("grid size-9 place-items-center rounded-full text-xl hover:bg-panel-2", e === mine && "bg-accent/15")}>{e}</button>
            ))}
            {others.length > 6 || react.free ? (
              <button data-more-reactions onClick={() => setMore((x) => !x)} aria-label={t("chat.moreReactions")} title={t("chat.moreReactions")}
                className="grid size-9 place-items-center rounded-full text-muted hover:bg-panel-2 hover:text-fg"><Plus className="size-5" /></button>
            ) : null}
          </div>
        )}
        {react && more && (
          <div data-reaction-picker className="border-t border-line">
            {react.free ? <EmojiPicker onPick={put} /> : (
              <div className="grid max-h-48 grid-cols-8 overflow-y-auto px-1 pb-1 pt-1.5">
                {others.slice(6).map((e) => (
                  <button key={e} onClick={() => put(e)} aria-label={`${t("chat.react")} ${e}`}
                    className={cn("grid size-8 place-items-center rounded-lg text-lg hover:bg-panel-2", e === mine && "bg-accent/15")}>{e}</button>
                ))}
              </div>
            )}
          </div>
        )}
        {/* the answer first, under the reactions: what is done most */}
        {onReply && <MenuItem icon={<CornerUpLeft className="size-4" />} onSelect={() => { toComposer.current = true; onReply(m); }}>{t("chat.reply")}</MenuItem>}
        {mine && react && <MenuItem onSelect={() => react.on(m, "")}><span className="w-5 text-center">{mine}</span>{t("chat.removeReaction")}</MenuItem>}
        {at?.link && <MenuItem icon={<Link2 className="size-4" />} onSelect={() => copy(copyText(at.link!))}>{t("chat.copyLink")}</MenuItem>}
        {m.text && <MenuItem icon={<Copy className="size-4" />} onSelect={() => copy(copyText(m.text!))}>{t("common.copy")}</MenuItem>}
        {file && <MenuItem icon={<Copy className="size-4" />} onSelect={() => copy(copyFile(file))}>{t("chat.copyFile")}</MenuItem>}
        {onForward && <MenuItem icon={<Forward className="size-4" />} onSelect={() => onForward(m)}>{t("chat.forward")}</MenuItem>}
        {onEdit && <MenuItem icon={<Pencil className="size-4" />} onSelect={() => { toComposer.current = true; onEdit(m); }}>{t("chat.edit")}</MenuItem>}
        {onDelete && <MenuItem danger icon={<Trash2 className="size-4" />} onSelect={() => onDelete(m)}>{t(deleteLabel[deleteFor ?? "all"])}</MenuItem>}
      </MenuContent>
    </Menu>
  );
}

// A text of emoji alone, up to three of them (how many; 0 otherwise): shown larger the fewer they
// are, as the services do; one alone without its bubble.
const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const EMOJI = /^(\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3)/u;
const TEXTY = /^[\u00A9\u00AE\u2000-\u21FF](?!\uFE0F)/u;      // ©, ®, ™, arrows: text, unless asked as emoji
const BIG = ["", "text-5xl leading-tight", "text-4xl leading-tight", "text-3xl leading-tight"];
function emojiOnly(text: string | null | undefined): number {
  const s = text?.trim();
  if (!s || s.length > 64) return 0;
  let n = 0;
  for (const { segment } of segments.segment(s)) {
    if (/^\s+$/.test(segment)) continue;
    if (!EMOJI.test(segment) || TEXTY.test(segment) || ++n > 3) return 0;
  }
  return n;
}

// The bubbles' widths (by message), for their neighbours' corners: measured once laid out, kept
// when a bubble leaves the view (it is soon back the same).
const widths = new Map<number, number>();
const REACH = 12;           // how far past its neighbour (px) a bubble must reach for a round corner
const widthWatchers = new Set<() => void>();
const watchWidths = (f: () => void) => { widthWatchers.add(f); return () => { widthWatchers.delete(f); }; };
function useWidth(id: number | undefined) {
  return useSyncExternalStore(watchWidths, () => (id === undefined ? 0 : widths.get(id) ?? 0));
}
function useMeasured(id: number) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = Math.round(el.offsetWidth);
      if (widths.get(id) === w) return;
      widths.set(id, w);
      widthWatchers.forEach((f) => f());
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [id]);
  return ref;
}

export const Bubble = memo(function Bubble({ m, group, first, last, above, below, showService, account, highlight, onOpen, onJump, onReply, onInfo, react, onEdit, onDelete, deleteFor, onForward, waiting }: BubbleProps) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState(false);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; link?: string } | null>(null);     // a right click's: where, in the bubble, and on which link
  // deleted for everyone: the notice, as the service shows it; what it was, on a tap
  const [reveal, setReveal] = useState(false);
  const hidden = m.deleted && !reveal;
  const hasActions = m.id > 0 && !m.deleted && !!(react || onEdit || onDelete || onForward || onReply || m.text || m.attachments.some((a) => a.available !== "gone"));
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);   // a long press opens the actions
  const unpress = () => { if (press.current) clearTimeout(press.current); press.current = null; };
  // a swipe to the right on a touch screen answers the message (as in the messaging apps)
  const [dx, setDx] = useState(0);
  const moved = useRef(0);              // as far as the finger went (the state may lag a frame behind)
  const start = useRef<{ x: number; y: number } | null>(null);
  const shift = (x: number) => { moved.current = x; setDx(x); };
  const swipe = onReply && m.id > 0 ? {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType !== "touch") return;
      start.current = { x: e.clientX, y: e.clientY };
      if (hasActions) press.current = setTimeout(() => { start.current = null; shift(0); setMenu(true); }, 500);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const s0 = start.current;
      if (!s0) return;
      const x = e.clientX - s0.x;
      if (Math.abs(x) > 8 || Math.abs(e.clientY - s0.y) > 8) unpress();
      if (Math.abs(e.clientY - s0.y) > 30 && x < 20) { start.current = null; shift(0); return; }   // a scroll, not a swipe
      shift(Math.max(0, Math.min(x, 90)));
    },
    onPointerUp: () => { unpress(); if (start.current && moved.current > 60) onReply(m); start.current = null; shift(0); },
    onPointerCancel: () => { unpress(); start.current = null; shift(0); },
  } : hasActions ? {
    onPointerDown: (e: React.PointerEvent) => { if (e.pointerType === "touch") press.current = setTimeout(() => setMenu(true), 500); },
    onPointerMove: unpress, onPointerUp: unpress, onPointerCancel: unpress,
  } : {};
  const actions = hasActions && (
    <Actions m={m} react={react} onReply={onReply} onEdit={onEdit} onDelete={onDelete} deleteFor={deleteFor} onForward={onForward} open={menu} at={menuAt}
      onOpenChange={(o) => { setMenu(o); if (!o) setMenuAt(null); }} />
  );
  const out = m.outgoing;
  const svc = service(m.service);
  const media = m.attachments.filter((a) => a.mime?.startsWith("image/") || a.mime?.startsWith("video/"));
  const others = m.attachments.filter((a) => !media.includes(a));
  // pictures alone: the time over them (not when none of them is there any more: a line of text then)
  const local = !media.length ? m.local : undefined;
  // its file still on its way: its place shown, in that of the kind's word
  const coming = !!m.file_coming && !m.attachments.length && !local && !m.deleted;
  const comingPicture = coming && ["image", "video", "sticker"].includes(m.kind);
  const onlyMedia = !(m.deleted && !reveal) && (media.some((a) => a.available !== "gone") || !!local || comingPicture) && !m.text && !others.length && !m.reply;
  const poll = pollOf(m.notice);
  const emoji = !m.deleted && !m.reply && !m.attachments.length && !local && !m.preview && !m.location && !poll ? emojiOnly(m.text) : 0;
  const bare = emoji === 1;
  const tail = last && !onlyMedia && !bare;     // the run's last says it is said, by its sender's side
  // the far side's corners round only where the bubble reaches out past its neighbour in the run,
  // by more than a few pixels (a round corner a hair out looks cut: both tight then)
  const bubbleRef = useMeasured(m.id);
  const width = useWidth(m.id), widthAbove = useWidth(above), widthBelow = useWidth(below);
  const tightTop = width > 0 && widthAbove > 0 && widthAbove >= width - REACH;
  const tightBottom = width > 0 && widthBelow > 0 && widthBelow >= width - REACH;
  const label = m.kind !== "text" && !m.attachments.length && !local && !coming && !m.text && !m.location ? t(`kind.${m.kind}`, { defaultValue: m.kind }) : null;
  return (
    <div id={`m${m.id}`} data-pending-item={m.outbox ? m.status ?? undefined : undefined} className={cn("group/msg flex gap-2 px-3 md:px-6", out ? "justify-end" : "justify-start", first ? "mt-2" : "mt-0.5")}>
      {group && !out && (
        <div className="w-8 shrink-0 self-end">{last && <Avatar name={m.sender || "?"} size={32} />}</div>
      )}
      <div {...swipe} style={dx ? { transform: `translateX(${dx}px)` } : undefined}
        className={cn("flex max-w-[min(78%,42rem)] touch-pan-y flex-col", out ? "items-end" : "items-start", !dx && "transition-transform")}>
        {group && !out && first && m.sender && (m.sender_id ? (
          // their own chat, to write to them alone (empty until then)
          <Link to="/chat/$chatId" params={{ chatId: `p${m.sender_id}` }} data-sender className="mb-0.5 ml-3 text-xs font-semibold hover:underline"
            style={{ color: nameColor(m.sender) }} title={m.sender_self_named ? t("people.selfNamed") : undefined}>{m.sender_self_named && "~ "}{m.sender}</Link>
        ) : (
          <span className="mb-0.5 ml-3 text-xs font-semibold" style={{ color: nameColor(m.sender) }}
            title={m.sender_self_named ? t("people.selfNamed") : undefined}>{m.sender_self_named && "~ "}{m.sender}</span>
        ))}
        <div ref={bubbleRef} data-emoji={emoji || undefined} data-bare={bare || undefined}
          // a right click: its menu, as the ⋮ beside it, on a link too (with the link to copy, one of the
          // web: not a file of the archive's, copied as a file); the browser's own on text selected in it (to copy that)
          onContextMenu={hasActions ? (e) => {
            const sel = window.getSelection();
            if (sel && !sel.isCollapsed && e.currentTarget.contains(sel.anchorNode)) return;
            e.preventDefault();
            const a = (e.target as HTMLElement).closest("a");
            const link = a?.href && a.origin !== location.origin ? a.href : undefined;
            // where the click was, from the bubble's inside (within its border)
            const el = e.currentTarget, r = el.getBoundingClientRect();
            setMenuAt({ x: e.clientX - r.left - el.clientLeft, y: e.clientY - r.top - el.clientTop, link });
            setMenu(true);
          } : undefined}
          className={cn(
            "relative rounded-bubble text-[15px] leading-snug",
            // its shadow the shape's, the tail's too (a box-shadow stopped where the tail begins)
            !bare && "[filter:drop-shadow(0_1px_1.5px_rgb(0_0_0/0.13))]",
            bare ? cn("flex flex-col", out ? "items-end" : "items-start") : out ? "bg-bubble-out text-bubble-out-fg" : "border border-line/60 bg-bubble-in",
            // a run of one sender's messages held together: the corners toward the next and the one
            // before, on the sender's side, tighter; the run's outer corners round (one alone: all)
            out ? [!first && "rounded-tr-md", !last && "rounded-br-md"] : [!first && "rounded-tl-md", !last && "rounded-bl-md"],
            tail && (out ? "rounded-br-none" : "rounded-bl-none"),     // the run's last: its corner the tail's
            out ? [tightTop && "rounded-tl-md", tightBottom && "rounded-bl-md"] : [tightTop && "rounded-tr-md", tightBottom && "rounded-br-md"],
            onlyMedia || bare ? "p-1" : "px-3 py-2",
            m.deleted && "italic opacity-70",
            highlight && "flash",
          )}
        >
          {tail && <Tail out={out} />}
          {actions}
          {hidden ? (
            <button data-deleted onClick={() => setReveal(true)} title={t("chat.showDeleted")}
              className="flex items-center gap-1.5 text-left opacity-80">
              <Trash2 className="size-3.5 shrink-0" />{t("chat.deleted")}
            </button>
          ) : <>
          {m.forwarded && (
            <div className="mb-1 flex items-center gap-1 text-xs opacity-70"><Forward className="size-3" />{m.forward_from ? t("chat.forwardedFrom", { name: m.forward_from }) : t("chat.forwarded")}</div>
          )}
          {m.broadcast && (
            <div className="mb-1 flex items-center gap-1 text-xs opacity-70"><Megaphone className="size-3" />{t("chat.broadcast")}</div>
          )}
          {["story_reply", "story_reaction", "story", "unsupported"].includes(m.notice?.code ?? "") && (
            <div className="mb-1 text-xs opacity-70">{noticeLines(m.notice!, t)[0]}</div>
          )}
          {m.reply && (
            <button
              onClick={() => onJump(m.reply!.id)}
              className={cn("mb-1.5 block w-full rounded-lg border-l-[3px] px-2 py-1 text-left text-xs",
                out ? "border-white/70 bg-white/15" : "border-accent bg-accent/8")}
            >
              <span className="flex items-center gap-1 font-semibold"><CornerUpLeft className="size-3" />{m.reply.outgoing ? t("common.me") : m.reply.sender || "…"}</span>
              <span className="line-clamp-2 opacity-80">{m.reply.text || t(`kind.${m.reply.kind}`, { defaultValue: m.reply.kind })}</span>
            </button>
          )}
          {!m.reply && m.reply_text && (
            <div className={cn("mb-1.5 rounded-lg border-l-[3px] px-2 py-1 text-xs opacity-80", out ? "border-white/70 bg-white/15" : "border-accent bg-accent/8")}>
              {m.reply_text}
            </div>
          )}
          {media.length > 0 && (
            // one picture: as wide as it is shown, centred under a caption wider than it
            <div className={cn("grid gap-1", media.length > 1 ? "grid-cols-2" : "mx-auto w-fit max-w-full")}>
              {media.map((a) => <Thumb key={a.sha256} a={a} loop={m.subtype === "gif"} onOpen={() => onOpen(a, m)} />)}
            </div>
          )}
          {local && <LocalThumb l={local} />}
          {coming && <Coming kind={m.kind} out={out} />}
          {others.map((a) => <div key={a.sha256} className="my-1"><AttachmentView a={a} onOpen={(x) => onOpen(x, m)} /></div>)}
          {m.location && (
            <a
              href={m.location.lat != null ? `https://www.openstreetmap.org/?mlat=${m.location.lat}&mlon=${m.location.lon}#map=16/${m.location.lat}/${m.location.lon}` : undefined}
              target="_blank" rel="noopener noreferrer"
              className={cn("my-1 flex items-center gap-2 rounded-xl px-3 py-2 text-sm", out ? "bg-white/15" : "bg-accent/8")}
            >
              <MapPin className="size-5 shrink-0" />
              <span>{m.location.place || t("kind.location")}{m.location.lat != null && <span className="block text-xs opacity-70">{m.location.lat.toFixed(4)}, {m.location.lon?.toFixed(4)}</span>}</span>
            </a>
          )}
          {poll && !m.deleted ? <PollView poll={poll} /> : (m.text || label || m.deleted) && (
            <div className={cn("whitespace-pre-wrap break-words [overflow-wrap:anywhere]", onlyMedia && "px-2 pb-1", BIG[emoji])}>
              {m.deleted && !m.text ? t("chat.deleted") : m.text ? <RichText text={m.text} marks={m.highlight} mentions={m.mentions} styles={m.styles} /> : <span className="opacity-70">{label}</span>}
            </div>
          )}
          {m.preview && !m.deleted && <PreviewCard p={m.preview} out={out} />}
          {m.deleted && <div className="mt-0.5 text-xs opacity-70">{t("chat.deleted")}</div>}
          </>}
          {!onlyMedia && <SendWhy status={m.status} waiting={waiting} />}
          <div className={cn("mt-0.5 flex items-center justify-end gap-1 text-[11px] leading-none", out ? "text-bubble-out-fg/70" : "text-muted", onlyMedia && "absolute bottom-2 right-2.5 rounded-full bg-black/45 px-1.5 py-1 text-white",
            bare && "rounded-full bg-panel/90 px-1.5 py-1 text-muted shadow-sm")}>
            {showService && <span className="flex items-center gap-1"><span className="size-1.5 rounded-full" style={{ background: svc.color }} />{svc.name}{account && ` · ${account}`} ·</span>}
            {m.pinned && <Pin className="size-3" aria-label={t("chat.pinned")} />}
            {m.edited && <span>{t("chat.edited")} ·</span>}
            {!onlyMedia && <SendState status={m.status} waiting={waiting} />}
            <span title={account ? `${svc.name} · ${account}` : svc.name}>{time(m.ts)}</span>
            {out && m.receipts && <Ticks r={m.receipts} onInfo={onInfo && (() => onInfo(m))} />}
          </div>
        </div>
        {m.reactions.length > 0 && !hidden && (
          // over the bubble's lower edge, at its start (the time is at its end); the bubble is
          // positioned, so this must be too, and above it
          <div className="relative z-10 -mt-2 mb-1 flex flex-wrap justify-start gap-1 self-stretch px-2.5">
            {groupReactions(m).map((r) => {
              // the user's own taken back with a tap, another's put as theirs, where the service takes it
              const tap = react && !m.deleted && m.id > 0 && (r.mine || react.free || react.all === null || react.all.includes(r.emoji)) && r.emoji !== "❔"
                ? () => react.on(m, r.mine ? "" : r.emoji) : undefined;
              const cls = cn("inline-flex items-center gap-0.5 rounded-full bg-panel px-1.5 py-1 text-[13px] leading-none shadow-sm ring-2 ring-bg",
                r.mine && "bg-accent/15", tap && "hover:bg-panel-2");
              const body = <>{r.emoji}{r.count > 1 && <span className="ml-0.5 text-muted">{r.count}</span>}</>;
              return tap ? (
                <button key={r.key} title={r.mine ? t("chat.removeReaction") : r.who} data-reaction data-mine={r.mine || undefined} onClick={tap} className={cls}>{body}</button>
              ) : (
                <span key={r.key} title={r.who} data-reaction className={cls}>{body}</span>
              );
            })}
          </div>
        )}
        {onlyMedia && m.status && ["sending", "queued", "waiting", "failed"].includes(m.status) && (
          // a picture alone: what becomes of it said under it (on it, beside the time, there is no room)
          <div data-status className="mt-0.5 flex rounded-full bg-panel/90 px-1.5 py-1 text-[11px] leading-none text-muted shadow-sm">
            <SendState status={m.status} waiting={waiting} />
          </div>
        )}
        {onlyMedia && <SendWhy status={m.status} waiting={waiting} className="max-w-xs rounded-lg bg-panel/90 px-2 py-1 text-muted shadow-sm" />}
      </div>
    </div>
  );
});

// What became of a message sent from here, beside its time: being sent, waiting, or not sent. One
// that waits or was refused has a sign (why, on it, and in words on the bubble: SendWhy) and the two things to do with it.
function SendState({ status, waiting }: { status: string | null; waiting?: BubbleProps["waiting"] }) {
  const { t } = useTranslation();
  if (status === "sending") return <span><Sending /> ·</span>;
  if (waiting && (status === "queued" || status === "waiting" || status === "failed")) {
    const why = waiting.why ?? t(status === "failed" ? "chat.sendFailed" : "chat.queued");
    return (
      <span className="flex items-center gap-1">
        <span data-send-warning title={why} aria-label={why} className={status === "failed" ? "text-danger" : "text-amber-400"}><TriangleAlert className="size-3.5" /></span>
        {waiting.again && <><button data-resend onClick={waiting.again} className="font-semibold underline underline-offset-2 hover:opacity-80">{t("chat.resend")}</button> ·</>}
        <button data-discard onClick={waiting.discard} className="underline underline-offset-2 hover:opacity-80">{t("chat.discard")}</button> ·
      </span>
    );
  }
  if (status === "queued" || status === "waiting") return <span className="flex items-center gap-1"><Clock className="size-3" />{t("chat.queued")} ·</span>;
  if (status === "failed") return <span className="text-danger">{t("chat.sendFailed")} ·</span>;
  return null;
}

// Why a message sent from here waits or was refused, where that is known: said in words on it.
function SendWhy({ status, waiting, className }: { status: string | null; waiting?: BubbleProps["waiting"]; className?: string }) {
  if (!waiting?.why || !(status === "queued" || status === "waiting" || status === "failed")) return null;
  return <div data-send-why className={cn("mt-1 text-xs", status === "failed" && !className && "font-medium", className)}>{waiting.why}</div>;
}

function groupReactions(m: MessageItem) {
  const out = new Map<string, { key: string; emoji: string; count: number; mine: boolean; who: string }>();
  for (const r of m.reactions) {
    const e = r.emoji || "❔";
    const x = out.get(e) ?? { key: e, emoji: e, count: 0, mine: false, who: "" };
    x.count += r.count;
    x.mine ||= r.mine;
    if (r.who) x.who = x.who ? `${x.who}, ${r.who}` : r.who;
    out.set(e, x);
  }
  return [...out.values()];
}

const NAME_COLORS = ["#e17055", "#00a884", "#6c5ce7", "#0984e3", "#d63031", "#e84393", "#00b894", "#fdcb6e", "#a29bfe", "#55efc4"];
function nameColor(name: string) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) | 0;
  return NAME_COLORS[Math.abs(h) % NAME_COLORS.length];
}

// A link's preview, as its service sent it: the site, the title, the description, and its picture
// across the card (a wide one) or beside the words (a small one); a picture that fails is left out.
// Its size is known, so the bubble keeps its place while it comes.
function PreviewCard({ p, out }: { p: LinkPreview; out: boolean }) {
  const [broken, setBroken] = useState(false);
  const img = p.image && !broken ? p.image : null;
  const wide = !!img && img.width >= 300 && img.width >= img.height;
  const picture = img && (
    <img src={`/api/previews/${img.sha256}`} alt="" loading="lazy" onError={() => setBroken(true)}
      width={img.width} height={img.height} style={wide ? { aspectRatio: `${img.width} / ${img.height}` } : undefined}
      className={wide ? "max-h-52 w-full object-cover" : "size-14 shrink-0 rounded-md object-cover"} />
  );
  const words = (
    <div className="min-w-0 flex-1 px-2 py-1.5">
      {p.site && <div className="truncate text-xs font-semibold opacity-80">{p.site}</div>}
      {p.title && <div className="line-clamp-2 text-sm font-semibold">{p.title}</div>}
      {p.description && <div className="line-clamp-3 text-xs opacity-80">{p.description}</div>}
    </div>
  );
  const cls = cn("mt-1.5 block w-full overflow-hidden rounded-lg border-l-[3px]", wide && "min-w-[min(18rem,60vw)]",
    out ? "border-white/70 bg-white/15" : "border-accent bg-accent/8");
  const body = wide ? <>{picture}{words}</> : <div className="flex items-center gap-1 pr-1.5">{words}{picture}</div>;
  // a link of the web only (what the sender put there may be anything, javascript: too)
  return p.url && /^https?:\/\//i.test(p.url) ? (
    <a data-preview href={p.url} target="_blank" rel="noopener noreferrer" className={cls}>{body}</a>
  ) : (
    <div data-preview className={cls}>{body}</div>
  );
}

// The tail of a run's last bubble, at its lower corner on the sender's side, as the bubble's own
// (its colour; the incoming one's border too); it covers the bubble's edge where they meet. The
// incoming one's placed from inside the bubble's border: 1px further out, its line on the border's.
function Tail({ out }: { out: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 9 13" className={cn("pointer-events-none absolute h-[13px] w-[9px]",
      out ? "-right-2 bottom-0 scale-x-[-1] text-bubble-out" : "-bottom-px -left-[9px] text-bubble-in")}>
      <path d="M9 0 C8 6 5 10 1 12 Q0 12.6 1 13 H9 Z" fill="currentColor" />
      {!out && <path d="M8.6 0 C7.6 6 4.6 9.6 1 11.6 Q-0.4 12.6 1 12.6 H9" fill="none" className="stroke-line/60" strokeWidth="1" />}
    </svg>
  );
}
