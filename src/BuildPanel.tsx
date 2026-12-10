import { openPath } from "@tauri-apps/plugin-opener";
import { useEffect, useState, type ReactNode } from "react";
import { api, displayName, toAppError, type AppState, type BuildView, type DeleteInfo, type Plan } from "./api";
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
  const [deleting, setDeleting] = useState<DeleteInfo | "loading" | null>(null);
  const [trashFailed, setTrashFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setDeleting(null);
    setTrashFailed(null);
    setConfirmRemove(false);
  }, [build.id]);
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

  async function askDelete() {
    setConfirmRemove(false);
    setTrashFailed(null);
    setDeleting("loading");
    try {
      setDeleting(await api.deleteInfo(build.id));
    } catch (e) {
      setDeleting(null);
      toasts.error(e);
    }
  }

  async function deleteBuild(permanent: boolean) {
    const name = displayName(build);
    setBusy(true);
    try {
      setState(await api.deleteBuild(build.id, permanent));
      toasts.info(permanent ? `Deleted ${name}` : `Moved ${name} to the trash`, permanent ? null : "It can be restored from there.", "ok");
    } catch (e) {
      const err = toAppError(e);
      if (err.kind === "trashFailed") setTrashFailed(err.detail ?? err.message);
      else toasts.error(err);
    } finally {
      setBusy(false);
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

      <Section
        title="Remove or delete"
        note="Removing forgets this build and its launcher settings and leaves its folder alone. Deleting also moves the folder to the trash."
      >
        {deleting ? (
          deleting === "loading" ? (
            <p className="text-dim">Looking in the folder…</p>
          ) : (
            <div className="flex flex-col gap-3">
              <p>
                <span className="font-mono text-[12.5px] break-all">{deleting.path}</span>
                <span className="text-dim">
                  {" "}
                  ({deleting.files.toLocaleString()} files, {formatSize(deleting.bytes)})
                </span>
              </p>
              {deleting.inside.length > 0 && (
                <div className="rounded-md border border-coral/40 bg-coral/10 px-3 py-2">
                  <p className="font-semibold text-coral">This also deletes data kept in the build's folder:</p>
                  <ul className="mt-1 list-disc pl-5">
                    {deleting.inside.map((i) => (
                      <li key={i.path}>
                        {i.what} <span className="font-mono text-[12px] text-dim break-all">{i.path}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-dim">To keep saves, copy them to another build under Saves first.</p>
                </div>
              )}
              {deleting.blocked ? (
                <p className="rounded-md border border-sodium/30 bg-sodium/10 px-3 py-2">{deleting.blocked}</p>
              ) : trashFailed ? (
                <p className="rounded-md border border-coral/40 bg-coral/10 px-3 py-2">
                  It could not go to the trash: {trashFailed}
                </p>
              ) : null}
              <div className="flex gap-2">
                {!deleting.blocked &&
                  (trashFailed ? (
                    <Button variant="danger" onClick={() => deleteBuild(true)} disabled={busy}>
                      {busy ? "Deleting…" : "Delete permanently"}
                    </Button>
                  ) : (
                    <Button variant="danger" onClick={() => deleteBuild(false)} disabled={busy || build.running}>
                      {busy ? "Moving to the trash…" : `Move ${displayName(build)} to the trash`}
                    </Button>
                  ))}
                <Button variant="quiet" onClick={() => setDeleting(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )
        ) : confirmRemove ? (
          <div className="flex gap-2">
            <Button variant="danger" onClick={remove}>
              Remove {displayName(build)}
            </Button>
            <Button variant="quiet" onClick={() => setConfirmRemove(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Button onClick={() => setConfirmRemove(true)} disabled={build.running}>
              Remove from list…
            </Button>
            <Button variant="danger" onClick={askDelete} disabled={build.running}>
              Delete from disk…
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

function formatSize(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(0)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}
