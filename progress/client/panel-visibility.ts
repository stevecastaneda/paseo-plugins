import { useCallback, useEffect, useState } from "react";

// How many Progress panels each workspace has on screen in this window right now.
const showing = new Map<string, number>();
const listeners = new Set<() => void>();

export function isPanelShowing(workspaceId: string): boolean {
  return (showing.get(workspaceId) ?? 0) > 0;
}

export function onPanelVisibility(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Counts one panel as on screen until the returned function is called.
export function panelShown(workspaceId: string): () => void {
  change(workspaceId, 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    change(workspaceId, -1);
  };
}

function change(workspaceId: string, by: number) {
  const count = (showing.get(workspaceId) ?? 0) + by;
  if (count > 0) showing.set(workspaceId, count);
  else showing.delete(workspaceId);
  for (const listener of listeners) listener();
}

// Paseo tells panels nothing about being hidden, but on web it hides them with
// display: none, which lays them out at width 0. Native hides some panels
// without changing their size, so the pill ignores this there. The panel also
// stops reading while it's hidden: the desktop and web apps keep up to 10
// recent workspaces mounted out of sight.
export function usePanelOnScreen(workspaceId: string): { onScreen: boolean; reportWidth: (width: number) => void } {
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => (onScreen ? panelShown(workspaceId) : undefined), [workspaceId, onScreen]);
  return { onScreen, reportWidth: useCallback((width: number) => setOnScreen(width > 0), []) };
}
