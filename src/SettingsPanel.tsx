import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { api, displayName, type AppState, type BuildView, type EnvVar, type PrefixInfo, type ProtonInfo, type ProtonVersion, type Settings } from "./api";
import { KNOWN_KEYS, KNOWN_VARS, diffSettings, envValue, setEnv } from "./settings";
import { useToasts } from "./toasts";
import { Button, Field, Input, InputRow, Section, Segmented, Select, cx } from "./ui";

interface Props {
  build: BuildView;
  state: AppState;
  setState: (s: AppState) => void;
  /** Settings were replaced from outside (copy, revert): show them afresh. */
  onReplaced: () => void;
}

export function SettingsPanel({ build, state, setState, onReplaced }: Props) {
  const toasts = useToasts();
  const [draft, setDraft] = useState<Settings>(build.settings);
  const [saved, setSaved] = useState<"idle" | "saving" | "saved">("idle");
  const [copying, setCopying] = useState(false);
  const pending = useRef<Settings | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const linux = state.platform === "linux";

  const flush = async () => {
    window.clearTimeout(timer.current);
    const s = pending.current;
    if (!s) return;
    pending.current = null;
    try {
      setState(await api.saveSettings(build.id, s));
      setSaved("saved");
    } catch (e) {
      setSaved("idle");
      toasts.error(e);
    }
  };

  // Save whatever is still waiting when the panel goes away (another build is chosen).
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => void flushRef.current(), []);

  // The launch bar changes the console directly: take it over unless an edit is waiting.
  useEffect(() => {
    if (!pending.current) setDraft((d) => (d.console === build.settings.console ? d : { ...d, console: build.settings.console }));
  }, [build.settings.console]);

  function update(patch: Partial<Settings>) {
    setDraft((d) => {
      const next = { ...d, ...patch };
      pending.current = next;
      return next;
    });
    setSaved("saving");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flushRef.current(), 400);
  }

  const setVar = (key: string, value: string) => update({ env: setEnv(draft.env, key, value) });

  async function browse(field: "gamePath" | "larpHome" | "winePrefix" | "protonPath", title: string) {
    try {
      const dir = await open({ directory: true, title });
      if (typeof dir === "string") update({ [field]: dir });
    } catch (e) {
      toasts.error(e);
    }
  }

  async function revert() {
    try {
      await flush();
      setState(await api.revertSettings(build.id));
      onReplaced();
      toasts.info("Settings reverted", null, "ok");
    } catch (e) {
      toasts.error(e);
    }
  }

  async function keep() {
    try {
      setState(await api.dismissRevert(build.id));
    } catch (e) {
      toasts.error(e);
    }
  }

  // The prefix follows the saved settings (data folder, WINEPREFIX), so ask again after each save.
  const [prefix, setPrefix] = useState<PrefixInfo | null>(null);
  const savedKey = JSON.stringify(build.settings);
  useEffect(() => {
    if (!linux) return;
    let live = true;
    api
      .prefixInfo(build.id)
      .then((p) => live && setPrefix(p))
      .catch(() => live && setPrefix(null));
    return () => {
      live = false;
    };
  }, [build.id, savedKey, linux, state.builds.length]);

  const customEnv = draft.env.map((e, i) => ({ e, i })).filter(({ e }) => !KNOWN_KEYS.has(e.key));
  const others = state.builds.filter((b) => b.id !== build.id);

  return (
    <div className="mx-auto max-w-[860px] px-8 pb-10">
      {build.revert && (
        <div
          role="status"
          className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sodium/40 bg-sodium/10 px-4 py-3"
        >
          <p>
            These settings were copied from <strong className="font-semibold">{build.revert.copiedFrom}</strong>.
          </p>
          <div className="flex gap-2">
            <Button onClick={revert}>Revert to earlier settings</Button>
            <Button variant="quiet" onClick={keep}>
              Keep these
            </Button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-3 pt-4">
        <span aria-live="polite" className={cx("text-[12.5px]", saved === "saved" ? "text-teal" : "text-dim")}>
          {saved === "saving" ? "Saving…" : saved === "saved" ? "Saved" : ""}
        </span>
        <Button variant="quiet" disabled={others.length === 0} onClick={() => setCopying(true)}>
          Copy settings from another build…
        </Button>
      </div>

      <Section title="Game">
        <Field label="Game folder" help={gameHelp(build, state)}>
          <InputRow>
            <Input
              value={draft.gamePath}
              placeholder={state.defaultGamePath || build.info.gameDirTxt || "Not set"}
              onChange={(e) => update({ gamePath: e.target.value })}
            />
            <Button variant="quiet" onClick={() => browse("gamePath", "Choose the game's folder")}>
              Browse
            </Button>
          </InputRow>
        </Field>
        <Field label="Console" help="Series S uses less video memory.">
          <div>
            <Segmented
              label="Console"
              value={draft.console}
              options={[
                ["series-x", "Series X"],
                ["series-s", "Series S"],
              ]}
              onChange={(v) => update({ console: v })}
            />
          </div>
        </Field>
        <Field label="Frame rate" code="LARP_FRAME_RATE">
          <div>
            <Segmented
              label="Frame rate"
              value={draft.frameRate}
              options={[
                ["", "Default"],
                ["30", "30"],
                ["40", "40"],
                ["60", "60"],
              ]}
              onChange={(v) => update({ frameRate: v })}
            />
          </div>
        </Field>
        <Field label="Stream budget" help="MB for streamed textures and geometry. Lower it if video memory fills up.">
          <Input
            className="w-36"
            inputMode="numeric"
            value={draft.streamBudget}
            placeholder="Default"
            onChange={(e) => update({ streamBudget: e.target.value.replace(/[^0-9]/g, "") })}
          />
        </Field>
        <Field label="Intro video">
          <label className="flex min-h-8 items-center gap-2">
            <input
              type="checkbox"
              className="size-4 accent-sodium"
              checked={draft.skipIntro}
              onChange={(e) => update({ skipIntro: e.target.checked })}
            />
            Skip it
          </label>
        </Field>
      </Section>

      <Section title="Graphics" note="Empty fields leave the build's own default.">
        {KNOWN_VARS.map((v) => (
          <Field key={v.key} label={v.label} help={v.hint || undefined} code={v.key}>
            <Input
              list={`dl-${v.key}`}
              value={envValue(draft.env, v.key)}
              placeholder="Default"
              onChange={(e) => setVar(v.key, e.target.value.trim())}
            />
            <datalist id={`dl-${v.key}`}>
              {v.suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </Field>
        ))}
      </Section>

      <Section
        title="Environment variables"
        note="Any other variable for larp, Proton or the driver. Untick one to keep it without using it."
      >
        <EnvTable
          rows={customEnv}
          onChange={(i, row) => {
            const env = [...draft.env];
            env[i] = row;
            update({ env });
          }}
          onRemove={(i) => update({ env: draft.env.filter((_, j) => j !== i) })}
          onAdd={() => update({ env: [...draft.env, { key: "", value: "", enabled: true }] })}
        />
      </Section>

      <Section title="Command line">
        <Field label="larp arguments" help="Added after larp's own, before the game's.">
          <Input mono value={draft.larpArgs} onChange={(e) => update({ larpArgs: e.target.value })} />
        </Field>
        <Field label="Game arguments">
          <Input mono value={draft.gameArgs} onChange={(e) => update({ gameArgs: e.target.value })} />
        </Field>
        <Field
          label="Run through"
          help={linux ? "Put in front of the command, as gamemoderun or mangohud." : "Put in front of larp.exe."}
        >
          <Input
            mono
            value={draft.commandPrefix}
            placeholder="Nothing"
            onChange={(e) => update({ commandPrefix: e.target.value })}
          />
        </Field>
      </Section>

      {linux && (
        <Section title="Linux" note="Empty fields use ~/.config/larp/linux.env, then run.sh's defaults.">
          <Field label="Data folder" help="The Proton prefix, shader cache, saves and play.log." code="LARP_HOME">
            <InputRow>
              <Input
                value={draft.larpHome}
                placeholder="From linux.env"
                onChange={(e) => update({ larpHome: e.target.value })}
              />
              <Button variant="quiet" onClick={() => browse("larpHome", "Choose a data folder for larp")}>
                Browse
              </Button>
            </InputRow>
          </Field>
          <Field label="Proton prefix" code="WINEPREFIX" help="Empty uses the one run.sh picks: WINEPREFIX in linux.env, or pfx in the data folder.">
            <InputRow>
              <Input
                value={draft.winePrefix}
                placeholder={prefix?.auto ?? "Automatic"}
                onChange={(e) => update({ winePrefix: e.target.value })}
              />
              <Button variant="quiet" onClick={() => browse("winePrefix", "Choose a Proton prefix folder")}>
                Browse
              </Button>
            </InputRow>
            {prefix && <PrefixPicker info={prefix} onUse={(p) => update({ winePrefix: p === prefix.auto ? "" : p })} />}
          </Field>
          <Field label="Proton" code="PROTONPATH">
            <ProtonPicker
              buildId={build.id}
              savedKey={savedKey}
              value={draft.protonPath}
              onChange={(protonPath) => update({ protonPath })}
              onBrowse={() => browse("protonPath", "Choose a Proton folder (the one with the proton script)")}
            />
          </Field>
          <Field label="GPU">
            <div>
              <Segmented
                label="GPU"
                value={draft.gpu || "auto"}
                options={[
                  ["auto", "Detect"],
                  ["amd", "AMD"],
                  ["nvidia", "NVIDIA"],
                ]}
                onChange={(v) => update({ gpu: v })}
              />
            </div>
          </Field>
        </Section>
      )}

      <Section title="Log">
        <Field label="Log file" help="Where play.log is read from. Empty works it out from the settings above.">
          <Input value={draft.logPath} placeholder="Automatic" onChange={(e) => update({ logPath: e.target.value })} />
        </Field>
      </Section>

      {copying && (
        <CopyDialog
          target={build}
          targetDraft={draft}
          sources={others}
          onClose={() => setCopying(false)}
          onCopy={async (from) => {
            try {
              await flush();
              setState(await api.copySettings(from, build.id));
              setCopying(false);
              onReplaced();
              toasts.info("Settings copied", "Use Revert at the top to go back.", "ok");
            } catch (e) {
              toasts.error(e);
            }
          }}
        />
      )}
    </div>
  );
}

function ProtonPicker({
  buildId,
  savedKey,
  value,
  onChange,
  onBrowse,
}: {
  buildId: string;
  savedKey: string;
  value: string;
  onChange: (path: string) => void;
  onBrowse: () => void;
}) {
  const [info, setInfo] = useState<ProtonInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .protonVersions(buildId)
      .then((i) => live && (setInfo(i), setError(null)))
      .catch((e) => live && setError([e.message, e.detail].filter(Boolean).join(": ")));
    return () => {
      live = false;
    };
  }, [buildId, savedKey]);

  const installed = info?.installed ?? [];
  const byPath = (p: string | null) => installed.find((v) => v.path === p);
  const auto = info?.automatic ? (byPath(info.automatic)?.name ?? baseName(info.automatic)) : null;
  const chosen = byPath(value);
  const sources = [...new Set(installed.map((v) => v.source))];
  const label = (v: ProtonVersion) => `${v.name}${v.fsr4 ? " (FSR 4)" : ""}${v.warning ? " (not recommended)" : ""}`;

  let note: string;
  let tone = "text-dim";
  if (error) {
    note = error;
    tone = "text-coral";
  } else if (!info) {
    note = "Looking for installed Proton versions…";
  } else if (chosen?.warning) {
    note = chosen.warning;
    tone = "text-sodium";
  } else if (value && !chosen) {
    note = "A Proton folder of your own. It must hold the proton script.";
  } else if (value) {
    note = chosen?.fsr4 ? "This Proton can swap FSR 3.1 for FSR 4." : "This Proton runs FSR 3.1 only.";
  } else if (auto) {
    note = "Automatic is what this build's run.sh picks: on AMD it prefers a Proton that can run FSR 4.";
  } else {
    note = info.automaticError ?? "run.sh finds no Proton it can use.";
    tone = "text-sodium";
  }

  return (
    <>
      <InputRow>
        <Select
          value={value}
          aria-label="Proton version"
          onChange={(e) => (e.target.value === BROWSE ? onBrowse() : onChange(e.target.value))}
        >
          <option value="">{auto ? `Automatic: ${auto}` : "Automatic"}</option>
          {sources.map((src) => (
            <optgroup key={src} label={src}>
              {installed
                .filter((v) => v.source === src)
                .map((v) => (
                  <option key={v.path} value={v.path}>
                    {label(v)}
                  </option>
                ))}
            </optgroup>
          ))}
          {value && !chosen && <option value={value}>{`Other: ${value}`}</option>}
          <option value={BROWSE}>Choose a folder…</option>
        </Select>
      </InputRow>
      <p className={cx("text-[12.5px]", tone)}>{note}</p>
      {value && <p className="truncate font-mono text-[11.5px] text-faint" title={value}>{value}</p>}
    </>
  );
}

