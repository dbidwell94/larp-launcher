import { useEffect, useState, type ReactNode } from "react";
import { api, type AppState, type BuildView } from "./api";
import { useToasts } from "./toasts";
import { Button, Segmented, cx } from "./ui";
import { useLog } from "./useLog";

export interface LastExit {
  code: number | null;
  task: "game" | "setup";
}

interface Props {
  build: BuildView;
  setState: (s: AppState) => void;
  lastExit: LastExit | undefined;
  startedAt: number | undefined;
  onStarted: () => void;
  onShowLogs: () => void;
  onConsole: (console: string) => void;
  /** Linux, and the build has no linux/run.sh to start it with. */
  needsScripts: boolean;
  onShowBuild: () => void;
}

export function LaunchBar({
  build,
  setState,
  lastExit,
  startedAt,
  onStarted,
  onShowLogs,
  onConsole,
  needsScripts,
  onShowBuild,
}: Props) {
  const toasts = useToasts();
  const [busy, setBusy] = useState(false);
  const [logPath, setLogPath] = useState<string | null>(null);
  const now = useNow(build.running);

  useEffect(() => {
    if (!build.running) return;
    api
      .logSources(build.id)
      .then((s) => setLogPath(s[0]?.path ?? null))
      .catch(() => setLogPath(null));
  }, [build.id, build.running]);

  const log = useLog(build.running ? logPath : null, build.running, 1000);
  const lastLine = log.lines.slice(-8).reverse().find((l) => l.text.trim())?.text ?? "";

  async function play() {
    setBusy(true);
    try {
      await api.launch(build.id);
      onStarted();
      setState(await api.loadState());
    } catch (e) {
      toasts.error(e);
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    setBusy(true);
    try {
      await api.stop(build.id);
    } catch (e) {
      toasts.error(e);
    } finally {
      setBusy(false);
    }
  }

  let status: ReactNode;
  if (build.running) {
    status = (
      <>
        <span className="shrink-0 font-mono text-[13px] text-sodium tabular-nums">
          {startedAt ? elapsed(now - startedAt) : "Running"}
        </span>
        <button
          onClick={onShowLogs}
          title="Show logs"
          className="min-w-0 flex-1 truncate text-left font-mono text-[12.5px] text-dim hover:text-ink"
        >
          {lastLine || "Waiting for the log…"}
        </button>
      </>
    );
  } else if (needsScripts) {
    status = (
      <span className="flex items-center gap-3 text-sodium">
        This build has no Linux scripts (linux/run.sh), so it can't start yet.
        <Button variant="link" onClick={onShowBuild}>
          Add them
        </Button>
      </span>
    );
  } else if (lastExit) {
    const ok = lastExit.code === 0;
    const what = lastExit.task === "setup" ? "Setup" : "larp";
    status = (
      <span className={cx("flex items-center gap-3", ok ? "text-teal" : "text-coral")}>
        {ok
          ? `${what} finished`
          : lastExit.code === null
            ? `${what} was stopped`
            : `${what} exited with code ${lastExit.code}`}
        <Button variant="link" onClick={onShowLogs}>
          Show logs
        </Button>
      </span>
    );
  } else {
    status = (
      <span className="text-dim">{build.lastLaunched ? `Last played ${ago(build.lastLaunched)}` : "Not played yet"}</span>
    );
  }

  return (
    <footer
      className={cx(
        "flex h-16 shrink-0 items-center gap-4 border-t border-line bg-panel px-5",
        build.running && "animate-lamp border-t-transparent",
      )}
    >
      {build.running ? (
        <Button onClick={stop} disabled={busy} className="h-10! w-28 border-coral/50! text-coral! text-[15px]">
          Stop
        </Button>
      ) : (
        <Button variant="primary" onClick={play} disabled={busy || needsScripts} className="h-10! w-28 text-[15px]">
          {busy ? "Starting…" : "Play"}
        </Button>
      )}
      <Segmented
        compact
        label="Console"
        value={build.settings.console}
        disabled={build.running}
        options={[
          ["series-x", "Series X"],
          ["series-s", "Series S"],
        ]}
        onChange={onConsole}
      />
      <div className="flex min-w-0 flex-1 items-center gap-3" aria-live="polite">
        {status}
      </div>
    </footer>
  );
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}

function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function ago(unixSecs: number): string {
  const d = Date.now() / 1000 - unixSecs;
  if (d < 90) return "just now";
  if (d < 3600) return `${Math.round(d / 60)} minutes ago`;
  if (d < 86400 * 2) return `${Math.round(d / 3600)} hours ago`;
  return `on ${new Date(unixSecs * 1000).toLocaleDateString()}`;
}
