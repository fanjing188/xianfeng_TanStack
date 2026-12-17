import { useState } from 'react';
import { Gift } from 'lucide-react';

import { m } from '@/paraglide/messages.js';
import { useRewards } from '@/hooks/use-rewards';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

import { RewardsCenter } from './rewards-center';

export function RewardsTrigger({
  inline = false,
  onEvent,
}: {
  inline?: boolean;
  onEvent?: (event: 'open' | 'claim' | 'error') => void;
}) {
  const { query, available } = useRewards();
  const [open, setOpen] = useState(false);
  if (!open && (!query.data?.offers.length || (inline && !available)))
    return null;
  return (
    <>
      <button
        type="button"
        data-testid={inline ? 'reward-offer' : 'rewards-open'}
        aria-label={inline ? m['rewards.offer']() : m['rewards.title']()}
        onClick={() => {
          setOpen(true);
          onEvent?.('open');
        }}
        className="hover:bg-muted relative inline-flex min-h-9 min-w-9 items-center justify-center gap-2 rounded-full px-2 text-sm font-medium"
      >
        <Gift className="size-5" />
        {inline
          ? m['rewards.offer']()
          : available && (
              <span className="ring-background absolute top-1 right-1 size-2 rounded-full bg-red-500 ring-2" />
            )}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-h-[85dvh] overflow-y-auto sm:max-w-lg"
          aria-describedby={undefined}
        >
          <DialogTitle>{m['rewards.title']()}</DialogTitle>
          <RewardsCenter onEvent={onEvent} />
        </DialogContent>
      </Dialog>
    </>
  );
}
