import { useState } from "react";
import { displayName, type BuildView, type Settings } from "./api";
import { diffSettings, type Change } from "./settings";
import { Button, Dialog, Select } from "./ui";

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

  return (
    <Dialog title={`Copy settings to ${displayName(target)}`} onClose={onClose}>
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
        <ChangesTable changes={changes} after="After copying" />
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
    </Dialog>
  );
}

/** Settings as they are now and as they would be. */
export function ChangesTable({ changes, after }: { changes: Change[]; after: string }) {
  if (changes.length === 0) return <p className="text-dim">The settings are the same, so nothing would change.</p>;
  return (
    <table className="w-full border-collapse text-[13px]">
      <thead>
        <tr className="text-left text-dim">
          <th className="py-1.5 pr-3 font-normal">Setting</th>
          <th className="py-1.5 pr-3 font-normal">Now</th>
          <th className="py-1.5 font-normal">{after}</th>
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
  );
}
