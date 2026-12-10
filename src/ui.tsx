import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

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
