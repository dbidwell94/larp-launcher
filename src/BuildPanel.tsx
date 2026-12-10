import { openPath } from "@tauri-apps/plugin-opener";
import { useEffect, useState, type ReactNode } from "react";
import { api, displayName, type AppState, type BuildView, type Plan } from "./api";
import { useToasts } from "./toasts";
import { Button, Field, Input, InputRow, Section, Select } from "./ui";

interface Props {
  build: BuildView;
  state: AppState;
  setState: (s: AppState) => void;
  onShowLogs: (source: "output") => void;
}

export function BuildPanel({ build, state, setState, onShowLogs }: Props) {
  const toasts = useToasts();
  const [label, setLabel] = useState(build.label);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [scriptsFrom, setScriptsFrom] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const linux = state.platform === "linux";

  useEffect(() => setLabel(build.label), [build.id, build.label]);

  useEffect(() => {
    let live = true;
    api
      .previewLaunch(build.id)
      .then((p) => live && (setPlan(p), setPlanError(null)))
      .catch((e) => live && (setPlan(null), setPlanError([e.message, e.detail].filter(Boolean).join(" "))));
    return () => {
      live = false;
    };
  }, [build.id, build.settings, state.defaultGamePath]);

  const scriptSources = state.builds.filter((b) => b.id !== build.id && b.info.linuxScripts === "official");
  useEffect(() => setScriptsFrom(scriptSources[0]?.id ?? ""), [build.id, scriptSources.length]);

  async function rename() {
    if (label.trim() === build.label) return;
    try {
      setState(await api.renameBuild(build.id, label));
    } catch (e) {
      toasts.error(e);
    }
  }

  async function setup() {
    try {
      await api.runSetup(build.id);
      setState(await api.loadState());
      toasts.info("Setup started", "Its output is under Logs, Launcher output.", "info", {
        label: "Show output",
        run: () => onShowLogs("output"),
      });
    } catch (e) {
      toasts.error(e);
    }
  }

  async function copyScripts() {
    try {
      setState(await api.copyLinuxScripts(scriptsFrom, build.id));
      toasts.info("Linux scripts copied", "Run setup once before the first launch.", "ok");
    } catch (e) {
      toasts.error(e);
    }
  }

  async function remove() {
    try {
      setState(await api.removeBuild(build.id));
      toasts.info(`Removed ${displayName(build)} from the list`, "Its folder was not touched.", "ok");
    } catch (e) {
      toasts.error(e);
    }
  }

  async function copyCommand() {
    if (!plan) return;
    try {
      await navigator.clipboard.writeText(commandText(plan, linux));
      toasts.info("Command copied", null, "ok");
    } catch (e) {
      toasts.error(e);
    }
  }

  return (
    <div className="mx-auto max-w-[860px] px-8 pt-2 pb-10">
      <Section title="About this build">
        <Field label="Name" help="Empty uses the name from BUILD.txt or the folder.">
          <Input
            value={label}
            placeholder={build.info.name}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </Field>
        <Info label="Folder">
          <Button variant="link" className="font-mono text-[12.5px] break-all whitespace-normal text-left" onClick={() => openPath(build.path).catch((e) => toasts.error(e))}>
            {build.path}
          </Button>
        </Info>
        {build.info.buildLine && <Info label="Build">{build.info.buildLine}</Info>}
        {build.info.commit && (
          <Info label="Commit">
            <code className="font-mono text-[12.5px]">{build.info.commit}</code>
          </Info>
        )}
        <Info label="larp.exe">
          <span className="font-mono text-[12.5px] break-all">{build.info.larpExe ?? "Missing"}</span>
        </Info>
        {linux && (
          <Info label="Linux scripts">
            {build.info.linuxScripts === "official"
              ? "larp's own (linux/run.sh)"
              : build.info.linuxScripts === "launcher"
                ? "The launcher's, as this build ships none"
                : "None: the launcher adds its own when the build first starts"}
          </Info>
        )}
      </Section>

      {linux && (
        <Section
          title="Linux setup"
          note="Setup prepares the Proton prefix for this build's data folder: run it once per data folder, and again when a build's notes ask for it."
        >
          <div>
            <Button onClick={setup} disabled={build.running}>
              Run setup
            </Button>
          </div>
          {build.info.linuxScripts !== "official" && scriptSources.length > 0 && (
            <Field
              label="larp's scripts"
              help="Windows packages ship no Linux scripts, so this build uses the launcher's. To use larp's own instead, copy them from the Linux package of the same version; they replace the launcher's."
            >
              <InputRow>
                <Select className="max-w-80" value={scriptsFrom} onChange={(e) => setScriptsFrom(e.target.value)} aria-label="Copy from">
                  {scriptSources.map((b) => (
                    <option key={b.id} value={b.id}>
                      {displayName(b)}
                    </option>
                  ))}
                </Select>
                <Button onClick={copyScripts} disabled={!scriptsFrom || build.running}>
                  Copy Linux scripts
                </Button>
              </InputRow>
            </Field>
          )}
        </Section>
      )}

      <Section title="What Play runs" note="Worked out from the settings, as it will be started.">
        {planError ? (
          <p className="rounded-md border border-coral/40 bg-coral/10 px-3 py-2 text-coral">{planError}</p>
        ) : plan ? (
          <>
            {plan.warnings.map((w) => (
              <p key={w} className="rounded-md border border-sodium/30 bg-sodium/10 px-3 py-2 text-[13px]">
                {w}
              </p>
            ))}
            <pre className="max-h-80 overflow-auto rounded-md border border-line bg-[#121620] p-3 font-mono text-[12px] leading-5 whitespace-pre text-ink/90">
              {commandText(plan, linux)}
            </pre>
            <div>
              <Button small variant="quiet" className="-ml-2.5" onClick={copyCommand}>
                Copy command
              </Button>
            </div>
          </>
        ) : (
          <p className="text-dim">Working it out…</p>
        )}
      </Section>

      <Section title="Remove from list" note="The launcher forgets this build and its settings. Nothing on disk is deleted.">
        {confirmRemove ? (
          <div className="flex gap-2">
            <Button variant="danger" onClick={remove}>
              Remove {displayName(build)}
            </Button>
            <Button variant="quiet" onClick={() => setConfirmRemove(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <div>
            <Button onClick={() => setConfirmRemove(true)} disabled={build.running}>
              Remove…
            </Button>
          </div>
        )}
      </Section>
    </div>
  );
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Field label={label}>
      <div className="flex min-h-8 items-center text-ink/90">{children}</div>
    </Field>
  );
}

function quote(s: string, linux: boolean): string {
  if (/^[\w@%+=:,./-]+$/.test(s)) return s;
  return linux ? `'${s.replace(/'/g, `'\\''`)}'` : `"${s.replace(/"/g, '\\"')}"`;
}

function commandText(plan: Plan, linux: boolean): string {
  const env = Object.entries(plan.env).map(([k, v]) =>
    linux ? `${k}=${quote(v, true)}` : `set ${k}=${v}`,
  );
  const cmd = [plan.program, ...plan.args].map((a) => quote(a, linux)).join(" ");
  if (linux) return [...env.map((e) => `${e} \\`), cmd].join("\n");
  return [...env, cmd].join("\n");
}
