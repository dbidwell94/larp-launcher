import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ToastProvider } from "./toasts";
import "./styles.css";

// The web view's own menu (Reload, Back...) is not the launcher's. Text fields and selected
// text keep theirs, for copy and paste; development builds keep it all, for Inspect.
if (!import.meta.env.DEV) {
  document.addEventListener("contextmenu", (e) => {
    const t = e.target;
    const editable =
      t instanceof HTMLElement && (t.isContentEditable || t.closest("input, textarea, [contenteditable]") !== null);
    const selected = (window.getSelection()?.toString() ?? "") !== "";
    if (!editable && !selected) e.preventDefault();
  });
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ToastProvider>
        <App />
      </ToastProvider>
    </StrictMode>,
  );
}
