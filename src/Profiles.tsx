import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { useEffect, useState } from "react";
import { api, toAppError, type AppState, type BuildView, type Profile, type Settings, type Shared } from "./api";
import { ChangesTable } from "./CopyDialog";
import { diffSettings } from "./settings";
import { useToasts } from "./toasts";
import { Button, Dialog, Input, Section, cx, inputClass } from "./ui";

const CODE_START = "larp";

/** Puts a share code on the clipboard and says so. */
export function useCopyCode() {
  const toasts = useToasts();
  return async (code: () => Promise<string>, what: string) => {
    try {
      await writeText(await code());
      toasts.info(`Share code for ${what} copied`, "Send it to someone; they paste it with Paste share code.", "ok");
    } catch (e) {
      toasts.error(e);
    }
  };
}

interface Props {
  build: BuildView;
  state: AppState;
  setState: (s: AppState) => void;
  /** Saves the settings being edited, so they are what gets saved or replaced. */
  flush: () => Promise<void>;
  onReplaced: () => void;
}

/** Named settings kept by the launcher, for any build. */
export function ProfilesSection({ build, state, setState, flush, onReplaced }: Props) {
  const toasts = useToasts();
  const copyCode = useCopyCode();
  const [name, setName] = useState("");

  async function run(job: () => Promise<AppState>, done?: string, detail?: string) {
    try {
      setState(await job());
      if (done) toasts.info(done, detail ?? null, "ok");
      return true;
    } catch (e) {
      toasts.error(e);
      return false;
    }
  }

  async function saveNew() {
    await flush();
    if (await run(() => api.saveProfile(build.id, name), `Saved as ${name.trim()}`)) setName("");
  }

  return (
    <Section
      title="Saved settings"
      note="Keep settings under a name to come back to, or to use on another build. Share codes leave folders out, so they work on any computer."
    >
      {state.profiles.length > 0 && (
        <ul className="flex flex-col divide-y divide-line/70 rounded-lg border border-line/70">
          {state.profiles.map((p) => (
            <ProfileRow
              key={p.id}
              profile={p}
              onApply={async () => {
                await flush();
                if (await run(() => api.applyProfile(p.id, build.id), `${p.name} applied`, "Use Revert at the top to go back.")) {
                  onReplaced();
                }
              }}
              onCopy={() => copyCode(() => api.profileShareCode(p.id), p.name)}
              onUpdate={async () => {
                await flush();
                await run(() => api.updateProfile(p.id, build.id), `${p.name} now holds these settings`);
              }}
              onRename={(n) => run(() => api.renameProfile(p.id, n))}
              onDelete={() => run(() => api.deleteProfile(p.id), `${p.name} deleted`)}
            />
          ))}
        </ul>
      )}
      <form
        className="flex max-w-[560px] items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void saveNew();
        }}
      >
        <Input
          aria-label="Name for these settings"
          placeholder="Name, as Smooth 60 fps"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" disabled={!name.trim()}>
          Save current settings
        </Button>
      </form>
    </Section>
  );
}

