import { availableMonitors, primaryMonitor } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { api, type EnvVar, type ProtonInfo, type ProtonVersion } from "./api";
import { useToasts } from "./toasts";
import { Button, ChoiceSelect, Input, InputRow, Select, cx, type Choice } from "./ui";
import { VAR_SECTIONS, VARS, choiceLabel, varInfo, type VarInfo } from "./vars";

/** Sizes and names of the connected monitors, to mark them in the lists. */
export function useMonitors() {
  const [monitors, setMonitors] = useState<{ name: string; size: string }[]>([]);
  useEffect(() => {
    // larp numbers monitors primary first, then left to right.
    Promise.all([availableMonitors(), primaryMonitor()])
      .then(([ms, primary]) => {
        const isPrimary = (m: (typeof ms)[number]) =>
          primary !== null && m.name === primary.name && m.position.x === primary.position.x;
        const sorted = [...ms].sort(
          (a, b) => Number(isPrimary(b)) - Number(isPrimary(a)) || a.position.x - b.position.x,
        );
        setMonitors(sorted.map((m) => ({ name: m.name ?? "", size: `${m.size.width}x${m.size.height}` })));
      })
      .catch(() => setMonitors([]));
  }, []);
  return monitors;
}

function shortDefault(info: VarInfo): string {
  const d = info.default.trim();
  return d && d.length <= 28 ? `Default (${d})` : "Default";
}

/** The choices of a known variable, with the connected monitors marked. */
function choicesFor(info: VarInfo, monitors: { name: string; size: string }[]): Choice[] {
  const list = info.choices.map((c) => ({ value: c, label: choiceLabel(info, c) }));
  if (info.key === "LARP_RESOLUTION") {
    const sizes = new Set(monitors.map((m) => m.size));
    const extra = [...sizes].filter((s) => !info.choices.includes(s)).map((s) => ({ value: s, label: s }));
    return [...extra, ...list].map((c) => (sizes.has(c.value) ? { ...c, label: `${c.label} (your monitor)` } : c));
  }
  if (info.key === "LARP_MONITOR" && monitors.length > 0) {
    return [
      { value: "auto", label: "auto (the primary monitor)" },
      ...monitors.map((m, i) => ({ value: String(i + 1), label: `${i + 1}: ${m.name || "Monitor"} ${m.size}` })),
    ];
  }
  return list;
}

