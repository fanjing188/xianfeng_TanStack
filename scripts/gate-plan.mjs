const activitySuites = ['activities', 'payment', 'atomic'];
const googleTrafficSuites = ['traffic', 'traffic:google'];

const rules = [
  [/traffic/i, ['traffic']],
  [
    /(?:^|[^a-z0-9])(?:traffic[-_./]google|google[-_]traffic)(?![a-z0-9])|googleTrafficSync|trafficGoogleSync|googleSync/i,
    googleTrafficSuites,
  ],
  [
    /\/traffic\/(?:ga-report|search-console|sync-storage)\b|\/-?traffic-(?:connections|sync|ga|search)\b|\b(?:bootstrap-google-sync|rbac-google-sync-bootstrap)\b/i,
    googleTrafficSuites,
  ],
  [
    /guest-access|guest-ledger|guest-policy|server\/guest\/|api\/guest|use-visitor|promotionCampaign|promotionBudget|promotionReservation|riskEvent|riskRule/i,
    ['tasks', 'admin', 'payment', 'atomic'],
  ],
  [
    /\/-?(?:activity(?:-[\w-]+)?|activities|admin-activity-writes|(?:(?:use|verify|upgrade)-)?rewards?(?:-[\w-]+)?|signup-(?:bonus|window)|pack-(?:promos?|offers?))(?=[./'"`\s]|$)/i,
    activitySuites,
  ],
  [
    /activity[_-]?(?:engine|type|risk|expiry|timing)|activityScopeGuard|reward[_-]?(?:campaign|claim|policy|config|edit|ref|dailyUsage)|claimReward|rewards[._/]|risk(?:Event|Rule)|daily_checkin|once_claim/i,
    activitySuites,
  ],
  [
    /signup[_-]?(?:bonus|window|active|schema|timing)|initial_credits_(?:start|end|enabled|amount|valid_days)|pack[_-]?(?:promo|offer|bonus|checkout(?:Quote|Terms))|promotions\.pack\.|promotion(?:Campaign|Budget|Reservation|Usage)/i,
    activitySuites,
  ],
  [
    /tasks?|ai-tasks|taskRun|taskEvent|taskRequest|TaskRequest|TaskRun|TaskType/i,
    ['tasks'],
  ],
  [/admin|rbac|permission|auth\/|initial-role/i, ['admin']],
  [
    /activity[_-]?(?:engine|type|risk)|\/api\/traffic-google\b|\/traffic\/google-(?:connection|http)\b|\bbootstrap-google-sync\b/i,
    ['admin'],
  ],
  [
    /payment|pricing|credits?|subscriptions?|refund|checkout|webhook|orders?|atomic|planConsume|planRevoke/i,
    ['payment', 'atomic'],
  ],
  [/guest-posts?/i, ['guest-posts', 'payment', 'atomic']],
  [
    /ai-tasks|moderation|core\/ai\/|image-providers|submitModeratedTask/i,
    ['tasks', 'ai', 'moderation', 'atomic', 'payment'],
  ],
  [/storage|upload/i, ['moderation']],
  [
    /site-ops|site_ops|server\/ops\/|api\/admin\/ops|scheduler(?:-plugin)?\.ts|server-scheduler|ops-(?:discovery|onboarding)|launch-settings/i,
    ['ops'],
  ],
];

export function gatePlan(changes, all = false) {
  const suites = new Set();
  for (const { file, source } of changes) {
    if (
      /^(src\/config\/db\/schema\.|src\/core\/db\/|scripts\/(gate-plan|check-gates|contracts|check-contracts|arch|check-arch)|\.husky\/|package\.json$|pnpm-lock\.yaml$)/.test(
        file
      )
    )
      all = true;
    if (!/^(src|scripts|tests)\//.test(file)) continue;
    for (const [pattern, tests] of rules) {
      if (pattern.test(file + '\n' + source))
        for (const name of tests) suites.add(name);
    }
  }
  return all ? [...new Set(rules.flatMap(([, tests]) => tests))] : [...suites];
}

export function gateCommands(suites) {
  return [
    'check:guides',
    'check:tasks',
    'check:contracts',
    'check:arch',
    'design:check',
    'test:gates',
    'test:product',
    ...new Set(suites.map((name) => 'test:' + name)),
  ];
}

// Hooks export the parent repository and index even when a child changes cwd.
// Only explicitly invoked suites may opt into D1 or PostgreSQL.
export function gateEnvironment(parent) {
  const env = { ...parent, DATABASE_PROVIDER: 'sqlite', NODE_ENV: 'test' };
  for (const key of Object.keys(env))
    if (key.startsWith('GIT_')) delete env[key];
  delete env.ACTIVITY_TEST_PG_URL;
  delete env.ATOMIC_PG_URL;
  delete env.ATOMIC_D1;
  delete env.DATABASE_URL;
  delete env.ENV_FILE;
  return env;
}
