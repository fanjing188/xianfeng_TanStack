import { createFileRoute } from '@tanstack/react-router';
import { projectPublicConfig } from '@/server/public-config';

import { getAllConfigs } from '@/modules/config/service';
import { respData } from '@/lib/resp';

const noStore = {
  headers: {
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  },
};

async function GET() {
  return respData(projectPublicConfig(await getAllConfigs()), noStore);
}

export const Route = createFileRoute('/api/config/public')({
  server: {
    handlers: { GET },
  },
});
