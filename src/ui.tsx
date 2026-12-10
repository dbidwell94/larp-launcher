import { useEffect, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

type Variant = "default" | "quiet" | "primary" | "danger" | "link";

const VARIANTS: Record<Variant, string> = {
  default: "bg-raised text-ink border border-line hover:border-dim",
  quiet: "bg-transparent text-dim border border-transparent hover:text-ink hover:bg-raised",
  primary: "bg-sodium text-night font-semibold border border-sodium hover:bg-[#f6c25c]",
  danger: "bg-coral/15 text-coral border border-coral/40 hover:bg-coral/25",
  link: "bg-transparent text-sky underline-offset-2 hover:underline p-0! h-auto!",
};

export function Button({
  variant = "default",
  small,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean }) {
  return (
    <button
      {...rest}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-md whitespace-nowrap transition-colors",
        "disabled:opacity-40 disabled:pointer-events-none cursor-default",
        small ? "h-7 px-2.5 text-[13px]" : "h-8 px-3.5",
        VARIANTS[variant],
        className,
      )}
    />
  );
}

export const inputClass =
  "h-8 w-full min-w-0 rounded-md border border-line bg-night/60 px-2.5 text-ink placeholder:text-faint " +
  "hover:border-dim focus:border-sodium focus:outline-none";

export function Input({ className, mono, ...rest }: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  return <input spellCheck={false} {...rest} className={cx(inputClass, mono && "font-mono text-[13px]", className)} />;
}

export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...rest} className={cx(inputClass, "pr-7", className)} />;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
  compact,
}: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-line bg-night/60 p-0.5">
      {options.map(([v, text]) => {
        const on = v === value;
        return (
          <button
            key={v}
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(v)}
            className={cx(
              "rounded-[5px] transition-colors disabled:opacity-50",
              compact ? "h-7 px-2.5 text-[13px]" : "h-7 px-3",
              on ? "bg-raised text-ink shadow-[inset_0_0_0_1px_var(--color-line)]" : "text-dim hover:text-ink",
            )}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

export function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-line/70 py-6 first:border-t-0 first:pt-2">
      <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
      {note && <p className="mt-1 max-w-[68ch] text-[13px] text-dim">{note}</p>}
      <div className="mt-4 flex flex-col gap-3.5">{children}</div>
    </section>
  );
}

export function Field({
  label,
  help,
  code,
  children,
}: {
  label: string;
  help?: ReactNode;
  code?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(130px,200px)_1fr] items-start gap-x-6 max-[720px]:grid-cols-1 max-[720px]:gap-y-1.5">
      <div className="flex min-h-8 flex-col justify-center">
        <span className="text-ink">{label}</span>
        {code && <code className="font-mono text-[11px] text-faint">{code}</code>}
      </div>
      <div className="flex max-w-[560px] min-w-0 flex-col gap-1">
        {children}
        {help && <p className="text-[12.5px] text-dim">{help}</p>}
      </div>
    </div>
  );
}

export function InputRow({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-2">{children}</div>;
}

export interface Choice {
  value: string;
  label: string;
}

const CUSTOM = "__custom__";

/**
 * A list to choose from, with "" as the build's default and a way to type a
 * value the list does not have (builds accept values a newer list knows).
 */
export function ChoiceSelect({
  value,
  onChange,
  options,
  defaultLabel = "Default",
  allowCustom = true,
  customPlaceholder = "Value",
  label,
  mono,
}: {
  value: string;
  onChange: (v: string) => void;
  options: Choice[];
  defaultLabel?: string | null;
  allowCustom?: boolean;
  customPlaceholder?: string;
  label: string;
  mono?: boolean;
}) {
  const listed = value === "" ? defaultLabel !== null : options.some((o) => o.value === value);
  const [typing, setTyping] = useState(!listed);
  useEffect(() => {
    if (!listed) setTyping(true);
  }, [listed]);

  if (typing && allowCustom) {
    return (
      <div className="flex items-center gap-2">
        <Input
          mono={mono}
          autoFocus={listed}
          value={value}
          placeholder={customPlaceholder}
          aria-label={label}
          onChange={(e) => onChange(e.target.value)}
        />
        <Button
          variant="quiet"
          onClick={() => {
            setTyping(false);
            if (!options.some((o) => o.value === value)) onChange("");
          }}
        >
          List
        </Button>
      </div>
    );
  }
  return (
    <Select
      aria-label={label}
      className={mono ? "font-mono text-[13px]" : undefined}
      value={listed ? value : ""}
      onChange={(e) => (e.target.value === CUSTOM ? setTyping(true) : onChange(e.target.value))}
    >
      {defaultLabel !== null && <option value="">{defaultLabel}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
      {allowCustom && <option value={CUSTOM}>Other value…</option>}
    </Select>
  );
}

export interface PathChoice {
  path: string;
  label: string;
  note?: string;
  bad?: boolean;
}

const BROWSE = "__browse__";

/** A folder from those found on this computer, the automatic one, or one chosen. */
export function PathSelect({
  value,
  onChange,
  onBrowse,
  options,
  autoLabel,
  label,
}: {
  value: string;
  onChange: (path: string) => void;
  onBrowse: () => void;
  options: PathChoice[];
  autoLabel: string;
  label: string;
}) {
  const chosen = options.find((o) => o.path === value);
  return (
    <Select
      aria-label={label}
      value={value}
      onChange={(e) => (e.target.value === BROWSE ? onBrowse() : onChange(e.target.value))}
    >
      <option value="">{autoLabel}</option>
      {options.map((o) => (
        <option key={o.path} value={o.path}>
          {o.label}
          {o.note ? `  (${o.note})` : ""}
        </option>
      ))}
      {value && !chosen && <option value={value}>{value}</option>}
      <option value={BROWSE}>Choose a folder…</option>
    </Select>
  );
}

/** A modal over the window; Escape or a click outside closes it. */
export function Dialog({
  title,
  onClose,
  width = "w-[640px]",
  children,
}: {
  title: ReactNode;
  onClose: () => void;
  width?: string;
  children: ReactNode;
}) {
  const id = useId();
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
        aria-labelledby={id}
        className={cx(
          "flex max-h-[85vh] max-w-full flex-col rounded-xl border border-line bg-panel p-6 shadow-[0_24px_64px_-16px_rgb(0_0_0/0.8)]",
          width,
        )}
      >
        <h2 id={id} className="text-[17px] font-semibold">
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}
