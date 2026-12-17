import { publicTools } from './tools';

export const trafficPages = [
  '/',
  '/pricing',
  '/blog',
  ...publicTools.map((tool) => tool.path),
];
export const trafficBusinessEvents = [
  'upload_success',
  'generate_start',
  'generate_success',
  'plan_select',
  'begin_checkout',
  'purchase',
  'reward_claim',
] as const;
