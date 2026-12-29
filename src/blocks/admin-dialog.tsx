import type { ComponentProps, ReactElement, ReactNode } from 'react';

import { m } from '@/paraglide/messages.js';
import { useDialogFocus } from '@/hooks/use-dialog-focus';
import {
  DialogContent as Content,
  Dialog,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

export function DialogContent(
  props: Omit<ComponentProps<typeof Content>, 'ref' | 'initialFocus'>
) {
  const focus = useDialogFocus();
  return (
    <Content closeLabel={m['common.action.close']()} {...props} {...focus} />
  );
}

export function AdminDetailDialog({
  trigger,
  title,
  children,
}: {
  trigger: ReactElement;
  title: string;
  children: ReactNode;
}) {
  return (
    <Dialog>
      <DialogTrigger render={trigger} />
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[90dvh] flex-col gap-3 sm:max-w-2xl"
      >
        <DialogTitle className="pr-8 leading-snug wrap-anywhere">
          {title}
        </DialogTitle>
        <div className="-mx-1 min-h-0 overflow-y-auto overscroll-contain px-1 py-1">
          {children}
        </div>
      </DialogContent>
    </Dialog>
  );
}
