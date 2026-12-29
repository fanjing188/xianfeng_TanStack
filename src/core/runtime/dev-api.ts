import { fetchViteEnv } from 'nitro/vite/runtime';

export default async function devApi({ req }: { req: Request }) {
  const upstream = await fetchViteEnv('ssr', req);
  return closeDevResponse(upstream);
}

export function closeDevResponse(upstream: Response) {
  // The local Vite proxy can reuse an idle socket just as its worker closes it.
  // End this hop after the response. The proxy strips the hop-by-hop header.
  const response = new Response(upstream.body, upstream);
  response.headers.set('Connection', 'close');
  return response;
}
