"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, Map as MapIcon, MessageSquare, Play, Plus, Save, Trash2 } from "lucide-react";
import { validateDraft, type Draft, type Step, type WorkspaceData, type Model } from "@/lib/drafts";
import { Library, stepCount } from "./library";
import Shell, { type Tab } from "./shell";
import { Runner, Media } from "./runs";
import { saveDraft, deleteDraft } from "./actions";

type PendingConfirmation = { message: string; accept: () => void; cancel?: () => void };

function Confirmation({ message, accept, cancel, close }: PendingConfirmation & { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  function dismiss() { close(); cancel?.(); }
  return <dialog ref={ref} onCancel={dismiss} aria-labelledby="confirm-title" className="panel confirmation">
    <h2 id="confirm-title">{message}</h2>
    <div className="mt-4 flex justify-end gap-2">
      <button autoFocus onClick={dismiss}>Cancel</button>
      <button className="danger" onClick={() => { close(); accept(); }}>Confirm</button>
    </div>
  </dialog>;
}

function StepCard({ step, index, count, models, issues, change, move, remove, open, toggle }: {
  issues: Record<string, string | null>;
  open: boolean; toggle: () => void; step: Step; index: number; count: number; models: Model[];
  change: (patch: Partial<Step>) => void; move: (delta: number) => void; remove: () => void;
}) {
  const heading = useRef<HTMLButtonElement>(null);
  const selected = models.find(m => m.id === step.model_id);
  const issue = selected && issues[selected.id];
  const providers = new Map(models.map(m => [m.provider, m.provider_name]));
  function select(id: string) {
    change({ model_id: id || null, temperature: null });
  }
  return <section className="step panel" aria-label={`Step ${index + 1}`}>
    <div className="step-heading">
      <button ref={heading} className="step-toggle" aria-expanded={open} aria-controls={"fields-"+step.id} onClick={toggle}>
        <span className="number">{index + 1}</span>
        <span className="step-info">
          <strong>{step.name || "Unnamed step"}</strong>
          <small>{index ? `Request + step ${index} output` : "Original request"}</small>
        </span>
        <span className="step-model" title={issue || selected?.identifier}>{selected?.name || "No model"}{issue && " · Unavailable"}<small>Temperature · {step.temperature ?? "Default"}</small></span>
        <ChevronDown className={open ? "rotate-180" : ""} />
      </button>
      <div className="step-controls">
        <button title="Move step up" aria-label={`Move step ${index+1} up`} disabled={!index} onClick={() => move(-1)}><ArrowUp /></button>
        <button title="Move step down" aria-label={`Move step ${index+1} down`} disabled={index === count-1} onClick={() => move(1)}><ArrowDown /></button>
        <button title="Delete step" aria-label={`Delete step ${index+1}`} className="danger" onClick={remove}><Trash2 /></button>
      </div>
    </div>
    <div id={"fields-"+step.id} hidden={!open}>
      <div className="settings">
        <label>Step name
          <input className="step-name" placeholder="Name this step" maxLength={120}
            value={step.name} onChange={e => change({ name: e.target.value })} />
        </label>
        <label>Provider
          <select value={selected?.provider ?? ""} onChange={e => select(models.find(m => m.provider === e.target.value)?.id ?? "")}>
            <option value="">Choose provider</option>
            {[...providers].map(([key, name]) => <option key={key} value={key}>{name}
              {!models.some(m => m.provider === key && !issues[m.id]) && " · Unavailable"}</option>)}
          </select>
        </label>
        <label>Model
          <select disabled={!selected} value={step.model_id ?? ""} onChange={e => select(e.target.value)}>
            {!selected && <option value="">Choose model</option>}
            {models.filter(m => m.provider === selected?.provider).map(m =>
              <option key={m.id} value={m.id}>{m.name} · {m.identifier}{issues[m.id] && " · Unavailable"}</option>)}
          </select>
        </label>
        <label>Temperature
          <input type="number" step="any" min="0" max="2" disabled={!selected?.supports_temperature}
            placeholder={selected?.supports_temperature ? "Default (0–2)" : "Model default"}
            value={step.temperature ?? ""} onChange={e => change({ temperature: e.target.value === "" ? null : e.target.valueAsNumber })} />
        </label>
      </div>
      {issue && <p role="status" className="danger text-sm mb-3">{issue}</p>}
      <div className="prompts">
        <label>System prompt <span className="font-normal text-muted">· Optional</span>
          <textarea rows={4} maxLength={12000} placeholder="Set the role, tone and constraints."
            value={step.system_template} onChange={e => change({ system_template: e.target.value })} />
        </label>
        <label>User prompt
          <textarea rows={4} maxLength={12000} placeholder="Describe what the model should do with its input."
            value={step.user_template} onChange={e => change({ user_template: e.target.value })} />
        </label>
      </div>
      <div className="step-footer">
        <button type="button" onClick={() => { toggle(); heading.current?.focus(); }}>Done</button>
      </div>
    </div>
  </section>;
}

const tabHashes: Record<Tab, string> = {
  "Prompt Chains": "",
  "Run Chain": "#run-chain",
  "Generated Media": "#generated-media",
};

const editorHash = (chain: Draft | null) => chain?.id ? "#chain/" + chain.id : "";

function writeHash(hash: string, replace = false) {
  if (location.hash === hash) return;
  const url = new URL(location.href);
  url.hash = hash;
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
}

export default function Workspace({ initial, email, issues }: { issues: Record<string,string | null>; initial: WorkspaceData | null; email?: string }) {
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);
  const [tab, setTab] = useState<Tab>("Prompt Chains");
  const navigation = useRef(0);
  const [running, setRunning] = useState(false);
  const models = initial?.models ?? [];
  const [list, setList] = useState(initial?.drafts ?? []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [query, setQuery] = useState("");
  const [runId, setRunId] = useState("");
  const [runSession, setRunSession] = useState(0);
  const [openSteps, setOpenSteps] = useState<string[]>([]);
  const pendingStep = useRef<string | null>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(list.find(d => d.id === draft.id));

  function resetRunner(id = "") {
    setRunId(id);
    setRunSession(session => session + 1);
  }

  function selectTab(next: Tab) {
    navigation.current++;
    // Reset on departure only. Runs that finish in the background survive until viewed.
    if (tab === "Run Chain" && next !== tab && !running) resetRunner();
    if (next === "Prompt Chains" && tab !== next) setQuery("");
    setTab(next);
  }

  function navigate(next: Tab) {
    if (next === "Prompt Chains") {
      setQuery("");
      switchTo(null, false, () => {
        // Cancelling a return to the library should reveal the unsaved editor.
        writeHash(editorHash(draft));
        selectTab(next);
      });
      return;
    }
    writeHash(tabHashes[next]);
    selectTab(next);
  }

  const onHistory = useEffectEvent(() => {
    setConfirmation(null);
    const hash = location.hash;
    const nextTab = (Object.keys(tabHashes) as Tab[]).find(name => tabHashes[name] === hash);
    if (nextTab && nextTab !== "Prompt Chains") {
      selectTab(nextTab);
      return;
    }
    const target = list.find(chain => editorHash(chain) === hash) ?? null;
    if (dirty && (!target || draft?.id !== target.id)) {
      // popstate already changed the URL. Only restore the previous URL on cancellation.
      switchTo(target, false, () => writeHash(tab === "Prompt Chains" ? editorHash(draft) : tabHashes[tab]));
      return;
    }
    if (hash && !target && initial) writeHash("", true);
    selectTab("Prompt Chains");
    if (!dirty) {
      setDraft(target);
      setOpenSteps([]);
      setNotice(hash && !target ? "This prompt chain is no longer available." : "");
      setError("");
    }
  });

  useLayoutEffect(() => {
    function sync() { onHistory(); }
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  useEffect(() => {
    if (!dirty && !busy && !running) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy, running]);

  useLayoutEffect(() => {
    if (!pendingStep.current) return;
    const card = document.getElementById(pendingStep.current);
    pendingStep.current = null;
    if (!card) return;
    card.querySelector("input")?.focus({ preventScroll: true });
    const bounds = card.getBoundingClientRect();
    if (bounds.top < (toolbar.current?.getBoundingClientRect().bottom ?? 0) || bounds.bottom > window.innerHeight) {
      card.scrollIntoView({ block: "start" });
    }
  }, [openSteps]);

  function switchTo(next: Draft | null, confirmed = false, cancel?: () => void) {
    if (dirty && !confirmed) {
      setConfirmation({ message: "Discard unsaved changes?", accept: () => switchTo(next, true), cancel });
      return;
    }
    window.scrollTo(0,0);
    writeHash(editorHash(next));
    selectTab("Prompt Chains");
    setDraft(next);
    setOpenSteps([]);
    setNotice("");
    setError("");
  }
  function edit(patch: Partial<Draft>) {
    if (draft) setDraft({ ...draft, ...patch });
    setNotice("");
    setError("");
  }
  function add() {
    if (!draft) return;
    const id = crypto.randomUUID();
    pendingStep.current = id;
    setOpenSteps([id]);
    edit({ steps: [...draft.steps, { id, name: "", system_template: "", user_template: "", model_id: null, temperature: null }] });
  }

  async function persist(target: Draft, mode: "delete" | "save" | "duplicate") {
    if (busy) return;
    const startedAt = navigation.current;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      if (mode === "delete" && target.id) {
        const result = await deleteDraft(target.id, target.revision);
        if (result.error) return setError(result.error);
        setList(list.filter(d => d.id !== target.id));
        setNotice("Chain deleted");
        return;
      }
      const payload: Draft = {
        id: mode === "duplicate" ? null : target.id,
        revision: mode === "duplicate" ? 0 : target.revision,
        name: mode === "duplicate" ? ("Copy of " + target.name).slice(0,120).replace(/[\uD800-\uDBFF]$/, "") : target.name.trim(),
        description: target.description,
        steps: mode === "duplicate" ? target.steps.map(s => ({ ...s, id: crypto.randomUUID() })) : target.steps,
      };
      const invalid = validateDraft(payload, models);
      if (invalid) return setError(invalid);
      const result = await saveDraft(payload);
      const saved = result.saved;
      if (!saved) return setError(result.error);
      setList([saved, ...list.filter(d => d.id !== saved.id)]);
      if (navigation.current !== startedAt) {
        setDraft(current => current === target ? saved : current);
        return;
      }
      writeHash(editorHash(saved));
      setDraft(saved);
      setQuery("");
      if (mode === "duplicate") {
        window.scrollTo(0,0);
        setNotice("Independent copy saved");
      }
    } catch {
      setError("Couldn’t confirm the change. Check your connection before retrying.");
    } finally {
      setBusy(false);
    }
  }

  function testChain(chain: Draft) {
    if (!chain.id || dirty || running) return;
    resetRunner(chain.id);
    navigate("Run Chain");
    window.scrollTo(0,0);
  }
  const original = list.find(d => d.id === draft?.id);
  const needsSetup = draft && (draft.steps.length < 2 || draft.steps.some(s => !s.model_id || !s.name.trim() || !s.user_template.trim()));
  const addStep = <button type="button" className="add" disabled={!draft || draft.steps.length >= 30} onClick={add}>
    <Plus />Add Step
  </button>;
  return <Shell tab={tab} email={email} dirty={dirty} locked={busy || running}
    navigate={navigate} home={() => switchTo(null)}>
    {!initial ? <section className="panel" role="alert">Couldn’t load your chains. <button onClick={() => location.reload()}>Retry</button></section> :
      <>
        <section hidden={tab !== "Run Chain"}>
          <Runner key={runSession} drafts={list} models={models} issues={issues} running={running} setRunning={setRunning}
            dirty={dirty} id={runId} setId={setRunId} />
        </section>
        {tab === "Generated Media" && <Media drafts={list} />}
        {confirmation && <Confirmation {...confirmation} close={() => setConfirmation(null)} />}
        <div hidden={tab !== "Prompt Chains"}>
          <fieldset disabled={busy || running} className="min-w-0">
            {notice && <p role="status" className="mb-3 text-muted">{notice}</p>}
            {error && !draft && <p role="alert" className="danger mb-3">{error}</p>}
            {!draft ? <Library drafts={list} query={query} search={setQuery} edit={switchTo} run={testChain}
              duplicate={d => persist(d, "duplicate")}
              remove={d => setConfirmation({ message: `Delete “${d.name}” and its steps? Run history will be kept.`,
                accept: () => persist(d, "delete") })} /> :
              <div className="editor">
                <div className="toolbar" ref={toolbar}>
                  <button className="link back" onClick={() => switchTo(null)}><ArrowLeft />Library</button>
                  <span className="text-muted">{draft.id ? "v"+draft.revision : "New chain"} · {stepCount(draft.steps.length)}</span>
                  <span className="save-status" role="status">{busy ? "Saving…" : dirty ? "Unsaved changes" : "Saved"}</span>
                  {dirty && <button onClick={() => switchTo(original ?? null)}>Discard</button>}
                  <button className="primary" disabled={!dirty} onClick={() => persist(draft,"save")}><Save />Save</button>
                  <button disabled={dirty || !draft.id || !!needsSetup} title={dirty ? "Save your edits before running" : "Open playground"}
                    onClick={() => testChain(draft)}><Play />Run</button>
                  {error && <p role="alert" className="danger w-full">{error}</p>}
                </div>
                <section className="metadata">
                  <label>Chain name<input value={draft.name} maxLength={120} placeholder="Untitled chain" onChange={e => edit({ name: e.target.value })} /></label>
                  <label>Description
                    <span className="description-field">
                      <span aria-hidden="true">{draft.description + " "}</span>
                      <textarea rows={2} value={draft.description} maxLength={2000} placeholder="What should this chain achieve?"
                        onChange={e => edit({ description: e.target.value })} />
                    </span>
                  </label>
                </section>
                <div className="workflow-head">
                  <div><h2>Workflow</h2>
                    <p className="text-xs text-muted">Create, edit and reorder steps to build your prompt chain.</p>
                    {needsSetup && <p className="mt-1 text-xs text-muted">To run, complete at least two steps with names, models and user prompts.</p>}
                    {!models.length && <p role="alert">No registered models available.</p>}
                  </div>
                  {addStep}
                </div>
                <div className="flow">
                  <div className="endpoint"><MessageSquare size={16}/>Original user request</div>
                  {draft.steps.map((step, i) => <div key={step.id} id={step.id}>
                    <StepCard step={step} index={i} count={draft.steps.length} models={models} issues={issues} open={openSteps.includes(step.id)}
                      toggle={() => setOpenSteps(ids => ids.includes(step.id)
                        ? ids.filter(id => id !== step.id) : [...ids, step.id])}
                      change={patch => edit({ steps: draft.steps.map(s => s === step ? { ...s, ...patch } : s) })}
                      move={delta => {
                        const steps = [...draft.steps];
                        steps.splice(i, 1);
                        steps.splice(i + delta, 0, step);
                        edit({ steps });
                      }}
                      remove={() => setConfirmation({ message: `Remove step ${i+1}?`,
                        accept: () => edit({ steps: draft.steps.filter(s => s !== step) }) })} />
                  </div>)}
                  <div className="endpoint"><MapIcon size={16}/>Generated itinerary</div>
                </div>
              </div>}
          </fieldset>
        </div>
      </>}
  </Shell>;
}
