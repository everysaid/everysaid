import { Fragment, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate } from "@tanstack/react-router";
import { BookUser, ChevronDown, Film, Images, ListChecks, Monitor, Pause, Play, Plus, Radio, Settings2, Smartphone, Sparkles, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError, type PluginChat, type PluginInstance, type PluginManifest, type PluginQuestion, type SettingField } from "@/lib/api";
import { bytes, dateOnly, isoDay, number, relative } from "@/lib/format";
import { onEvent } from "@/lib/events";
import QRCode from "qrcode";
import { service } from "@/lib/services";
import { cn } from "@/lib/utils";
import { Button, Card, Dialog, Field, Input, Section, Segmented, Spinner, Switch } from "@/components/ui";
import { sourcesRoute } from "@/router";
import { PageHeader } from "@/components/PageHeader";
import { DateField } from "@/components/DateField";
import { caps } from "@/lib/caps";

const KINDS = [
  { kind: "source", icon: Smartphone },
  { kind: "library", icon: Images },
  { kind: "contacts", icon: BookUser },
  { kind: "analysis", icon: Sparkles },
  { kind: "gifs", icon: Film },
] as const;

export function SourcesPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const instances = useQuery({ queryKey: ["plugins", lang], queryFn: () => api.get<{ items: PluginInstance[] }>(`/api/plugins?lang=${lang}`), refetchInterval: 15000 });
  const catalog = useQuery({ queryKey: ["catalog", lang], queryFn: () => api.get<{ items: PluginManifest[] }>(`/api/plugins/catalog?lang=${lang}`), staleTime: Infinity });
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const tab = sourcesRoute.useSearch().tab ?? "source";
  const count = (kind: string) => instances.data?.items.filter((i) => i.kind === kind).length ?? 0;
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t("sources.title")} subtitle={t("sources.subtitle")}
        actions={<Button variant="primary" size="sm" onClick={() => setAdding(true)}><Plus className="size-4" />{t("sources.add")}</Button>} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-8 p-4 md:p-6">
          <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
            <Segmented value={tab} onChange={(v) => navigate({ to: "/sources", search: { tab: v === "source" ? undefined : v }, replace: true })}
              options={[...KINDS.map(({ kind, icon: Icon }) => ({ value: kind as string, label: (
                <span className="flex items-center gap-1.5 whitespace-nowrap"><Icon className="size-3.5" />{t(`sources.tab.${kind}`)}
                  {count(kind) > 0 && <span className="text-muted">{count(kind)}</span>}</span>) })),
                { value: "devices", label: <span className="flex items-center gap-1.5 whitespace-nowrap"><Smartphone className="size-3.5" />{t("sources.tab.devices")}</span> }]} />
          </div>
          {instances.isLoading ? <Spinner /> : KINDS.filter(({ kind }) => kind === tab).map(({ kind, icon: Icon }) => {
            const list = instances.data?.items.filter((i) => i.kind === kind) ?? [];
            return (
              <Section key={kind} title={<span className="flex items-center gap-2"><Icon className="size-4" />{t(`sources.${kind}`)}</span>}>
                {list.length === 0 ? (
                  <Card className="p-5 text-sm text-muted">{t("common.none")}</Card>
                ) : list.map((i) => <InstanceCard key={i.id} i={i} manifest={catalog.data?.items.find((m) => m.id === i.plugin)} />)}
              </Section>
            );
          })}
          {tab === "devices" && <Devices />}
        </div>
      </div>
      {catalog.data && <AddDialog open={adding} onOpenChange={setAdding} catalog={catalog.data.items} />}
    </div>
  );
}

