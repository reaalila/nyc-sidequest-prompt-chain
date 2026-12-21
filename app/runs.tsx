"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, LoaderCircle, Play, Search } from "lucide-react";
import type { WorkspaceData } from "@/lib/drafts";
import type { Attempt, Detail, History, Itinerary } from "@/lib/execution";
import { readHistory, readRun, runNext, startRun } from "./run-actions";

const date = (value: string) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : "Date unavailable";
const money = (n: number) => Number.isFinite(n) ? "$" + n.toFixed(2) : "—";
const network = "Connection lost. Check Generated Media before starting another run.";

function StatusBadge({ status }: { status: string }) {
  return <span className="badge" data-status={status}>{status === "Succeeded" ? "Completed" : status}</span>;
}

function Guide({ guide }: { guide: Itinerary }) {
  return <article className="panel guide">
    <h2 className="text-xl font-bold tracking-tight">{guide.title || "Untitled itinerary"}</h2>
    <p className="mt-1 leading-relaxed text-muted">{guide.description}</p>
    <dl className="guide-summary">
      <div><dt>Estimated cost</dt><dd>{money(guide.totalCost)}</dd></div>
      <div><dt>Total duration (including walks)</dt><dd>{guide.totalMinutes ?? "—"} min</dd></div>
      <div><dt>Stops</dt><dd>{guide.stops.length}</dd></div>
    </dl>
    <ol>{guide.stops.map((s, i) => <li className="mt-5 flex items-start gap-4 border-t border-foreground/15 pt-4" key={i}>
      <span className="number">{i+1}</span>
      <div>
        {i > 0 && <p className="mb-1 text-sm text-muted">{s.walk} min walk from previous stop</p>}
        <h3 className="font-bold">{s.destination} · {s.neighborhood}</h3>
        <p className="my-1">{s.activity}</p>
        <p className="text-sm font-semibold">{money(s.cost)} · {s.minutes ?? "—"} min</p>
      </div>
    </li>)}</ol>
  </article>;
}

function formatResponse(value: string) {
  const source = value.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, "$1");
  if (!source.startsWith("{") && !source.startsWith("[")) return value;
  try { return JSON.stringify(JSON.parse(source), null, 2); }
  catch { return value; }
}

function TextBlock({ label, value, raw = false }: { label: string; value?: string; raw?: boolean }) {
  const display = useMemo(() => raw && value ? formatResponse(value) : value, [raw, value]);
  return <div className="text-block">
    <h3 className="font-semibold">{label}</h3>
    <pre className={raw ? "raw" : undefined}>{display || "None recorded"}</pre>
  </div>;
}

function Trace({ steps, attempts, active, stopped, history, preview }: {
  steps: { name: string; provider_key: string; model_identifier: string; temperature: number | null }[];
  attempts: Attempt[]; active?: number; stopped?: boolean; history?: boolean; preview?: boolean;
}) {
  return <section className="panel trace">
    <h2>Execution timeline</h2>
    <ol>{steps.map((s, i) => {
      const a = attempts[i];
      const status = a ? (a.error ? "Failed" : "Succeeded") : active === i ? "Running"
        : stopped ? "Not run" : history ? "No attempt" : "Waiting";
      const heading = <><span className="number">{i+1}</span>
        <span className="step-info">
          <strong>{s.name || "Unnamed step"}</strong>
          <small>{s.provider_key} · {s.model_identifier} · Temperature {s.temperature ?? "default"}</small>
          <small>Request{i ? ` + step ${i} output` : ""}</small>
        </span>
        {!preview && <span className="trace-state">
          {status === "Succeeded" && active === undefined
            ? <span className="sr-only">Completed</span> : <StatusBadge status={status} />}
          {Number.isFinite(a?.ms) && <small>{a.ms} ms</small>}</span>}</>;
      return <li key={i}>{a ? <details>
        <summary>{heading}<ChevronRight size={16}/></summary>
        {a.error && <p className="danger">{a.error}</p>}
        <TextBlock label="System prompt" value={a.system} />
        <TextBlock label="Resolved user prompt" value={a.user} />
        <TextBlock label="Raw response" value={a.response} raw />
      </details> : <div>{heading}</div>}</li>;
    })}</ol>
  </section>;
}

