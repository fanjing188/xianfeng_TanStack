import { useRef } from 'react';

// A delayed initial focus can move a fast user's typing to a different input.
// Focus the panel once unless the user or a password manager already chose a field.
export function useDialogFocus() {
  const ref = useRef<HTMLDivElement>(null);
  return {
    ref,
    initialFocus() {
      const node = ref.current;
      if (node && !node.contains(node.ownerDocument.activeElement))
        node.focus({ preventScroll: true });
      return false;
    },
  };
}
