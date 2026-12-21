"use client";

import { ArrowRight, Copy, Pencil, Play, Plus, Search, Trash2 } from "lucide-react";
import type { Draft } from "@/lib/drafts";

export function stepCount(n: number) {
  return n + (n === 1 ? " step" : " steps");
}

type Props = {
  drafts: Draft[]; query: string; search: (value: string) => void;
  edit: (d: Draft) => void; run: (d: Draft) => void;
  duplicate: (d: Draft) => void; remove: (d: Draft) => void;
};

export function Library({ drafts, query, search, edit, run, duplicate, remove }: Props) {
  const term = query.trim().toLowerCase();
  const visible = drafts.filter(d => [d.name, d.description, ...d.steps.map(s => s.name)]
    .some(value => value.toLowerCase().includes(term)));
  return <>
    <div className="library-tools">
      <label className="search"><Search size={16} />
        <input type="search" autoComplete="off" aria-label="Search prompt chains" placeholder="Search chains and steps" value={query}
          onChange={e => search(e.target.value)} />
      </label>
      <button className="primary" onClick={() => edit({ id: null, revision: 0, name: "", description: "", steps: [] })}>
        <Plus /> New Chain
      </button>
    </div>
    {!visible.length && <p className="empty">{drafts.length ? "No chains match your search." : "Create your first chain to start building a workflow."}</p>}
    <div className="library">
      {visible.map(d => <article key={d.id} className="panel chain-card">
        <div className="card-meta">
          <span>v{d.revision}</span> {stepCount(d.steps.length)}
          {d.updated_at && Number.isFinite(Date.parse(d.updated_at)) &&
            <time dateTime={d.updated_at}>Updated {new Date(d.updated_at).toLocaleDateString()}</time>}
        </div>
        <h2><button className="link" onClick={() => edit(d)}>{d.name}</button></h2>
        <p className="text-muted whitespace-pre-wrap">{d.description}</p>
        <ol className="sequence" aria-label="Step sequence">
          {d.steps.map((s,i) => <li key={s.id} title={s.name}>
            {i > 0 && <ArrowRight size={13} />}<span aria-label={`Step ${i+1} ${s.name}`}>{i+1}</span>
          </li>)}
        </ol>
        <footer>
          <button onClick={() => edit(d)}><Pencil />Edit</button>
          <button className="primary" onClick={() => run(d)}><Play />Run</button>
          <div className="secondary-actions">
            <button title="Duplicate chain" aria-label={`Duplicate ${d.name}`} onClick={() => duplicate(d)}><Copy /></button>
            <button title="Delete chain" aria-label={`Delete ${d.name}`} onClick={() => remove(d)}><Trash2 /></button>
          </div>
        </footer>
      </article>)}
    </div>
  </>;
}
