import type { ComponentProps } from 'react';

import { m } from '@/paraglide/messages.js';
import { DialogContent as Content } from '@/components/ui/dialog';

export function DialogContent(props: ComponentProps<typeof Content>) {
  return <Content closeLabel={m['common.action.close']()} {...props} />;
}
