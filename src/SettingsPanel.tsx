import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { api, type AppState, type BuildView, type Discovery, type KnownPath, type PrefixInfo, type Settings } from "./api";
import { CopyDialog } from "./CopyDialog";
import { PasteDialog, ProfilesSection, useCopyCode } from "./Profiles";
import { SavesSection } from "./SavesSection";
import { EnvTable, ProtonPicker, RunThrough, VarValue } from "./fields";
import { GRAPHICS, KNOWN_KEYS, envValue, setEnv } from "./settings";
import { useToasts } from "./toasts";
import { Button, ChoiceSelect, Field, Input, PathSelect, Section, Segmented, cx, type PathChoice } from "./ui";
import { varInfo } from "./vars";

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
  const [pasting, setPasting] = useState(false);
  const copyCode = useCopyCode();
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

  async function browse(field: "gamePath" | "savesDir" | "larpHome" | "winePrefix" | "protonPath", title: string) {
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

  // Folders and tools already on this computer, to choose from.
  const [found, setFound] = useState<Discovery | null>(null);
  useEffect(() => {
    let live = true;
    api
      .discover()
      .then((d) => live && setFound(d))
      .catch(() => live && setFound(null));
    return () => {
      live = false;
    };
  }, [savedKey, state.builds.length, state.defaultGamePath]);

  const customEnv = draft.env.map((e, i) => ({ e, i })).filter(({ e }) => !KNOWN_KEYS.has(e.key));
  // Variables that have their own field above are not offered again in the list.
  const ownFields = new Set([...KNOWN_KEYS, "LARP_FRAME_RATE", "LARP_HOME", "LARP_DATA_DIR", "WINEPREFIX", "PROTONPATH"]);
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
        <Button variant="quiet" onClick={() => copyCode(() => api.shareCode(draft, ""), "these settings")}>
          Copy share code
        </Button>
        <Button variant="quiet" onClick={() => setPasting(true)}>
          Paste share code…
        </Button>
        <Button variant="quiet" disabled={others.length === 0} onClick={() => setCopying(true)}>
          Copy from another build…
        </Button>
      </div>

      <ProfilesSection build={build} state={state} setState={setState} flush={flush} onReplaced={onReplaced} />

      <Section title="Game">
        <Field label="Game folder" help={gameHelp(build, state)}>
          <PathSelect
            label="Game folder"
            value={draft.gamePath}
            autoLabel={`Automatic: ${state.defaultGamePath || (linux ? "LARP_GAME_EXE from linux.env" : build.info.gameDirTxt || "not set")}`}
            options={pathChoices(found?.games, "game not found there")}
            onChange={(gamePath) => update({ gamePath })}
            onBrowse={() => browse("gamePath", "Choose the game's folder")}
          />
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
                ["120", "120"],
                ["240", "240"],
              ]}
              onChange={(v) => update({ frameRate: v })}
            />
          </div>
        </Field>
        <Field
          label="Stream budget"
          help="Video memory for streamed textures and geometry. The game's own is 6236 MB as a Series X, 3977 MB as a Series S; lower it if video memory fills up."
        >
          <ChoiceSelect
            label="Stream budget"
            value={draft.streamBudget}
            defaultLabel="The game's own"
            customPlaceholder="MB, as 2500"
            options={["5000", "4000", "3500", "3000", "2500", "2000"].map((v) => ({ value: v, label: `${v} MB` }))}
            onChange={(v) => update({ streamBudget: v.replace(/[^0-9]/g, "") })}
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

      <SavesSection
        build={build}
        state={state}
        value={draft.savesDir}
        savedKey={savedKey}
        onChange={(savesDir) => update({ savesDir })}
        onBrowse={() => browse("savesDir", "Choose a folder for saves")}
      />

      <Section title="Graphics" note="Default leaves the build's own setting, or the one in the game's F10 menu.">
        {GRAPHICS.map(({ key, label }) => {
          const info = varInfo(key);
          if (!info) return null;
          return (
            <Field key={key} label={label} help={info.about} code={key}>
              <VarValue info={info} value={envValue(draft.env, key)} onChange={(v) => setVar(key, v)} />
            </Field>
          );
        })}
      </Section>

      <Section
        title="Environment variables"
        note="Any other variable for larp, Proton or the drivers. Untick one to keep it without using it."
      >
        <EnvTable
          rows={customEnv}
          exclude={ownFields}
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
          help={linux ? "Tools put in front of the command. Only those installed are listed." : "Put in front of larp.exe."}
        >
          <RunThrough value={draft.commandPrefix} tools={found?.tools ?? []} onChange={(commandPrefix) => update({ commandPrefix })} />
        </Field>
      </Section>

      {linux && (
        <Section title="Linux" note="Empty fields use ~/.config/larp/linux.env, then run.sh's defaults.">
          <Field label="Data folder" help="The Proton prefix, shader cache, saves and play.log." code="LARP_HOME">
            <PathSelect
              label="Data folder"
              value={draft.larpHome}
              autoLabel={prefix ? `Automatic: ${prefix.dataAuto}` : "Automatic"}
              options={pathChoices(found?.dataFolders, "does not exist yet").filter((o) => o.path !== prefix?.dataAuto)}
              onChange={(larpHome) => update({ larpHome })}
              onBrowse={() => browse("larpHome", "Choose a data folder for larp")}
            />
          </Field>
          <Field label="Proton prefix" code="WINEPREFIX">
            <PathSelect
              label="Proton prefix"
              value={draft.winePrefix}
              autoLabel={prefix ? `Automatic: ${prefix.auto}` : "Automatic"}
              options={(prefix?.found ?? [])
                .filter((f) => f.path !== prefix?.auto)
                .map((f) => ({
                  path: f.path,
                  label: f.path,
                  note: [f.usedBy.length ? `used by ${f.usedBy.join(", ")}` : "", f.initialized ? "" : "not set up"]
                    .filter(Boolean)
                    .join(", "),
                }))}
              onChange={(winePrefix) => update({ winePrefix })}
              onBrowse={() => browse("winePrefix", "Choose a Proton prefix folder")}
            />
            {prefix && (
              <p className={cx("text-[12.5px]", prefix.currentInitialized ? "text-dim" : "text-sodium")}>
                {prefix.currentInitialized
                  ? "Set up and ready."
                  : "Not set up yet: run setup on the Build tab before playing."}
              </p>
            )}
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

      {pasting && (
        <PasteDialog
          draft={draft}
          onClose={() => setPasting(false)}
          onApply={async (code) => {
            try {
              await flush();
              setState(await api.applyShareCode(build.id, code));
              setPasting(false);
              onReplaced();
              toasts.info("Share code applied", "Use Revert at the top to go back.", "ok");
            } catch (e) {
              toasts.error(e);
            }
          }}
          onSave={async (code, name) => {
            try {
              setState(await api.saveSharedProfile(code, name));
              toasts.info(`Saved as ${name.trim()}`, "Apply it from Saved settings.", "ok");
              return true;
            } catch (e) {
              toasts.error(e);
              return false;
            }
          }}
        />
      )}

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

function pathChoices(paths: KnownPath[] | undefined, badNote: string): PathChoice[] {
  return (paths ?? []).map((p) => ({
    path: p.path,
    label: p.path,
    note: p.ok ? p.seenIn.join(", ") : badNote,
    bad: !p.ok,
  }));
}

function gameHelp(build: BuildView, state: AppState): string {
  if (state.defaultGamePath) return "Automatic uses the game folder for all builds.";
  if (state.platform === "linux") return "Automatic uses LARP_GAME_EXE from linux.env.";
  if (build.info.gameDirTxt) return "Automatic uses the build's own game-dir.txt.";
  return "The folder that holds the game's .exe.";
}

