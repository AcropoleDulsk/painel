"use client";

import { useSyncExternalStore } from "react";

const storageKey = "painel-interface-theme";
type Theme = "light" | "dark";

function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function ThemeControl({ className = "" }: { className?: string }) {
  const theme = useSyncExternalStore((sync) => {
    window.addEventListener("painel-theme-change", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("painel-theme-change", sync);
      window.removeEventListener("storage", sync);
    };
  }, currentTheme, () => "light");

  const toggle = () => {
    const next = currentTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    localStorage.setItem(storageKey, next);
    window.dispatchEvent(new Event("painel-theme-change"));
  };

  return <button type="button" className={className} aria-label={`Usar modo ${theme === "light" ? "escuro" : "claro"} na interface do painel`} aria-pressed={theme === "dark"} onClick={toggle}><span aria-hidden="true">{theme === "light" ? "◐" : "☀"}</span><span>{theme === "light" ? "Escuro" : "Claro"}</span></button>;
}
