import { useEffect, useState } from "react";
import { api, displayName, type AppState, type BuildView, type SavesInfo } from "./api";
import { useToasts } from "./toasts";
import { Button, Field, PathSelect, Section, Select } from "./ui";

interface Props {
  build: BuildView;
  state: AppState;
  value: string;
  savedKey: string;
  onChange: (savesDir: string) => void;
  onBrowse: () => void;
}

/** Where a build keeps its saves, who else uses that folder, and copying saves over from another build. */
export function SavesSection({ build, state, value, savedKey, onChange, onBrowse }: Props) {
  const toasts = useToasts();
  const [info, setInfo] = useState<SavesInfo | null>(null);
  const [reload, setReload] = useState(0);
  const [copyFrom, setCopyFrom] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .savesInfo(build.id)
      .then((i) => live && setInfo(i))
      .catch((e) => live && toasts.error(e));
    return () => {
      live = false;
    };
  }, [build.id, savedKey, state.builds.length, reload]);

  // Builds whose saves are elsewhere, to copy from.
  const sources = state.builds.filter((b) => b.id !== build.id && !info?.sharedWith.includes(displayName(b)));
  useEffect(() => {
    if (!sources.some((b) => b.id === copyFrom)) setCopyFrom(sources[0]?.id ?? "");
  }, [sources.length, build.id]);

  async function copy() {
    setBusy(true);
    try {
      const r = await api.copySaves(copyFrom, build.id);
      const from = state.builds.find((b) => b.id === copyFrom);
      toasts.info(
        `Copied saves from ${from ? displayName(from) : "the other build"}`,
        r.backups.length ? `The saves that were here are kept in ${r.backups.join(", ")}.` : null,
        "ok",
      );
      setConfirming(false);
      setReload((n) => n + 1);
    } catch (e) {
      toasts.error(e);
    } finally {
      setBusy(false);
    }
  }

  const shared = info?.sharedWith ?? [];
  return (
    <Section
      title="Saves"
      note="Builds that use the same folder share their saves and the game's own settings (the F10 menu). Two of them cannot run at once."
    >
      <Field label="Saves folder" code="LARP_DATA_DIR">
        <PathSelect
          label="Saves folder"
          value={value}
          autoLabel={info ? `This build's own: ${info.auto}` : "This build's own"}
          options={(info?.others ?? []).map((o) => ({ path: o.path, label: o.path, note: `used by ${o.usedBy.join(", ")}` }))}
          onChange={onChange}
          onBrowse={onBrowse}
        />
        {info && (
          <p className="text-[12.5px] text-dim">
            {shared.length > 0 ? `Shared with ${shared.join(", ")}.` : "No other listed build uses this folder."}
          </p>
        )}
      </Field>

      <Field label="In this folder">
        <div className="flex min-h-8 flex-col justify-center gap-1">
          {!info ? (
            <span className="text-dim">Looking…</span>
          ) : info.titles.length === 0 ? (
            <span className="text-dim">{info.exists ? "No saves yet." : "No saves yet: the folder is made at the first start."}</span>
          ) : (
            info.titles.map((t) => (
              <p key={t.title}>
                {t.files.toLocaleString()} save {t.files === 1 ? "file" : "files"}, {formatBytes(t.bytes)}
                {t.newest ? `, last saved ${new Date(t.newest * 1000).toLocaleString()}` : ""}
                {t.backups.length > 0 && (
                  <span className="text-dim">
                    {" "}
                    ({t.backups.length} earlier {t.backups.length === 1 ? "copy" : "copies"} kept beside them)
                  </span>
                )}
              </p>
            ))
          )}
        </div>
      </Field>

      {sources.length > 0 && (
        <Field
          label="Copy saves"
          help="Copies another build's saves here and keeps this folder's own beside them (saves-before-copy-<time>). The game's settings are not copied."
        >
          {confirming ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" onClick={copy} disabled={busy || build.running}>
                {busy ? "Copying…" : "Copy and keep the current saves aside"}
              </Button>
              <Button variant="quiet" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} aria-label="Copy saves from">
                {sources.map((b) => (
                  <option key={b.id} value={b.id}>
                    {displayName(b)}
                  </option>
                ))}
              </Select>
              <Button onClick={() => setConfirming(true)} disabled={!copyFrom || build.running}>
                Copy saves from it…
              </Button>
            </div>
          )}
        </Field>
      )}
    </Section>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
