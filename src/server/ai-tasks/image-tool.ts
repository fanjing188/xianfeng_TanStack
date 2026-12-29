import { CreditSpendBudgetError } from '@/modules/credits/service';
import { toolError } from '@/components/tools/tool-api.server';

/** Translate the shared charge failure at the tool's HTTP boundary. */
export function imageToolCreditError(error: unknown) {
  if (error instanceof CreditSpendBudgetError)
    return toolError(error.code, 409);
  if (error instanceof Error && error.message === 'Insufficient credits')
    return toolError('insufficient_credits', 402);
}
