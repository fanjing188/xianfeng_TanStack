import { useRef } from 'react';

// Initial focus runs after the dialog mounts. Keep any field already selected.
export function focusDialogPanel(node: HTMLDivElement | null) {
  if (node && !node.contains(node.ownerDocument.activeElement))
    node.focus({ preventScroll: true });
  return false;
}

export function useDialogFocus() {
  const ref = useRef<HTMLDivElement>(null);
  return { ref, initialFocus: () => focusDialogPanel(ref.current) };
}
