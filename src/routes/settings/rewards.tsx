import { createFileRoute } from '@tanstack/react-router';

import { m } from '@/paraglide/messages.js';
import { RewardsCenter } from '@/components/rewards-center';

export const Route = createFileRoute('/settings/rewards')({
  component: () => (
    <section className="mx-auto w-full max-w-2xl space-y-6 p-4">
      <h1 className="text-2xl font-semibold">{m['rewards.title']()}</h1>
      <RewardsCenter history />
    </section>
  ),
});
