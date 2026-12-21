"use client";

import { useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

function subscribe(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

export default function Theme() {
  const current = useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme || "system", () => "system");
  return (
    <div role="group" aria-label="Theme" className="theme-switch">
      {([["light", Sun], ["dark", Moon], ["system", Monitor]] as const).map(([mode, Icon]) => (
        <button key={mode} title={mode + " theme"} aria-label={mode + " theme"} data-mode={mode}
          aria-pressed={current === mode}
          onClick={() => {
            document.documentElement.dataset.theme = mode;
            try { localStorage.setItem("theme", mode); } catch { /* Storage disabled */ }
          }}>
          <Icon size={16} strokeWidth={1.8} />
        </button>
      ))}
    </div>
  );
}
