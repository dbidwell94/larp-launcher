import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { api, displayName, type AppState } from "./api";
import { baseName, type ImportJob } from "./imports";
import { useToasts } from "./toasts";
import { Button, Input, cx } from "./ui";

interface Props {
  state: AppState;
  setState: (s: AppState) => void;
  onSelect: (id: string) => void;
  imports: ImportJob[];
  onPickZip: () => void;
}

export function Sidebar({ state, setState, onSelect, imports, onPickZip }: Props) {
  const toasts = useToasts();
  const [game, setGame] = useState(state.defaultGamePath);
  const [adding, setAdding] = useState(false);
  const [awake, setAwake] = useState<{ active: boolean; error: string | null }>({ active: false, error: null });
  useEffect(() => {
    const un = listen<{ active: boolean; error: string | null }>("keep-awake", (ev) => setAwake(ev.payload));
    return () => {
      void un.then((f) => f());
    };
  }, []);

  async function toggleAwake(on: boolean) {
    try {
      setState(await api.setKeepAwake(on));
    } catch (e) {
      toasts.error(e);
    }
  }
  useEffect(() => setGame(state.defaultGamePath), [state.defaultGamePath]);

  async function addBuild() {
    try {
      const dir = await open({ directory: true, title: "Choose a larp build folder" });
      if (typeof dir !== "string") return;
      setState(await api.addBuild(dir));
    } catch (e) {
      toasts.error(e);
    }
  }

  async function scan() {
    try {
      const dir = await open({ directory: true, title: "Choose a folder that holds larp builds" });
      if (typeof dir !== "string") return;
      const r = await api.scanFolder(dir);
      setState(r.state);
      if (r.found === 0) {
        toasts.info("No larp builds found there", "A build is a folder with bin/larp.exe in it, up to two levels down.");
      } else {
        toasts.info(
          r.added === 0 ? `All ${r.found} builds there are already listed` : `Added ${r.added} of ${r.found} builds`,
          null,
          "ok",
        );
      }
    } catch (e) {
      toasts.error(e);
    }
  }

  async function saveGame(path: string) {
    if (path.trim() === state.defaultGamePath) return;
    try {
      setState(await api.setDefaultGame(path));
    } catch (e) {
      toasts.error(e);
    }
  }

  async function pickGame() {
    try {
      const dir = await open({ directory: true, title: "Choose the game's folder" });
      if (typeof dir !== "string") return;
      setGame(dir);
      await saveGame(dir);
    } catch (e) {
      toasts.error(e);
    }
  }

  return (
    <aside className="flex h-full w-[264px] shrink-0 flex-col border-r border-line bg-panel">
      <header className="flex items-center gap-2.5 px-5 pt-5 pb-4 text-[15px] font-semibold">
        <svg viewBox="0 0 512 512" aria-hidden="true" className="size-5 text-sodium">
          <path
            d="M176 128v256h176"
            fill="none"
            stroke="currentColor"
            strokeWidth="56"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="352" cy="176" r="40" fill="currentColor" />
        </svg>
        larp launcher
      </header>

      <nav className="flex-1 overflow-y-auto px-2.5" aria-label="Builds">
        {state.builds.length === 0 && (
          <p className="px-2.5 py-2 text-[13px] text-dim">No builds yet. Add the folder you unpacked a build into.</p>
        )}
        <ul className="flex flex-col gap-0.5">
          {state.builds.map((b) => {
            const selected = b.id === state.selected;
            return (
              <li key={b.id}>
                <button
                  aria-current={selected}
                  title={b.path}
                  onClick={() => onSelect(b.id)}
                  className={cx(
                    "relative flex w-full flex-col rounded-md px-2.5 py-2 text-left transition-colors",
                    selected ? "bg-raised" : "hover:bg-raised/50",
                  )}
                >
                  {selected && <span aria-hidden="true" className="absolute top-2 bottom-2 left-0 w-0.5 rounded bg-sodium" />}
                  <span className={cx("truncate", selected ? "text-ink" : "text-ink/85")}>{displayName(b)}</span>
                  <span className="flex items-center gap-1.5 truncate text-[12px] text-dim">
                    {b.running ? (
                      <>
                        <span className="size-1.5 rounded-full bg-sodium" aria-hidden="true" />
                        <span className="text-sodium">Running</span>
                      </>
                    ) : (
                      folderOf(b.path)
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="flex flex-col gap-1.5 px-4 pt-3">
        {imports.map((j) => (
          <div key={j.zip} className="mb-1" role="status">
            <p className="truncate text-[12.5px]" title={j.zip}>
              Unpacking {baseName(j.zip)}
            </p>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-line">
              <div
                className="h-full bg-sodium transition-[width]"
                style={{ width: `${j.total ? Math.round((j.done / j.total) * 100) : 2}%` }}
              />
            </div>
          </div>
        ))}
        {adding ? (
          <div className="flex flex-col gap-1.5 rounded-md border border-line p-1.5">
            <Button
              onClick={() => {
                setAdding(false);
                onPickZip();
              }}
            >
              From a zip…
            </Button>
            <Button
              onClick={() => {
                setAdding(false);
                void addBuild();
              }}
            >
              From an unpacked folder…
            </Button>
            <Button variant="quiet" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <Button onClick={() => setAdding(true)} title="Or drop a zip or folder on the window">
            Add build…
          </Button>
        )}
        <Button variant="quiet" onClick={scan}>
          Find builds in a folder…
        </Button>
      </div>

      <div className="mt-3 border-t border-line px-4 pt-3 pb-4">
        <label htmlFor="default-game" className="text-[12.5px] text-dim">
          Game folder for all builds
        </label>
        <div className="mt-1.5 flex gap-1.5">
          <Input
            id="default-game"
            value={game}
            placeholder="Not set"
            onChange={(e) => setGame(e.target.value)}
            onBlur={() => saveGame(game)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <Button small variant="quiet" onClick={pickGame} className="h-8!">
            Browse
          </Button>
        </div>
        <label className="mt-3 flex cursor-pointer items-start gap-2 text-[13px]">
          <input
            type="checkbox"
            className="mt-0.5 accent-sodium"
            checked={state.keepAwake}
            onChange={(e) => toggleAwake(e.target.checked)}
          />
          <span>
            Keep the screen on while a game runs
            <span className="block text-[12px] text-dim">
              {state.keepAwake && awake.active
                ? "On now: no dimming, screen lock or sleep."
                : "No dimming, screen lock or sleep until the game exits."}
            </span>
            {state.keepAwake && awake.error && <span className="block text-[12px] text-coral">{awake.error}</span>}
          </span>
        </label>
      </div>
    </aside>
  );
}

function folderOf(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}
