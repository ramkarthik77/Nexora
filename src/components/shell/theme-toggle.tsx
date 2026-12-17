"use client";
import * as React from "react";
import { useTheme } from "next-themes";
import { Moon, Sun } from "lucide-react";

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  const dark = mounted && resolvedTheme === "dark";
  return (
    <button data-testid="theme-toggle" aria-label={dark ? "Switch to light theme" : "Switch to dark theme"} onClick={() => setTheme(dark ? "light" : "dark")}
      className="rounded-md p-2 text-fg-muted hover:bg-bg-subtle hover:text-fg cursor-pointer">
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}