export function Runner({ drafts, models, issues, running, setRunning, dirty, id, setId }: WorkspaceData & {
  issues: Record<string,string | null>; running: boolean; setRunning: (value: boolean) => void; dirty: boolean;
  id: string; setId: (value: string) => void;
}) {
  const [position, setPosition] = useState<number>();
  const [request, setRequest] = useState("");
  const [error, setError] = useState("");
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [guide, setGuide] = useState<Itinerary | null>(null);
  const [outputKey, setOutputKey] = useState("");
  const lock = useRef(false);
  const draft = drafts.find(d => d.id === id) ?? drafts[0];
  if (!draft) return <p className="panel">Save a prompt chain before running it.</p>;
  const key = draft.id + "/" + draft.revision;
  const steps = draft.steps.map(s => {
    const m = models.find(model => model.id === s.model_id);
    return { ...s, provider_key: m?.provider ?? "No provider", model_identifier: m?.identifier ?? "No model" };
  });
  const issue = dirty ? "Save or discard edits in Prompt Chains before running."
    : steps.length < 2 || steps.some(s => !s.name.trim() || !s.user_template.trim() || !s.model_id)
      ? "Complete at least two steps. Each needs a name, model and user prompt."
      : steps.map((s, i) => {
          const reason = issues[s.model_id!] || (s.provider_key === "No provider" && "Model unavailable.");
          return reason && `Step ${i+1} (${s.model_identifier}) · ${reason}`;
        }).find(Boolean);
  const showing = outputKey === key;
  async function run() {
    if (!draft.id || issue || lock.current || !request.trim()) return;
    lock.current = true;
    setRunning(true);
    setId(draft.id);
    setOutputKey(key);
    setAttempts([]);
    setGuide(null);
    setError("");
    try {
      const started = await startRun(draft.id, draft.revision, request, crypto.randomUUID());
      if (!started.id) return setError(started.error ?? network);
      for (let n = 1; n <= steps.length; n++) {
        setPosition(n);
        const { attempt, result, error } = await runNext(started.id, n);
        if (attempt) setAttempts(old => [...old, attempt]);
        if (error) return setError(error);
        if (result) { setGuide(result); break; }
      }
    } catch { setError(network); }
    finally { lock.current = false; setRunning(false); setPosition(undefined); }
  }
  return <div className="run-grid">
    <section className="panel playground grid gap-4">
      <h2>Test request</h2>
      <label>Saved prompt chain
        <select autoComplete="off" disabled={running} value={draft.id!} onChange={e => { setId(e.target.value); setOutputKey(""); }}>
          {drafts.map(d => <option key={d.id} value={d.id!}>{d.name} · v{d.revision}</option>)}
        </select>
      </label>
      <div>
        <div className="flex items-center justify-between">
          <label htmlFor="itinerary-request">Itinerary request</label>
          {request && <button type="button" className="link" disabled={running} onClick={() => setRequest("")}>Clear</button>}
        </div>
        <textarea id="itinerary-request" autoComplete="off" placeholder="Tell us about your interests, budget, starting point and available time." rows={6}
          maxLength={6000} disabled={running} value={request} onChange={e => { setRequest(e.target.value); setOutputKey(""); }} />
      </div>
      <button className="primary" disabled={running || !!issue || !request.trim()} onClick={run}>
        {running ? <><LoaderCircle className="animate-spin" /> Running…</> : <><Play /> Run Chain</>}
      </button>
      {issue && <p className="text-sm text-muted">{issue}</p>}
      {running && <div role="status">{position ? `Step ${position} of ${steps.length}` : "Starting run…"}
        <progress className="block w-full" value={attempts.length} max={steps.length} /></div>}
      {showing && error && <p className="danger" role="alert">{error}</p>}
    </section>
    <div className="grid min-w-0 gap-4">
      {showing && guide && <Guide guide={guide} />}
      <Trace steps={steps} preview={!showing} attempts={showing ? attempts : []} active={position ? position - 1 : undefined} stopped={showing && !!error} />
    </div>
  </div>;
}