const BROWSE = "__browse__";

function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

function PrefixPicker({ info, onUse }: { info: PrefixInfo; onUse: (path: string) => void }) {
  const others = info.found.filter((f) => f.path !== info.current);
  return (
    <div className="mt-1 flex flex-col gap-2 text-[12.5px]">
      <p className={info.currentInitialized ? "text-teal" : "text-sodium"}>
        {info.currentInitialized
          ? "This prefix is set up."
          : "This prefix is not set up yet: run setup on the Build tab before playing."}
      </p>
      {others.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-dim">Prefixes found on this computer</span>
          <ul className="flex flex-col overflow-hidden rounded-md border border-line">
            {others.map((f) => (
              <li key={f.path} className="flex items-center gap-3 border-t border-line/70 px-2.5 py-1.5 first:border-t-0">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-[12px] text-ink/90" title={f.path}>
                    {f.path}
                  </p>
                  <p className="truncate text-faint">
                    {f.usedBy.length > 0 ? `Used by ${f.usedBy.join(", ")}` : "Not used by a listed build"}
                    {f.initialized ? "" : ", not set up yet"}
                    {f.path === info.auto ? ", the automatic one" : ""}
                  </p>
                </div>
                <Button small onClick={() => onUse(f.path)}>
                  Use
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function gameHelp(build: BuildView, state: AppState): string {
  if (state.defaultGamePath) return "Empty uses the game folder for all builds.";
  if (build.info.gameDirTxt) return "Empty uses the build's own game-dir.txt.";
  if (state.platform === "linux") return "Empty uses LARP_GAME_EXE from linux.env.";
  return "The folder that holds the game's .exe.";
}

function EnvTable({
  rows,
  onChange,
  onRemove,
  onAdd,
}: {
  rows: { e: EnvVar; i: number }[];
  onChange: (i: number, row: EnvVar) => void;
  onRemove: (i: number) => void;
  onAdd: () => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {rows.map(({ e, i }) => (
        <div key={i} className={cx("grid grid-cols-[auto_minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2", !e.enabled && "opacity-55")}>
          <input
            type="checkbox"
            className="size-4 accent-sodium"
            checked={e.enabled}
            aria-label={`Use ${e.key || "this variable"}`}
            onChange={(ev) => onChange(i, { ...e, enabled: ev.target.checked })}
          />
          <Input
            mono
            value={e.key}
            placeholder="NAME"
            aria-label="Name"
            onChange={(ev) => onChange(i, { ...e, key: ev.target.value.replace(/[^A-Za-z0-9_]/g, "").toUpperCase() })}
          />
          <Input
            mono
            value={e.value}
            placeholder="value (empty unsets it)"
            aria-label="Value"
            onChange={(ev) => onChange(i, { ...e, value: ev.target.value })}
          />
          <Button variant="quiet" small aria-label={`Remove ${e.key || "variable"}`} onClick={() => onRemove(i)}>
            Remove
          </Button>
        </div>
      ))}
      <div>
        <Button variant="quiet" onClick={onAdd} className="-ml-3">
          Add variable
        </Button>
      </div>
    </div>
  );
}

function CopyDialog({
  target,
  targetDraft,
  sources,
  onClose,
  onCopy,
}: {
  target: BuildView;
  targetDraft: Settings;
  sources: BuildView[];
  onClose: () => void;
  onCopy: (from: string) => void;
}) {
  const [from, setFrom] = useState(sources[0]?.id ?? "");
  const src = sources.find((b) => b.id === from);
  const changes = src ? diffSettings(targetDraft, src.settings) : [];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-40 grid place-items-center bg-night/75 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="copy-title"
        className="flex max-h-[85vh] w-[640px] max-w-full flex-col rounded-xl border border-line bg-panel p-6 shadow-[0_24px_64px_-16px_rgb(0_0_0/0.8)]"
      >
        <h2 id="copy-title" className="text-[17px] font-semibold">
          Copy settings to {displayName(target)}
        </h2>
        <label className="mt-4 flex flex-col gap-1.5">
          <span className="text-[13px] text-dim">From</span>
          <Select value={from} onChange={(e) => setFrom(e.target.value)} autoFocus>
            {sources.map((b) => (
              <option key={b.id} value={b.id}>
                {displayName(b)}
              </option>
            ))}
          </Select>
        </label>
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
          {changes.length === 0 ? (
            <p className="text-dim">The settings are the same, so nothing would change.</p>
          ) : (
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="text-left text-dim">
                  <th className="py-1.5 pr-3 font-normal">Setting</th>
                  <th className="py-1.5 pr-3 font-normal">Now</th>
                  <th className="py-1.5 font-normal">After copying</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((c) => (
                  <tr key={c.label} className="border-t border-line/70 align-top">
                    <td className="py-1.5 pr-3 font-mono text-[12px]">{c.label}</td>
                    <td className="py-1.5 pr-3 break-all text-dim line-through decoration-faint">{c.before}</td>
                    <td className="py-1.5 break-all text-ink">{c.after}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <p className="mt-4 text-[12.5px] text-dim">You can revert to the current settings afterwards.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!src || changes.length === 0} onClick={() => src && onCopy(src.id)}>
            Copy {changes.length} {changes.length === 1 ? "setting" : "settings"}
          </Button>
        </div>
      </div>
    </div>
  );
}