/** One known variable's value: a list when it has a set of values, text otherwise. */
export function VarValue({
  info,
  value,
  onChange,
  defaultLabel,
}: {
  info: VarInfo;
  value: string;
  onChange: (v: string) => void;
  defaultLabel?: string;
}) {
  const monitors = useMonitors();
  const toasts = useToasts();
  if (info.kind === "choice" || info.kind === "bool") {
    return (
      <ChoiceSelect
        label={info.key}
        value={value}
        onChange={onChange}
        options={choicesFor(info, monitors)}
        defaultLabel={defaultLabel ?? shortDefault(info)}
      />
    );
  }
  const listId = `vals-${info.key}`;
  return (
    <InputRow>
      <Input
        mono
        list={info.choices.length ? listId : undefined}
        value={value}
        placeholder={info.values || "Value"}
        aria-label={info.key}
        onChange={(e) => onChange(e.target.value)}
      />
      {info.choices.length > 0 && (
        <datalist id={listId}>
          {info.choices.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      )}
      {info.kind === "path" && (
        <Button
          variant="quiet"
          onClick={() =>
            open({ directory: true, title: info.key })
              .then((d) => typeof d === "string" && onChange(d))
              .catch((e) => toasts.error(e))
          }
        >
          Browse
        </Button>
      )}
    </InputRow>
  );
}

const OTHER = "__other__";

/** Variables of the env list: a known one picked by name, or any other typed in. */
export function EnvTable({
  rows,
  exclude,
  onChange,
  onRemove,
  onAdd,
}: {
  rows: { e: EnvVar; i: number }[];
  exclude: Set<string>;
  onChange: (i: number, row: EnvVar) => void;
  onRemove: (i: number) => void;
  onAdd: () => void;
}) {
  const used = new Set(rows.map(({ e }) => e.key));
  return (
    <div className="flex flex-col gap-3">
      {rows.map(({ e, i }) => (
        <EnvRow
          key={i}
          row={e}
          used={used}
          exclude={exclude}
          onChange={(row) => onChange(i, row)}
          onRemove={() => onRemove(i)}
        />
      ))}
      <div>
        <Button variant="quiet" onClick={onAdd} className="-ml-3">
          Add variable
        </Button>
      </div>
    </div>
  );
}

function EnvRow({
  row,
  used,
  exclude,
  onChange,
  onRemove,
}: {
  row: EnvVar;
  used: Set<string>;
  exclude: Set<string>;
  onChange: (row: EnvVar) => void;
  onRemove: () => void;
}) {
  const info = varInfo(row.key);
  const [typingName, setTypingName] = useState(row.key !== "" && !info);
  return (
    <div className={cx("flex flex-col gap-1", !row.enabled && "opacity-55")}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2">
        <input
          type="checkbox"
          className="mt-2 size-4 accent-sodium"
          checked={row.enabled}
          aria-label={`Use ${row.key || "this variable"}`}
          onChange={(ev) => onChange({ ...row, enabled: ev.target.checked })}
        />
        {typingName ? (
          <InputRow>
            <Input
              mono
              autoFocus={row.key === ""}
              value={row.key}
              placeholder="NAME"
              aria-label="Variable name"
              onChange={(ev) => onChange({ ...row, key: ev.target.value.replace(/[^A-Za-z0-9_]/g, "").toUpperCase() })}
            />
            <Button variant="quiet" small className="h-8!" onClick={() => setTypingName(false)}>
              List
            </Button>
          </InputRow>
        ) : (
          <Select
            aria-label="Variable"
            className="font-mono text-[13px]"
            value={row.key}
            onChange={(ev) =>
              ev.target.value === OTHER ? setTypingName(true) : onChange({ ...row, key: ev.target.value, value: "" })
            }
          >
            <option value="">Choose a variable…</option>
            {VAR_SECTIONS.map((section) => (
              <optgroup key={section} label={section}>
                {VARS.filter((v) => v.section === section && !exclude.has(v.key) && (v.key === row.key || !used.has(v.key))).map(
                  (v) => (
                    <option key={v.key} value={v.key}>
                      {v.key}
                    </option>
                  ),
                )}
              </optgroup>
            ))}
            <option value={OTHER}>Other variable…</option>
          </Select>
        )}
        {info ? (
          <VarValue info={info} value={row.value} defaultLabel="Not set" onChange={(value) => onChange({ ...row, value })} />
        ) : (
          <Input
            mono
            value={row.value}
            placeholder="value (empty unsets it)"
            aria-label="Value"
            disabled={!row.key}
            onChange={(ev) => onChange({ ...row, value: ev.target.value })}
          />
        )}
        <Button variant="quiet" small className="h-8!" aria-label={`Remove ${row.key || "variable"}`} onClick={onRemove}>
          Remove
        </Button>
      </div>
      {info?.about && <p className="pl-6 text-[12.5px] text-dim">{info.about}</p>}
    </div>
  );
}

/** "Run through": the wrapper tools found on this computer as switches, and any other words. */
export function RunThrough({
  value,
  tools,
  onChange,
}: {
  value: string;
  tools: string[];
  onChange: (v: string) => void;
}) {
  const words = value.trim() ? value.trim().split(/\s+/) : [];
  const on = new Set(words.filter((w) => tools.includes(w)));
  const rest = words.filter((w) => !tools.includes(w)).join(" ");
  const join = (set: Set<string>, extra: string) =>
    [...tools.filter((t) => set.has(t)), extra.trim()].filter(Boolean).join(" ");
  return (
    <div className="flex flex-col gap-2">
      {tools.length > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {tools.map((t) => (
            <label key={t} className="flex min-h-8 items-center gap-2 font-mono text-[13px]">
              <input
                type="checkbox"
                className="size-4 accent-sodium"
                checked={on.has(t)}
                onChange={(e) => {
                  const next = new Set(on);
                  if (e.target.checked) next.add(t);
                  else next.delete(t);
                  onChange(join(next, rest));
                }}
              />
              {t}
            </label>
          ))}
        </div>
      )}
      <Input
        mono
        value={rest}
        placeholder={tools.length ? "Other command, as gamescope -f --" : "Command, as gamemoderun"}
        aria-label="Other command to run through"
        onChange={(e) => onChange(join(on, e.target.value))}
      />
    </div>
  );
}

const BROWSE = "__browse__";

export function ProtonPicker({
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
      <p className={cx("text-[12.5px]", tone)}>{note}</p>
    </>
  );
}

export function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}
