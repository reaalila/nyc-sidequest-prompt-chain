"use client";

import type { ReactNode } from "react";
import { Layers, LogOut, Map, Play } from "lucide-react";
import Theme from "./theme";

const pages = [
  ["Prompt Chains", Layers],
  ["Run Chain", Play],
  ["Generated Media", Map],
] as const;

export type Tab = typeof pages[number][0];

type Props = {
  tab: Tab; home: () => void; navigate: (name: Tab) => void; email?: string;
  locked: boolean; dirty: boolean; children: ReactNode;
};

export default function Shell({ tab, home, navigate, email, locked, dirty, children }: Props) {
  const initials = (email?.split("@")[0] || "Admin").slice(0, 2).toUpperCase();
  return <div className="shell">
    <header className="topbar">
      <div className="bar-inner">
        <button className="brand-name" aria-label="NYC SideQuest — Prompt Chains library" onClick={home}>
          <span aria-hidden="true">✳</span>
          <span><strong>NYC SideQuest</strong><small>Prompt Chain Tool</small></span>
        </button>
        <nav className="tabs" aria-label="Workspace">
          {pages.map(([name, Icon]) => <button key={name} aria-current={tab === name ? "page" : undefined}
            onClick={() => { navigate(name); window.scrollTo(0, 0); }}>
            <Icon size={16} strokeWidth={1.9} />{name}
          </button>)}
        </nav>
        <Theme />
        <button className="avatar" aria-label="Account menu" title={email} popoverTarget="account">{initials}</button>
        <div id="account" popover="auto" className="account-menu">
          <div className="identity"><strong>Superadmin</strong>{email && <p>{email}</p>}</div>
          <form method="post" action="/auth/signout" onSubmit={e => {
            if (locked || (dirty && !confirm("Discard edits and sign out?"))) e.preventDefault();
          }}>
            <button disabled={locked}><LogOut size={16} />Sign out</button>
          </form>
        </div>
      </div>
    </header>
    <main className="studio"><h1 className="sr-only">{tab}</h1>{children}</main>
  </div>;
}
