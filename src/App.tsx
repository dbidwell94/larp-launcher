import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, displayName, type AppState, type Exited } from "./api";
import { BuildPanel } from "./BuildPanel";
import { LaunchBar, type LastExit } from "./LaunchBar";
import { LogsPanel } from "./LogsPanel";
import { SettingsPanel } from "./SettingsPanel";
import { Sidebar } from "./Sidebar";
import { useToasts } from "./toasts";
import { Button, cx } from "./ui";

type Tab = "settings" | "logs" | "build";

const TABS: [Tab, string][] = [
  ["settings", "Settings"],
  ["logs", "Logs"],
  ["build", "Build"],
];

export function App() {
  const toasts = useToasts();
  const [state, setState] = useState<AppState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("settings");
  const [logSource, setLogSource] = useState(0);
  const [epoch, setEpoch] = useState(0);
  const [exits, setExits] = useState<Record<string, LastExit>>({});
  const [started, setStarted] = useState<Record<string, number>>({});
  const stateRef = useRef(state);
  stateRef.current = state;

  const load = useCallback(async () => {
    try {
      const s = await api.loadState();
      setState(s);
      setLoadError(null);
      if (s.forgotten.length > 0) {
        toasts.info(
          s.forgotten.length === 1 ? "Removed a build whose folder is gone" : `Removed ${s.forgotten.length} builds whose folders are gone`,
          s.forgotten.join(", "),
        );
      }
    } catch (e) {
      const err = e as { message?: string; detail?: string };
      setLoadError([err.message, err.detail].filter(Boolean).join(": ") || String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const un = listen<Exited>("build-exited", (ev) => {
      const { id, code, task } = ev.payload;
      setExits((x) => ({ ...x, [id]: { code, task } }));
      const b = stateRef.current?.builds.find((x) => x.id === id);
      if (b && code !== 0 && code !== null) {
        toasts.info(
          `${displayName(b)} ${task === "setup" ? "setup " : ""}exited with code ${code}`,
          "The log may say why.",
          "error",
          {
            label: "Show logs",
            run: () => {
              void api.selectBuild(id);
              setState((s) => (s ? { ...s, selected: id } : s));
              setLogSource(task === "setup" ? 1 : 0);
              setTab("logs");
            },
          },
        );
      }
      api
        .loadState()
        .then(setState)
        .catch((e) => toasts.error(e));
    });
    return () => {
      void un.then((f) => f());
    };
  }, []);

  if (!state) {
    return (
      <div className="grid h-full place-items-center p-8">
        {loadError ? (
          <div className="max-w-md text-center">
            <p className="font-semibold text-coral">The launcher could not read its build list</p>
            <p className="mt-1 text-dim">{loadError}</p>
            <Button className="mt-4" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : (
          <p className="text-dim">Loading…</p>
        )}
      </div>
    );
  }

  const build = state.builds.find((b) => b.id === state.selected) ?? state.builds[0];

  async function select(id: string) {
    setState((s) => (s ? { ...s, selected: id } : s));
    try {
      await api.selectBuild(id);
    } catch (e) {
      toasts.error(e);
    }
  }

  async function setConsole(console: string) {
    if (!build) return;
    try {
      setState(await api.saveSettings(build.id, { ...build.settings, console }));
    } catch (e) {
      toasts.error(e);
    }
  }

  return (
    <div className="flex h-full">
      <Sidebar state={state} setState={setState} onSelect={select} />
      {build ? (
        <main className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-end gap-6 border-b border-line px-8 pt-5">
            <div className="min-w-0 flex-1 pb-3">
              <h1 className="truncate text-[22px] leading-tight font-semibold">{displayName(build)}</h1>
              <p className="truncate font-mono text-[12px] text-faint" title={build.path}>
                {build.path}
              </p>
            </div>
            <nav role="tablist" aria-label="Build views" className="flex gap-1">
              {TABS.map(([t, label]) => (
                <button
                  key={t}
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => setTab(t)}
                  className={cx(
                    "-mb-px border-b-2 px-3 pb-3 transition-colors",
                    tab === t ? "border-sodium text-ink" : "border-transparent text-dim hover:text-ink",
                  )}
                >
                  {label}
                </button>
              ))}
            </nav>
          </header>

          <div className={cx("min-h-0 flex-1", tab === "logs" ? "overflow-hidden" : "overflow-y-auto")}>
            {tab === "settings" && (
              <SettingsPanel
                key={`${build.id}:${epoch}`}
                build={build}
                state={state}
                setState={setState}
                onReplaced={() => setEpoch((e) => e + 1)}
              />
            )}
            {tab === "logs" && <LogsPanel build={build} source={logSource} onSource={setLogSource} />}
            {tab === "build" && (
              <BuildPanel
                build={build}
                state={state}
                setState={setState}
                onShowLogs={() => {
                  setLogSource(1);
                  setTab("logs");
                }}
              />
            )}
          </div>

          <LaunchBar
            build={build}
            setState={setState}
            lastExit={exits[build.id]}
            startedAt={started[build.id]}
            onStarted={() => {
              setStarted((s) => ({ ...s, [build.id]: Date.now() }));
              setExits(({ [build.id]: _, ...rest }) => rest);
            }}
            onShowLogs={() => {
              setLogSource(0);
              setTab("logs");
            }}
            onConsole={setConsole}
            needsScripts={state.platform === "linux" && !build.info.hasLinuxScripts}
            onShowBuild={() => setTab("build")}
          />
        </main>
      ) : (
        <main className="grid flex-1 place-items-center p-8">
          <div className="max-w-md">
            <h1 className="text-[22px] font-semibold">Add a larp build to start</h1>
            <p className="mt-2 text-dim">
              Pick the folder you unpacked a build into (the one with bin/larp.exe), or let the launcher find every build in a
              folder. Builds stay listed until you remove them or their folder is deleted.
            </p>
          </div>
        </main>
      )}
    </div>
  );
}