function InstanceCard({ i, manifest }: { i: PluginInstance; manifest?: PluginManifest }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [log, setLog] = useState<string[]>(i.log);
  const [showLog, setShowLog] = useState(false);
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [watching, setWatching] = useState(false);
  useEffect(() => setLog(i.log), [i.log]);
  const [drawing, setDrawing] = useState(i.bar);    // the line a progress bar draws again and again, in place
  useEffect(() => setDrawing(i.bar), [i.bar]);
  useEffect(() => onEvent((e) => {
    if (e.type === "plugin_log" && e.instance === i.id) {
      setLog((l) => [...l.slice(-199), e.line]);
    }
    if (e.type === "plugin_progress" && e.instance === i.id) setDrawing(e.line);
    if (e.type === "plugin_qr" && e.instance === i.id) setLinkCode(e.code || null);
    if (e.type === "plugin" && e.instance === i.id && !e.running) setLinkCode(null);     // the link ended: linked, or given up
    if (e.type === "plugin" && e.instance === i.id && "running" in e) setStopping(e.running ? e.stopping ?? null : null);   // not the live connection's
    if (e.type === "plugin_ask" && e.instance === i.id) setQuestion(e.question ?? null);  // asked, or asked no more
  }), [i.id]);
  const [question, setQuestion] = useState<PluginQuestion | null>(i.asking ?? null);
  useEffect(() => setQuestion(i.asking ?? null), [i.asking]);
  const [linkCode, setLinkCode] = useState<string | null>(null);     // a device being linked: the code the phone scans
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    if (!linkCode) return setQr(null);
    let gone = false;
    QRCode.toDataURL(linkCode, { margin: 1, width: 240 }).then((u) => !gone && setQr(u));
    return () => { gone = true; };
  }, [linkCode]);
  const [stopping, setStopping] = useState(i.stopping);   // the user asked the run to stop: gently, or now
  useEffect(() => setStopping(i.stopping), [i.stopping]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["plugins"] });
  const run = useMutation({
    mutationFn: (b: { action?: string; given?: Record<string, string> }) => api.post(`/api/plugins/${i.id}/run`, b),
    onMutate: () => { setLog([]); setDrawing(""); setShowLog(true); },     // the panel shows this run; the earlier ones are in their files
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message),
  });
  const [asking, setAsking] = useState<string | undefined | null>(null);   // the action a run asks for, while it asks
  const start = (action?: string) => (i.asks.length ? setAsking(action) : run.mutate({ action }));
  const stop = useMutation({
    mutationFn: (now: boolean) => api.post(`/api/plugins/${i.id}/stop`, { now }),
    onError: (e: Error) => toast.error(e.message),
  });
  const live = useMutation({ mutationFn: (on: boolean) => api.post(`/api/plugins/${i.id}/live`, { on }), onSuccess: refresh, onError: (e: Error) => toast.error(e.message) });
  const patch = useMutation({ mutationFn: (b: Record<string, unknown>) => api.patch(`/api/plugins/${i.id}`, b), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api.del(`/api/plugins/${i.id}`), onSuccess: refresh });

  return (
    <Card className={cn("overflow-hidden", !i.enabled && "opacity-60")}>
      <div className="flex items-start gap-3 p-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{i.label}</span>
            <span className="text-xs text-muted">{i.name}</span>
            {i.is_default && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent">{t("sources.default")}</span>}
            {/* live: green only while the connection is up, where the source says whether it is */}
            {i.live && (i.connected === false
              ? <span data-live="down" className="flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400"><Radio className="size-3" />{t("sources.liveDown")}</span>
              : <span data-live="up" className="flex items-center gap-1 rounded-full bg-ok/15 px-2 py-0.5 text-[11px] font-medium text-ok"><Radio className="size-3" />{i.kind === "analysis" ? t("sources.analysisOn") : t("sources.liveBadge")}</span>)}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span className={cn("flex items-center gap-1", i.ready ? "text-ok" : "text-danger")}>
              <span className={cn("size-1.5 rounded-full", i.ready ? "bg-ok" : "bg-danger")} />{i.ready ? t("sources.ready") : i.ready_text}
            </span>
            <span data-last-run>
              {t("sources.lastRun")}: {i.running ? t("sources.now") : i.last_run ? relative(i.last_run) : t("sources.never")}
              {i.running ? <span className="text-accent"> · {t("sources.running")}</span> : i.last_run && i.last_status && (i.last_status === "ok"
                ? <span className="text-ok"> · {t("sources.succeeded")}</span>
                : i.last_status === "stopped" ? <span className="text-muted"> · {t("sources.stopped")}</span>
                : <span className="text-danger"> · {t("sources.failed")}: {i.last_status}</span>)}
            </span>
            {manifest?.services.map((s) => <span key={s} style={{ color: service(s).color }}>● {service(s).name}</span>)}
          </div>
          {qr && (
            <div data-link-code className="mt-3 flex flex-col items-start gap-2">
              <img src={qr} alt="QR" className="size-60 rounded-lg bg-white p-2" />
              <span className="text-xs text-muted">{t("sources.scanToLink")}</span>
            </div>
          )}
          {question && <QuestionForm key={question.key} instance={i.id} q={question} />}
          {i.info.length > 0 && (
            <dl data-info className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
              {i.info.map((f) => <Fragment key={f.label}><dt className="text-muted">{f.label}</dt><dd className="break-all font-mono">{f.value}</dd></Fragment>)}
            </dl>
          )}
        </div>
        <Switch checked={i.enabled} onChange={(v) => patch.mutate({ enabled: v })} label={t("sources.enabled")} />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line bg-panel-2/50 px-4 py-2.5">
        {i.kind !== "library" && manifest?.modes.includes("import") && (
          <Button size="sm" variant="primary" onClick={() => start(undefined)} loading={!!i.running || run.isPending} disabled={!i.enabled}>
            {!i.running && <Play className="size-3.5" />}{i.running ? (stopping ? t("sources.stopping") : t("sources.running")) : t("sources.run")}
          </Button>
        )}
        {/* a run going on: stopped gently first (at its next safe point), then, if it still goes on, at once */}
        {i.running && (stopping
          ? stopping === "gently" && (
            <Button size="sm" variant="danger" onClick={() => confirm(t("sources.stopNowConfirm")) && stop.mutate(true)} disabled={stop.isPending} data-stop-now>
              <Square className="size-3.5" />{t("sources.stopNow")}
            </Button>)
          : (
            <Button size="sm" variant="outline" onClick={() => stop.mutate(false)} disabled={stop.isPending} data-stop>
              <Square className="size-3.5" />{t("sources.stop")}
            </Button>))}
        {i.kind === "analysis" && (
          <Button size="sm" variant={i.live ? "outline" : "primary"} onClick={() => live.mutate(!i.live)} disabled={!i.enabled || !i.ready} data-analysis-toggle>
            {i.live ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}{i.live ? t("sources.analysisPause") : t("sources.analysisStart")}
          </Button>
        )}
        {manifest?.actions.filter((a) => !i.idle_actions?.includes(a.id)).map((a) => (
          <Button key={a.id} size="sm" variant="outline" onClick={() => (!a.confirm || confirm(a.confirm)) && start(a.id)} disabled={!!i.running || !i.enabled}>{a.label}</Button>
        ))}
        {i.live_capable && i.kind !== "analysis" && (
          <label className="flex items-center gap-2 px-2 text-sm">
            <Switch checked={i.live} onChange={(v) => live.mutate(v)} disabled={!i.enabled} /> {t("sources.live")}
          </label>
        )}
        {i.kind === "library" && !i.is_default && (
          <Button size="sm" variant="outline" onClick={() => patch.mutate({ is_default: true })}>{t("sources.makeDefault")}</Button>
        )}
        <div className="ml-auto flex gap-1">
          {manifest?.has_chats && (
            <Button size="sm" variant="ghost" onClick={() => setChoosing(true)}><ListChecks className="size-4" />{t("sources.chats")}</Button>
          )}
          {manifest?.has_screen && (
            <Button size="sm" variant="ghost" onClick={() => setWatching(true)} disabled={!i.enabled}><Monitor className="size-4" />{t("sources.screen")}</Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setShowLog(!showLog)}>
            {t("sources.log")}<ChevronDown className={cn("size-3.5 transition-transform", showLog && "rotate-180")} />
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)} aria-label={t("common.edit")}><Settings2 className="size-4" /></Button>
          <Button size="sm" variant="ghost" onClick={() => confirm(t("sources.removeConfirm")) && remove.mutate()} aria-label={t("sources.remove")}><Trash2 className="size-4" /></Button>
        </div>
      </div>
      {showLog && (
        <>
          {/* the last few lines, one after the other as they come, wrapped as in a terminal */}
          <pre data-log className="min-w-0 overflow-hidden whitespace-pre-wrap break-all border-t border-line bg-bg p-3 font-mono text-[11px] leading-relaxed text-muted">
            {log.length || drawing ? [...log.slice(drawing ? -4 : -5), ...(drawing ? [drawing] : [])].join("\n") : "—"}
            {/* while it runs, a bubble that keeps moving: alive, even when the script says nothing for a while */}
            {i.running && <span data-alive aria-hidden className="thinking mt-1.5 flex w-fit gap-1 rounded-full bg-bubble-in px-2 py-1.5"><i /><i /><i /></span>}
          </pre>
          <LogFiles instance={i.id} />
        </>
      )}
      {asking !== null && (
        <SecretsDialog title={t("sources.run")} hint={t("sources.askHint")} go={t("sources.run")} asks={i.asks} onCancel={() => setAsking(null)}
          onGo={(given) => { run.mutate({ action: asking, given }); setAsking(null); }} />
      )}
      {manifest && <SettingsDialog open={editing} onOpenChange={setEditing} manifest={manifest} instance={i} />}
      {choosing && <ChatsDialog instance={i} onClose={() => setChoosing(false)} />}
      {watching && <ScreenDialog instance={i} onClose={() => setWatching(false)} />}
    </Card>
  );
}

