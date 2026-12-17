const rules = [
  [/traffic/i, ['traffic']],
  [
    /guest-access|guest-ledger|guest-policy|server\/guest\/|api\/guest|use-visitor|promotionCampaign|promotionBudget|promotionReservation|riskEvent|riskRule/i,
    ['tasks', 'admin', 'payment', 'atomic'],
  ],
  [
    /tasks?|ai-tasks|taskRun|taskEvent|taskRequest|TaskRequest|TaskRun|TaskType/i,
    ['tasks'],
  ],
  [/admin|rbac|permission|auth\/|initial-role/i, ['admin']],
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
