export const edgeAgents = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  'Claude-SearchBot',
  'Claude-User',
  'ClaudeBot',
  'PerplexityBot',
  'Perplexity-User',
  'CCBot',
  'Bytespider',
  'Meta-ExternalAgent',
] as const;
export type EdgeReport = {
  family: string;
  state: 'off' | 'ready' | 'partial' | 'unavailable';
  since: string;
  until: string;
  requests: number | null;
  hits: number | null;
  denied: number | null;
  blocks: number | null;
  challenges: number | null;
};