function SettingsForm({ fields, values, secrets, onChange, onSecret, existing }: {
  fields: SettingField[]; values: Record<string, unknown>; secrets: Record<string, string>;
  onChange: (k: string, v: unknown) => void; onSecret: (k: string, v: string) => void; existing?: boolean;
}) {
  const { t } = useTranslation();
  // an option that keeps a secret (a password in the keyring) asks for it as it is chosen
  const [keeping, setKeeping] = useState<{ field: string; option: string; key: string; label: string } | null>(null);
  return (
    <div className="space-y-4">
      {keeping && (
        <SecretsDialog title={keeping.label} hint={t("sources.keepHint")} go={t("common.done")} asks={[{ key: keeping.key, label: keeping.label }]}
          onCancel={() => setKeeping(null)}
          onGo={(given) => { onChange(keeping.field, keeping.option); onSecret(keeping.key, given[keeping.key]); setKeeping(null); }} />
      )}
      {fields.map((f) => (
        <Field key={f.key} label={f.label + (f.required ? " *" : "")} help={f.help}>
          {f.type === "bool" ? (
            <div><Switch checked={!!values[f.key]} onChange={(v) => onChange(f.key, v)} /></div>
          ) : f.type === "secret" ? (
            <Input type="password" name={`secret-${f.key}`} autoComplete="off" data-lpignore="true" data-1p-ignore="true"
              data-bwignore="true" data-form-type="other" value={secrets[f.key] ?? ""} placeholder={existing ? t("sources.secretSet") : ""}
              onChange={(e) => onSecret(f.key, e.target.value)} />
          ) : f.type === "select" ? (
            <select value={String(values[f.key] ?? "")} className="h-10 w-full rounded-xl border border-line bg-panel px-3 text-sm"
              onChange={(e) => {
                const keep = f.keeps?.[e.target.value];
                if (keep) setKeeping({ field: f.key, option: e.target.value, ...keep });
                else onChange(f.key, e.target.value);
              }} data-select={f.key}>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : (
            // a source's settings, not a person's details: browsers and password managers keep out
            <Input type={f.type === "number" ? "number" : f.type === "url" ? "url" : "text"} name={`setting-${f.key}`}
              autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
              value={String(values[f.key] ?? "")}
              onChange={(e) => onChange(f.key, f.type === "number" ? Number(e.target.value) : e.target.value)} />
          )}
        </Field>
      ))}
    </div>
  );
}

function SettingsDialog({ open, onOpenChange, manifest, instance }: { open: boolean; onOpenChange: (o: boolean) => void; manifest: PluginManifest; instance: PluginInstance }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [label, setLabel] = useState(instance.label);
  const [values, setValues] = useState<Record<string, unknown>>(instance.settings);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  useEffect(() => { if (open) { setLabel(instance.label); setValues(instance.settings); setSecrets({}); } }, [open, instance]);
  const save = useMutation({
    mutationFn: () => api.patch(`/api/plugins/${instance.id}`, { label, settings: values, secrets }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["plugins"] }); onOpenChange(false); toast.success(t("common.done")); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={manifest.name} description={manifest.description}>
      <div className="space-y-4">
        <Field label={t("sources.label")}><Input value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
        <SettingsForm fields={manifest.settings} values={values} secrets={secrets} existing
          onChange={(k, v) => setValues((s) => ({ ...s, [k]: v }))} onSecret={(k, v) => setSecrets((s) => ({ ...s, [k]: v }))} />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={() => save.mutate()} loading={save.isPending}>{t("common.save")}</Button>
        </div>
      </div>
    </Dialog>
  );
}

function AddDialog({ open, onOpenChange, catalog }: { open: boolean; onOpenChange: (o: boolean) => void; catalog: PluginManifest[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [chosen, setChosen] = useState<PluginManifest | null>(null);
  const [label, setLabel] = useState("");
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) setChosen(null);
  }, [open]);
  const pick = (m: PluginManifest) => {
    setChosen(m);
    setLabel(m.name);
    setValues(Object.fromEntries(m.settings.filter((s) => s.default != null && s.type !== "secret").map((s) => [s.key, s.default])));
    setSecrets({});
  };
  const add = useMutation({
    mutationFn: () => api.post("/api/plugins", { plugin: chosen!.id, label, settings: values, secrets }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["plugins"] });
      onOpenChange(false);
      toast.success(t("common.done"));
      navigate({ to: "/sources", search: { tab: chosen!.kind === "source" ? undefined : chosen!.kind }, replace: true });   // where it now is
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={chosen ? chosen.name : t("sources.addTitle")} description={chosen?.description} wide>
      {!chosen ? (
        <div className="space-y-5">
          {KINDS.map(({ kind, icon: Icon }) => (
            <div key={kind} className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted"><Icon className="size-3.5" />{caps(t(`sources.${kind}`))}</div>
              <div className="grid gap-2 sm:grid-cols-2">
                {catalog.filter((m) => m.kind === kind).map((m) => (
                  <button key={m.id} disabled={!m.available} onClick={() => pick(m)}
                    className="rounded-2xl border border-line p-3 text-left transition-colors hover:border-accent/50 hover:bg-panel-2 disabled:opacity-50">
                    <div className="font-medium">{m.name}</div>
                    <div className="mt-0.5 line-clamp-2 text-xs text-muted">{m.available ? m.description : t("sources.unavailable")}</div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {m.modes.includes("live") && <span className="rounded-full bg-ok/15 px-1.5 text-[10px] font-medium text-ok">{t("sources.liveBadge")}</span>}
                      {m.can_send && <span className="rounded-full bg-accent/15 px-1.5 text-[10px] font-medium text-accent">{t("sources.canSend")}</span>}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {chosen.needs.length > 0 && (
            <div className="rounded-2xl bg-panel-2 p-3 text-sm">
              <div className="mb-1 font-medium">{t("sources.needs")}</div>
              <ul className="list-inside list-disc text-muted">{chosen.needs.map((n) => <li key={n}>{n}</li>)}</ul>
            </div>
          )}
          <Field label={t("sources.label")}><Input value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
          <SettingsForm fields={chosen.settings} values={values} secrets={secrets}
            onChange={(k, v) => setValues((s) => ({ ...s, [k]: v }))} onSecret={(k, v) => setSecrets((s) => ({ ...s, [k]: v }))} />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setChosen(null)}>{t("common.back")}</Button>
            <Button variant="primary" onClick={() => add.mutate()} loading={add.isPending} disabled={!label.trim()}>{t("common.add")}</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Devices() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const devices = useQuery({ queryKey: ["devices"], queryFn: () => api.get<{ items: { id: number; name: string; kind: string | null; used_from: number | null; used_until: number | null }[] }>("/api/devices") });
  const set = useMutation({
    mutationFn: ({ id, ...b }: { id: number; used_from?: number | null; used_until?: number | null }) => api.patch(`/api/devices/${id}`, b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["devices"] }),
  });
  const parse = (v: string) => (v ? new Date(v + "T00:00:00").getTime() : null);
  if (!devices.data?.items.length) return null;
  return (
    <Section title={<span className="flex items-center gap-2"><Smartphone className="size-4" />{t("sources.devices")}</span>}>
      <Card className="divide-y divide-line">
        <p className="p-4 text-xs text-muted">{t("sources.devicesHint")}</p>
        {devices.data.items.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
            <span className="min-w-28 flex-1 font-medium">{d.name} <span className="text-xs font-normal text-muted">{d.kind}</span></span>
            <label className="flex items-center gap-1.5 text-muted">{t("sources.from")}
              <DateField value={d.used_from ? isoDay(d.used_from) : ""} onChange={(v) => set.mutate({ id: d.id, used_from: parse(v) })} /></label>
            <label className="flex items-center gap-1.5 text-muted">{t("sources.until")}
              <DateField value={d.used_until ? isoDay(d.used_until) : ""} onChange={(v) => set.mutate({ id: d.id, used_until: parse(v) })} /></label>
          </div>
        ))}
      </Card>
    </Section>
  );
}


/** What a source's run asks now (Telegram's login: the phone, the code just sent, the password),
 *  answered or given up; the run goes on with the answer, kept nowhere. */
function QuestionForm({ instance, q }: { instance: number; q: PluginQuestion }) {
  const { t } = useTranslation();
  const [value, setValue] = useState("");
  const send = useMutation({
    mutationFn: (giveUp: boolean) => api.post(`/api/plugins/${instance}/answer`, { key: q.key, value: giveUp ? "" : value, give_up: giveUp }),
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <form data-question className="mt-3 flex max-w-md flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (value) send.mutate(false); }}>
      <Field label={q.label}>
        <Input autoFocus type={q.secret ? "password" : "text"} autoComplete={q.secret ? "current-password" : "off"} value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <div className="flex gap-2">
        <Button size="sm" variant="primary" type="submit" disabled={!value} loading={send.isPending && !send.variables}>{t("sources.answer")}</Button>
        <Button size="sm" variant="ghost" type="button" onClick={() => send.mutate(true)}>{t("sources.giveUp")}</Button>
      </div>
    </form>
  );
}

/** The screen a source's program runs on out of sight: its picture, taken again a
 *  second after each arrives, and a click on it made there, in the picture's own pixels. */
function ScreenDialog({ instance, onClose }: { instance: PluginInstance; onClose: () => void }) {
  const { t } = useTranslation();
  const url = `/api/plugins/${instance.id}/screen`;
  const [tick, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!loaded) return;
    const next = setTimeout(() => { setLoaded(false); setTick((n) => n + 1); }, 1000);
    return () => clearTimeout(next);
  }, [loaded]);
  const click = (e: React.MouseEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    const r = img.getBoundingClientRect();
    const x = Math.round(((e.clientX - r.left) * img.naturalWidth) / r.width);
    const y = Math.round(((e.clientY - r.top) * img.naturalHeight) / r.height);
    api.post(`${url}/click`, { x, y }).then(() => { setLoaded(false); setTick((n) => n + 1); }, (err: Error) => toast.error(err.message));
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${instance.label}: ${t("sources.screen")}`} description={t("sources.screenHint")} className="sm:max-w-5xl">
      {error ? (
        <div className="flex flex-col items-start gap-3 p-5 text-sm">
          <span className="text-danger">{error}</span>
          <Button size="sm" variant="outline" onClick={() => { setError(null); setTick((n) => n + 1); }}>{t("common.retry")}</Button>
        </div>
      ) : (
        <div className="overflow-auto p-3">
          {/* the same element, its address changed: the picture shown stays until the next one has come */}
          <img data-screen src={`${url}?t=${tick}`} alt={t("sources.screen")} onClick={click}
            onLoad={() => setLoaded(true)}
            onError={() => api.get(url).catch((err: Error) => err instanceof ApiError ? setError(err.message) : setLoaded(true))}
            className="w-full cursor-pointer select-none rounded-lg border border-line" draggable={false} />
        </div>
      )}
    </Dialog>
  );
}

function ChatsDialog({ instance, onClose }: { instance: PluginInstance; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const chats = useQuery({ queryKey: ["plugin-chats", instance.id], queryFn: () => api.get<{ items: PluginChat[] }>(`/api/plugins/${instance.id}/chats`) });
  const [imp, setImp] = useState<Set<number>>(new Set());
  const [med, setMed] = useState<Set<number>>(new Set());
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  useEffect(() => {
    if (!chats.data) return;
    setImp(new Set(chats.data.items.filter((c) => c.import).map((c) => c.id)));
    setMed(new Set(chats.data.items.filter((c) => c.media).map((c) => c.id)));
  }, [chats.data]);
  const all = chats.data?.items ?? [];
  const shown = all.filter((c) => (!kind || c.kind === kind) && (!q || (c.title ?? "").toLowerCase().includes(q.toLowerCase())));
  const kinds = [...new Set(all.map((c) => c.kind))];
  const setMany = (which: "imp" | "med", on: boolean) => {
    const f = which === "imp" ? setImp : setMed;
    f((s) => {
      const n = new Set(s);
      shown.forEach((c) => (on ? n.add(c.id) : n.delete(c.id)));
      return n;
    });
  };
  const toggle = (which: "imp" | "med", id: number) => (which === "imp" ? setImp : setMed)((s) => {
    const n = new Set(s);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });
  const save = useMutation({
    mutationFn: () => api.put(`/api/plugins/${instance.id}/chats`, { skip: all.filter((c) => !imp.has(c.id)).map((c) => c.id), media: [...med] }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["plugins"] }); toast.success(t("common.done")); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${instance.label}: ${t("sources.chats")}`} description={t("sources.chatsHint")} wide>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("sources.filterChats")} className="h-9 max-w-56" />
          <select value={kind} onChange={(e) => setKind(e.target.value)} className="h-9 rounded-xl border border-line bg-panel px-2 text-sm">
            <option value="">{t("common.all")}</option>
            {kinds.map((k) => <option key={k}>{k}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 gap-y-1 text-sm">
          <span className="text-xs text-muted">{shown.length}</span>
          <span className="flex gap-1 text-xs"><b>{t("sources.importCol")}</b>
            <button className="text-accent" onClick={() => setMany("imp", true)}>{t("sources.selectAll")}</button>/
            <button className="text-accent" onClick={() => setMany("imp", false)}>{t("sources.selectNone")}</button></span>
          <span className="flex gap-1 text-xs"><b>{t("sources.mediaCol")}</b>
            <button className="text-accent" onClick={() => setMany("med", true)}>{t("sources.selectAll")}</button>/
            <button className="text-accent" onClick={() => setMany("med", false)}>{t("sources.selectNone")}</button></span>
          {chats.isLoading && <Spinner />}
          {shown.map((c) => (
            <div key={c.id} className="contents">
              <span className="min-w-0 truncate py-1.5">
                {c.title || c.id} <span className="text-xs text-muted">· {c.kind} · {number(c.messages)}{c.last ? ` · ${dateOnly(c.last)}` : ""}{c.archived ? ` · ${t("sources.archivedChat")}` : ""}</span>
              </span>
              <span className="justify-self-center"><Switch checked={imp.has(c.id)} onChange={() => toggle("imp", c.id)} /></span>
              <span className="justify-self-center"><Switch checked={med.has(c.id)} onChange={() => toggle("med", c.id)} /></span>
            </div>
          ))}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={() => save.mutate()} loading={save.isPending}>{t("common.save")}</Button>
        </div>
      </div>
    </Dialog>
  );
}

/** The instance's whole log files (one per run, one per day of a live connection), each opened whole. */
function LogFiles({ instance }: { instance: number }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  useEffect(() => onEvent((e) => {             // a run started or ended: its file is there
    if (e.type === "plugin" && e.instance === instance) qc.invalidateQueries({ queryKey: ["plugin-logs", instance] });
  }), [instance, qc]);
  const files = useQuery({
    queryKey: ["plugin-logs", instance],
    queryFn: () => api.get<{ items: { name: string; size: number; modified: number }[] }>(`/api/plugins/${instance}/logs`),
  });
  const [open, setOpen] = useState(false);
  if (!files.data?.items.length) return null;
  return (
    <div data-log-files className="border-t border-line px-3 py-2 text-xs">
      <button className="flex items-center gap-1 font-medium text-muted hover:text-fg" onClick={() => setOpen(!open)} aria-expanded={open}>
        {t("sources.logFiles")}<ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
      </button>
      {open && <ul className="mt-1 max-h-40 space-y-0.5 overflow-auto">
        {files.data.items.map((f) => (
          <li key={f.name}>
            <a className="font-mono text-accent hover:underline" href={`/api/plugins/${instance}/logs/${encodeURIComponent(f.name)}`} target="_blank" rel="noreferrer">
              {f.name}
            </a>
            <span className="ml-2 text-muted">{bytes(f.size)}</span>
          </li>
        ))}
      </ul>}
    </div>
  );
}

/** Secrets to type in: what a run needs (kept nowhere), or one an option keeps. */
function SecretsDialog({ title, hint, go, asks, onCancel, onGo }: {
  title: string; hint: string; go: string; asks: { key: string; label: string }[];
  onCancel: () => void; onGo: (given: Record<string, string>) => void;
}) {
  const { t } = useTranslation();
  const [given, setGiven] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()} title={title} description={hint}>
      <form data-asks autoComplete="off" className="space-y-4" onSubmit={(e) => { e.preventDefault(); setTried(true); if (asks.every((a) => given[a.key])) onGo(given); }}>
        {asks.map((a, n) => (
          <Field key={a.key} label={a.label} error={tried && !given[a.key] && t("sources.askEmpty")}>
            {/* not the sign-in password: told so to browsers and password managers, which would fill it in */}
            <Input type="password" name={`run-${a.key}`} id={`run-${a.key}`} autoComplete="off" data-lpignore="true"
              data-1p-ignore="true" data-bwignore="true" data-form-type="other" autoFocus={n === 0} value={given[a.key] ?? ""}
              onChange={(e) => setGiven((g) => ({ ...g, [a.key]: e.target.value }))} />
          </Field>
        ))}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>{t("common.cancel")}</Button>
          <Button type="submit" variant="primary">{go}</Button>
        </div>
      </form>
    </Dialog>
  );
}
