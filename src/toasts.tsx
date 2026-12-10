import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { toAppError } from "./api";
import { Button, cx } from "./ui";

type Tone = "error" | "info" | "ok";

interface Toast {
  id: number;
  tone: Tone;
  message: string;
  detail: string | null;
  action?: { label: string; run: () => void };
}

interface Toaster {
  error: (e: unknown, action?: Toast["action"]) => void;
  info: (message: string, detail?: string | null, tone?: Tone, action?: Toast["action"]) => void;
}

const Ctx = createContext<Toaster>({ error: () => {}, info: () => {} });

export const useToasts = () => useContext(Ctx);

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const push = useCallback(
    (t: Omit<Toast, "id">) => {
      const id = nextId++;
      setToasts((all) => [...all.slice(-3), { ...t, id }]);
      // Errors stay until dismissed: they may need reading.
      if (t.tone !== "error") setTimeout(() => dismiss(id), 6000);
    },
    [dismiss],
  );

  const api: Toaster = {
    error: (e, action) => {
      const err = toAppError(e);
      push({ tone: "error", message: err.message, detail: err.detail, action });
    },
    info: (message, detail = null, tone = "info", action) => push({ tone, message, detail, action }),
  };

  return (
    <Ctx.Provider value={api}>
      {children}
      <div
        className="pointer-events-none fixed right-4 bottom-20 z-50 flex w-[380px] max-w-[calc(100vw-2rem)] flex-col gap-2"
        role="region"
        aria-live="polite"
        aria-label="Notifications"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            className={cx(
              "pointer-events-auto flex gap-3 rounded-lg border bg-panel px-4 py-3 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.7)]",
              t.tone === "error" ? "border-coral/50" : t.tone === "ok" ? "border-teal/40" : "border-line",
            )}
          >
            <span
              aria-hidden="true"
              className={cx(
                "mt-1.5 size-2 shrink-0 rounded-full",
                t.tone === "error" ? "bg-coral" : t.tone === "ok" ? "bg-teal" : "bg-sky",
              )}
            />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-ink">{t.message}</p>
              {t.detail && <p className="mt-0.5 text-[13px] break-words text-dim">{t.detail}</p>}
              {t.action && (
                <Button
                  variant="link"
                  className="mt-1"
                  onClick={() => {
                    t.action?.run();
                    dismiss(t.id);
                  }}
                >
                  {t.action.label}
                </Button>
              )}
            </div>
            <button
              className="-mt-1 -mr-1 size-6 shrink-0 rounded text-lg leading-none text-faint hover:bg-raised hover:text-ink"
              aria-label="Dismiss"
              onClick={() => dismiss(t.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