function ProfileRow({
  profile,
  onApply,
  onCopy,
  onUpdate,
  onRename,
  onDelete,
}: {
  profile: Profile;
  onApply: () => void;
  onCopy: () => void;
  onUpdate: () => void;
  onRename: (name: string) => Promise<boolean>;
  onDelete: () => void;
}) {
  const [mode, setMode] = useState<"idle" | "renaming" | "deleting" | "updating">("idle");
  const [name, setName] = useState(profile.name);

  if (mode === "renaming") {
    return (
      <li className="px-3 py-2">
        <form
          className="flex items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await onRename(name)) setMode("idle");
          }}
        >
          <Input
            autoFocus
            aria-label="New name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setName(profile.name);
                setMode("idle");
              }
            }}
          />
          <Button type="submit" small disabled={!name.trim()}>
            Rename
          </Button>
          <Button
            type="button"
            small
            variant="quiet"
            onClick={() => {
              setName(profile.name);
              setMode("idle");
            }}
          >
            Cancel
          </Button>
        </form>
      </li>
    );
  }

  const confirm = (text: string, yes: string, danger: boolean, act: () => void) => (
    <div className="flex items-center gap-2">
      <span className="text-[13px] text-dim">{text}</span>
      <Button
        small
        variant={danger ? "danger" : "default"}
        onClick={() => {
          setMode("idle");
          act();
        }}
      >
        {yes}
      </Button>
      <Button small variant="quiet" onClick={() => setMode("idle")}>
        Cancel
      </Button>
    </div>
  );

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2">
      <div className="min-w-0">
        <div className="truncate text-ink">{profile.name}</div>
        <div className="text-[12px] text-dim">
          {profile.folders ? "Saved here, with folders" : "From a share code, keeps each build's folders"}
          {profile.savedAt ? ` · ${new Date(profile.savedAt * 1000).toLocaleDateString()}` : ""}
        </div>
      </div>
      {mode === "deleting" ? (
        confirm(`Delete ${profile.name}?`, "Delete", true, onDelete)
      ) : mode === "updating" ? (
        confirm("Replace with the current settings?", "Replace", false, onUpdate)
      ) : (
        <div className="flex flex-wrap items-center gap-1">
          <Button small onClick={onApply}>
            Apply
          </Button>
          <Button small variant="quiet" onClick={onCopy}>
            Copy share code
          </Button>
          <Button small variant="quiet" onClick={() => setMode("updating")}>
            Update
          </Button>
          <Button small variant="quiet" onClick={() => setMode("renaming")}>
            Rename
          </Button>
          <Button small variant="quiet" className="hover:text-coral" onClick={() => setMode("deleting")}>
            Delete
          </Button>
        </div>
      )}
    </li>
  );
}

/** Reads a share code: shows what it changes, then applies it to the build or saves it. */
export function PasteDialog({
  draft,
  onClose,
  onApply,
  onSave,
}: {
  draft: Settings;
  onClose: () => void;
  onApply: (code: string) => void;
  onSave: (code: string, name: string) => Promise<boolean>;
}) {
  const [code, setCode] = useState("");
  const [shared, setShared] = useState<Shared | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");

  // A share code already on the clipboard is filled in.
  useEffect(() => {
    readText()
      .then((t) => {
        if (t.trim().startsWith(CODE_START)) setCode((c) => c || t.trim());
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!code.trim()) {
      setShared(null);
      setError(null);
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      api
        .readShareCode(code)
        .then((s) => {
          if (!live) return;
          setShared(s);
          setError(null);
          setName((n) => n || s.name);
        })
        .catch((e) => {
          if (!live) return;
          setShared(null);
          setError(toAppError(e).message);
        });
    }, 150);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [code]);

  const changes = shared ? diffSettings(draft, { ...draft, ...shared.settings }) : [];

  return (
    <Dialog title="Paste share code" onClose={onClose}>
      <label className="mt-4 flex flex-col gap-1.5">
        <span className="text-[13px] text-dim">Share code</span>
        <textarea
          autoFocus
          spellCheck={false}
          rows={3}
          value={code}
          placeholder="larp1.…"
          onChange={(e) => setCode(e.target.value)}
          className={cx(inputClass, "h-auto resize-none py-1.5 font-mono text-[12px] break-all")}
        />
      </label>
      {error && <p className="mt-2 text-[13px] text-coral">{error}</p>}
      {shared && (
        <>
          <p className="mt-3 text-[13px] text-dim">
            {shared.name ? (
              <>
                <strong className="font-semibold text-ink">{shared.name}</strong>.{" "}
              </>
            ) : null}
            Folders are not part of share codes; this build keeps its own.
          </p>
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
            <ChangesTable changes={changes} after="With the code" />
          </div>
          <form
            className="mt-4 flex items-center gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await onSave(code, name)) onClose();
            }}
          >
            <Input aria-label="Name to save it under" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" disabled={!name.trim()}>
              Save for later
            </Button>
          </form>
        </>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!shared || changes.length === 0} onClick={() => onApply(code)}>
          Apply to this build
        </Button>
      </div>
    </Dialog>
  );
}
