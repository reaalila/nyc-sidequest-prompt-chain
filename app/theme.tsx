"use client";

import { Monitor, Moon, Sun } from "lucide-react";

export default function Theme() {
  return (
    <div role="group" aria-label="Theme" className="absolute right-5 top-5 z-10 flex rounded-full border bg-card p-1">
      {([["light", Sun], ["dark", Moon], ["system", Monitor]] as const).map(([mode, Icon]) => (
        <button key={mode} title={mode} aria-label={mode + " theme"} data-mode={mode}
          className="rounded-full p-2 hover:bg-foreground/10"
          onClick={() => {
            document.documentElement.dataset.theme = mode;
            try { localStorage.setItem("theme", mode); } catch { /* Storage disabled */ }
          }}>
          <Icon size={18} />
        </button>
      ))}
    </div>
  );
}
