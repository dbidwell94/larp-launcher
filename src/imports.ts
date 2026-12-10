import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { api, displayName, toAppError, type AppState } from "./api";
import { useToasts } from "./toasts";

export interface ImportJob {
  zip: string;
  done: number;
  total: number;
}

export function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

/** Unpacking build zips beside the listed builds, with progress for each. */
export function useImports(setState: (s: AppState) => void) {
  const toasts = useToasts();
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const busy = useRef(new Set<string>());

  useEffect(() => {
    const un = listen<ImportJob>("import-progress", (ev) => {
      setJobs((js) => js.map((j) => (j.zip === ev.payload.zip ? ev.payload : j)));
    });
    return () => {
      void un.then((f) => f());
    };
  }, []);

  async function importZip(zip: string, parent: string | null = null): Promise<void> {
    if (busy.current.has(zip)) return;
    busy.current.add(zip);
    setJobs((js) => [...js, { zip, done: 0, total: 0 }]);
    let askFolder = false;
    try {
      const s = await api.importZip(zip, parent);
      setState(s);
      const added = s.builds.find((b) => b.id === s.selected);
      toasts.info(`Added ${added ? displayName(added) : baseName(zip)}`, added ? `Unpacked into ${added.path}` : null, "ok");
    } catch (e) {
      const err = toAppError(e);
      if (err.kind === "noImportFolder") askFolder = true;
      else toasts.error(err);
    } finally {
      busy.current.delete(zip);
      setJobs((js) => js.filter((j) => j.zip !== zip));
    }
    if (askFolder) {
      const dir = await open({ directory: true, title: "Choose a folder to unpack builds into" });
      if (typeof dir === "string") await importZip(zip, dir);
    }
  }

  async function pickZip() {
    try {
      const picked = await open({
        multiple: true,
        title: "Choose larp build zips",
        filters: [{ name: "Zip files", extensions: ["zip", "ZIP"] }],
      });
      const zips = Array.isArray(picked) ? picked : typeof picked === "string" ? [picked] : [];
      for (const z of zips) await importZip(z);
    } catch (e) {
      toasts.error(e);
    }
  }

  return { jobs, importZip, pickZip };
}
