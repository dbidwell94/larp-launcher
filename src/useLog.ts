import { useEffect, useRef, useState } from "react";
import { api, toAppError, type AppError } from "./api";

export type Level = "error" | "warn" | "info" | "debug" | "other";

export interface LogLine {
  n: number;
  text: string;
  level: Level;
}

const LEVEL_RE = /^\S+\s+(ERROR|WARN|INFO|DEBUG|TRACE)\b/;
const MAX_LINES = 100_000;

function levelOf(text: string, prev: Level): Level {
  const m = LEVEL_RE.exec(text);
  if (m) {
    const l = m[1];
    return l === "ERROR" ? "error" : l === "WARN" ? "warn" : l === "INFO" ? "info" : "debug";
  }
  if (/^\[larp exited with code (?!0\])/.test(text) || /^(error|fatal|panic)\b/i.test(text)) return "error";
  if (/^warning\b/i.test(text)) return "warn";
  // An indented line carries on the message above it; any other line has no level.
  return /^\s/.test(text) ? prev : "other";
}

interface LogState {
  lines: LogLine[];
  exists: boolean;
  size: number;
  error: AppError | null;
}

/** Follows a log file: new lines arrive every `intervalMs` while `active`. */
export function useLog(path: string | null, active: boolean, intervalMs = 700) {
  const [state, setState] = useState<LogState>({ lines: [], exists: false, size: 0, error: null });
  const offset = useRef(0);
  const count = useRef(0);
  const lastLevel = useRef<Level>("other");

  useEffect(() => {
    offset.current = 0;
    count.current = 0;
    lastLevel.current = "other";
    setState({ lines: [], exists: false, size: 0, error: null });
  }, [path]);

  useEffect(() => {
    if (!path || !active) return;
    let stopped = false;
    let timer: number | undefined;

    const tick = async () => {
      try {
        const c = await api.readLog(path, offset.current);
        if (stopped) return;
        if (c.reset) {
          count.current = 0;
          lastLevel.current = "other";
        }
        offset.current = c.nextOffset;
        const fresh: LogLine[] = [];
        if (c.text) {
          const parts = c.text.split("\n");
          if (parts[parts.length - 1] === "") parts.pop();
          for (const text of parts) {
            const level = levelOf(text, lastLevel.current);
            lastLevel.current = level;
            fresh.push({ n: ++count.current, text, level });
          }
        }
        setState((s) => {
          if (!c.reset && fresh.length === 0 && s.exists === c.exists && s.error === null) {
            return s.size === c.size ? s : { ...s, size: c.size };
          }
          const base = c.reset ? [] : s.lines;
          let lines = fresh.length ? base.concat(fresh) : base;
          if (lines.length > MAX_LINES) lines = lines.slice(lines.length - MAX_LINES);
          return { lines, exists: c.exists, size: c.size, error: null };
        });
      } catch (e) {
        if (!stopped) setState((s) => ({ ...s, error: toAppError(e) }));
      }
      if (!stopped) timer = window.setTimeout(tick, intervalMs);
    };
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [path, active, intervalMs]);

  return state;
}
