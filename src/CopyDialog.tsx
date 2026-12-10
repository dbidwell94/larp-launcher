import { useEffect, useState } from "react";
import { displayName, type BuildView, type Settings } from "./api";
import { diffSettings } from "./settings";
import { Button, Select } from "./ui";

export function CopyDialog({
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
