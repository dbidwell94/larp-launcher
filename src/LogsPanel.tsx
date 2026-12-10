import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, type BuildView, type LogSource } from "./api";
import { useToasts } from "./toasts";
import { Button, Input, Segmented, cx } from "./ui";
import { useLog, type Level } from "./useLog";

const ROW = 20;

const LEVELS: [Level, string, string][] = [
  ["error", "Errors", "text-coral"],
  ["warn", "Warnings", "text-sodium"],
  ["info", "Info", "text-ink"],
  ["debug", "Debug", "text-faint"],
  ["other", "Other", "text-dim"],
];

const LINE_COLOR: Record<Level, string> = {
  error: "text-coral bg-coral/[0.07]",
  warn: "text-sodium",
  info: "text-ink/90",
  debug: "text-faint",
  other: "text-dim",
};

export function LogsPanel({
  build,
  source,
  onSource,
}: {
  build: BuildView;
  source: number;
  onSource: (i: number) => void;
}) {
  const toasts = useToasts();
  const [sources, setSources] = useState<LogSource[]>([]);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState<Record<Level, boolean>>({
    error: true,
    warn: true,
    info: true,
    debug: true,
    other: true,
  });
  const [follow, setFollow] = useState(true);
  const [clearedAt, setClearedAt] = useState(0);

  // The log's place follows the settings (data folder, log file, LARP_LINUX_LOG).
  const settingsKey = JSON.stringify([build.settings.larpHome, build.settings.logPath, build.settings.env]);
  useEffect(() => {
    api
      .logSources(build.id)
      .then(setSources)
      .catch((e) => toasts.error(e));
  }, [build.id, settingsKey]);

  const path = sources[Math.min(source, sources.length - 1)]?.path ?? null;
  const log = useLog(path, true);
  useEffect(() => setClearedAt(0), [path]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return log.lines.filter((l) => l.n > clearedAt && shown[l.level] && (!q || l.text.toLowerCase().includes(q)));
  }, [log.lines, query, shown, clearedAt]);

  const counts = useMemo(() => {
    const c: Record<Level, number> = { error: 0, warn: 0, info: 0, debug: 0, other: 0 };
    for (const l of log.lines) if (l.n > clearedAt) c[l.level]++;
    return c;
  }, [log.lines, clearedAt]);

  // Only the rows on screen are drawn: a long session writes hundreds of thousands of lines.
  const box = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(400);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = box.current;
    if (follow && el) {
      el.scrollTop = el.scrollHeight;
      setScrollTop(el.scrollTop);
    }
  }, [filtered.length, follow]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < ROW * 2;
    if (atBottom !== follow) setFollow(atBottom);
  };

  const first = Math.max(0, Math.floor(scrollTop / ROW) - 20);
  const last = Math.min(filtered.length, Math.ceil((scrollTop + height) / ROW) + 20);
  const visible = filtered.slice(first, last);
  const digits = String(log.lines[log.lines.length - 1]?.n ?? 1).length;

  const run = (f: () => Promise<unknown>) => () => void f().catch((e) => toasts.error(e));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        {sources.length > 1 && (
          <Segmented
            label="Log"
            value={String(source)}
            options={sources.map((s, i) => [String(i), s.label] as const)}
            onChange={(v) => onSource(Number(v))}
          />
        )}
        <Input
          type="search"
          className="w-64!"
          placeholder="Filter lines"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Filter lines"
        />
        <div className="flex flex-wrap gap-1" role="group" aria-label="Levels">
          {LEVELS.map(([l, label, color]) => (
            <label
              key={l}
              className={cx(
                "flex h-7 cursor-default items-center gap-1.5 rounded-md border px-2 text-[13px] select-none",
                shown[l] ? "border-line bg-raised" : "border-transparent text-faint line-through",
              )}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={shown[l]}
                onChange={(e) => setShown({ ...shown, [l]: e.target.checked })}
              />
              <span className={shown[l] ? color : ""}>{label}</span>
              <span className="font-mono text-[11px] text-faint tabular-nums">{counts[l].toLocaleString()}</span>
            </label>
          ))}
        </div>
      </div>

      <div
        ref={box}
        onScroll={onScroll}
        tabIndex={0}
        aria-label="Log lines"
        className="min-h-0 flex-1 overflow-auto bg-[#121620] font-mono text-[12.5px]"
      >
        {!log.exists && log.lines.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center font-sans">
            <p className="text-dim">
              {path ? "No log here yet. It appears when the build starts." : "Working out where the log is…"}
            </p>
            {path && <code className="font-mono text-[12px] break-all text-faint">{path}</code>}
          </div>
        ) : (
          <div style={{ height: filtered.length * ROW }} className="relative min-w-max">
            <div style={{ transform: `translateY(${first * ROW}px)` }}>
              {visible.map((l) => (
                <div
                  key={l.n}
                  className={cx("flex h-5 items-center pr-4 leading-5 whitespace-pre", LINE_COLOR[l.level])}
                >
                  <span
                    className="sticky left-0 shrink-0 bg-[#121620] pr-3 pl-4 text-right text-faint/70 select-none tabular-nums"
                    style={{ width: `${digits + 3}ch` }}
                  >
                    {l.n}
                  </span>
                  <span>{l.text || " "}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-2">
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-faint" title={path ?? ""}>
          {path}
        </span>
        {log.error && <span className="text-[13px] text-coral">{log.error.message}</span>}
        <div className="flex gap-1">
          {!follow && (
            <Button small onClick={() => setFollow(true)}>
              Jump to newest
            </Button>
          )}
          <Button
            small
            variant="quiet"
            disabled={filtered.length === 0}
            onClick={run(async () => {
              await navigator.clipboard.writeText(filtered.map((l) => l.text).join("\n"));
              toasts.info(`Copied ${filtered.length.toLocaleString()} lines`, null, "ok");
            })}
          >
            Copy shown lines
          </Button>
          <Button small variant="quiet" onClick={() => setClearedAt(log.lines[log.lines.length - 1]?.n ?? 0)}>
            Clear view
          </Button>
          <Button small variant="quiet" disabled={!log.exists || !path} onClick={run(() => revealItemInDir(path ?? ""))}>
            Show in folder
          </Button>
          <Button small variant="quiet" disabled={!log.exists || !path} onClick={run(() => openPath(path ?? ""))}>
            Open file
          </Button>
        </div>
      </div>
    </div>
  );
}