function RunDetails({ row, close }: { row: History["runs"][number]; close: () => void }) {
  const id = row.id;
  const [data, setData] = useState<Detail>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    readRun(id).then(r => { if (live) { setData(r.detail); setError(r.error ?? ""); } })
      .catch(() => { if (live) setError(network); });
    return () => { live = false; };
  }, [id]);
  return <>
    <button className="mb-3" onClick={close}><ArrowLeft /> Back to media</button>
    {error ? <p role="alert">{error}</p> : !data ? <p role="status">Loading run…</p> :
      <div className="run-grid">
        <section className="panel request-card">
          <div className="flex items-start justify-between gap-3">
            <h2 className="font-bold">{data.snapshot.name} · v{data.snapshot.revision}</h2>
            <StatusBadge status={data.itinerary ? "Succeeded" : row.status === "Interrupted" ? "Interrupted" : data.error ? "Failed" : row.status} />
          </div>
          <p className="text-sm text-muted">{date(data.started_at)}</p>
          <TextBlock label="Original request" value={data.request} />
          {data.error && <p className="danger mt-3">{data.error}</p>}
        </section>
        <div className="grid min-w-0 gap-4">
          {data.itinerary && Array.isArray(data.itinerary.stops) && data.itinerary.stops.every(Boolean)
            ? <Guide guide={data.itinerary} /> : row.status === "Succeeded" && <p>Itinerary unavailable.</p>}
          <Trace steps={data.snapshot.steps ?? []} attempts={data.attempts ?? []} stopped={!!data.error} history />
        </div>
      </div>}
  </>;
}

const pageSize = 10;
type Row = History["runs"][number];

function Results({ rows, currentNames, open }: {
  rows: Row[]; currentNames: ReadonlyMap<string, string>; open: (row: Row) => void;
}) {
  return <div className="table-wrap">
    <table aria-label="Generated itineraries">
      <thead><tr>{["Itinerary", "Prompt chain", "Generated", "Status"].map(label =>
        <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{rows.map(r =>
        <tr key={r.id}>
          <td><button className="media-row" onClick={() => open(r)}>
            {r.title || (r.status === "Succeeded" ? "Untitled itinerary" : "Execution record")} <ChevronRight />
          </button></td>
          <td>{currentNames.get(r.draft_id) || r.name || "Unknown chain"} {r.revision && <span className="text-muted">· v{r.revision}</span>}</td>
          <td className="text-muted"><time dateTime={r.started_at}>{date(r.started_at)}</time></td>
          <td><StatusBadge status={r.status} /></td>
        </tr>
      )}</tbody>
    </table>
  </div>;
}

export function Media({ drafts }: Pick<WorkspaceData,"drafts">) {
  const [chain, setChain] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<History>();
  const [selected, setSelected] = useState<Row>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    async function load() {
      // Each history page has 20 summaries plus a lookahead row.
      const seen = new Map<string, Row>();
      for (let number = 0; live; number++) {
        const r = await readHistory(null, number);
        if (!live) return;
        if (!r.history) return setError(r.error ?? network);
        const previous = seen.size;
        r.history.runs.slice(0,20).forEach(row => seen.set(row.id, row));
        if (r.history.runs.length <= 20 || previous === seen.size) {
          setData({ chains: r.history.chains, runs: [...seen.values()] });
          return;
        }
      }
    }
    load().catch(() => { if (live) setError(network); });
    return () => { live = false; };
  }, []);
  const currentNames = useMemo(() => new Map(drafts.map(d => [d.id!, d.name])), [drafts]);
  // Only the filter needs one representative name per deleted chain.
  const names = new Map(data?.chains.map(c => [c.id, c.name]));
  currentNames.forEach((name, id) => names.set(id, name));
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (data?.runs ?? []).filter(r => (!chain || r.draft_id === chain)
      && [r.title, r.name, currentNames.get(r.draft_id)].some(value => (value || "").toLowerCase().includes(term)));
  }, [chain, query, data, currentNames]);
  if (selected) return <RunDetails row={selected} close={() => setSelected(undefined)} />;
  return <section className="media">
    <div className="filters">
      <label className="search"><Search size={16} /><input aria-label="Search media" type="search" autoComplete="off" placeholder="Search titles or chains"
        value={query} onChange={e => { setQuery(e.target.value); setPage(0); }}/></label>
      <label>
        <select autoComplete="off" aria-label="Prompt chain" value={chain} onChange={e => { setChain(e.target.value); setPage(0); }}>
          <option value="">All chains</option>
          {Array.from(names, ([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
    </div>
    {error ? <p className="panel danger" role="alert">{error}</p> : !data ? <p role="status">Loading media…</p> :
      !filtered.length ? <p className="empty">No runs for this selection yet.</p> :
      <Results rows={filtered.slice(page*pageSize,(page+1)*pageSize)} currentNames={currentNames} open={setSelected} />}
    {filtered.length > pageSize && <div className="mt-3 flex items-center justify-between">
      <button disabled={!page} onClick={() => setPage(page-1)}>Previous</button>
      <span>Page {page+1} of {Math.ceil(filtered.length/pageSize)}</span>
      <button disabled={(page+1)*pageSize >= filtered.length} onClick={() => setPage(page+1)}>Next</button>
    </div>}
  </section>;
}
