import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createServerFn } from '@tanstack/react-start';
import { capabilities } from '@/product/capabilities';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';

import { useSession } from '@/core/auth/client';
import { useRouter } from '@/core/i18n/navigation';
import {
  PAYMENT_PROVIDERS,
  type PaymentProvider,
} from '@/config/payment-providers';
import type { PublicPricingProduct } from '@/config/pricing';
import { apiPost } from '@/lib/api-client';
import { packCheckoutQuote, type PackOffer } from '@/lib/pack-promo';
import { currentPathWithQuery } from '@/lib/redirect';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { useCheckoutRestoration } from '@/hooks/use-pack-offers';
import { usePublicConfig } from '@/hooks/use-public-config';
import { useVisitor } from '@/hooks/use-visitor';
import { PaymentProviderModal } from '@/components/payment-provider-modal';
import {
  PricingTable,
  type PricingGroup,
  type PricingPlan,
} from '@/components/pricing-table';
import { Button } from '@/components/ui/button';

export const getPublicPricing = createServerFn({ method: 'GET' }).handler(
  async () => {
    if (!capabilities.billing) return [];
    const { listPublicPricing } = await import('@/config/pricing');
    return listPublicPricing();
  }
);

function price(amount: number, currency: string) {
  return new Intl.NumberFormat(getLocale(), {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount / 100);
}

function pricingGroups(products: PublicPricingProduct[]): PricingGroup[] {
  const labels = new Map([
    ['month', m['landing.pricing.monthly']()],
    ['year', m['landing.pricing.yearly']()],
    ['one-time', m['landing.pricing.lifetime']()],
  ]);
  const groups = new Map<string, PricingGroup>();
  for (const product of products) {
    const { productId, productName, currency, priceInCents, plan, credits } =
      product;
    const key = plan?.interval ?? 'one-time';
    const group = groups.get(key) ?? {
      key,
      label: labels.get(key) ?? key,
      plans: [] as PricingPlan[],
    };
    const monthly =
      key === 'year' && plan?.intervalCount === 1
        ? products.find(
            (other) =>
              other.plan?.interval === 'month' &&
              other.plan.intervalCount === 1 &&
              other.plan.name === plan.name &&
              other.currency === currency
          )
        : undefined;
    const features: PricingPlan['features'] = [];
    if (credits > 0)
      features.push({
        icon: Sparkles,
        label:
          credits.toLocaleString(getLocale()) +
          ' ' +
          m['landing.chips.credits'](),
      });
    const interval = key === 'month' ? 'mo' : key === 'year' ? 'yr' : key;
    group.plans.push({
      id: productId.replaceAll('_', '-'),
      productId,
      name: productName,
      description: product.description,
      price: price(priceInCents, currency),
      originalPrice:
        monthly && monthly.priceInCents * 12 > priceInCents
          ? price(monthly.priceInCents * 12, currency)
          : undefined,
      interval: plan
        ? plan.intervalCount === 1
          ? interval
          : plan.intervalCount + ' ' + interval
        : undefined,
      currency,
      cnyPriceInCents: product.cnyPriceInCents,
      plan,
      features,
    });
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function Pricing({ title }: { title?: string } = {}) {
  const catalog = useQuery({
    queryKey: ['public-pricing'],
    queryFn: () => getPublicPricing(),
  });
  const products = catalog.data ?? [];
  const router = useRouter();
  const queryClient = useQueryClient();
  const auth = useSession();
  const session = auth.data;
  const guest = useVisitor();
  const visitor = guest.data;

  const configuration = usePublicConfig();
  const configsData = configuration.data;
  const configs = configsData ?? {};
  // Until the session and guest policy arrive we cannot choose between
  // sign-in, guest email verification and the payment provider.
  const unavailable =
    catalog.isError ||
    !!auth.error ||
    guest.isError ||
    (configuration.isError && !configsData);
  const waiting = auth.isPending || guest.isPending || configuration.isPending;
  const navigating = useRef(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [pending, setPending] = useState<{
    plan: PricingPlan;
    offer?: PackOffer;
  } | null>(null);
  const pendingPlan = pending?.plan;
  const [loadingProvider, setLoadingProvider] =
    useState<PaymentProvider | null>(null);

  const enabledProviders = useMemo<PaymentProvider[]>(
    () => PAYMENT_PROVIDERS.filter((p) => configs[`${p}_enabled`] === 'true'),
    [configs]
  );

  const waffoProductIds: string[] = JSON.parse(
    configs.waffo_product_ids ?? '[]'
  );

  function providersFor(plan: PricingPlan) {
    return enabledProviders.filter((provider) => {
      if (provider === 'waffo') return waffoProductIds.includes(plan.productId);
      if (provider === 'alipay' || provider === 'wechat')
        return plan.currency?.toLowerCase() === 'cny' || !!plan.cnyPriceInCents;
      return true;
    });
  }

  const groups = pricingGroups(products);

  const checkoutMutation = useMutation({
    mutationFn: ({
      plan,
      provider,
      offer,
    }: {
      plan: PricingPlan;
      provider: PaymentProvider;
      offer?: PackOffer;
    }) =>
      apiPost<{ checkout_url?: string }>('/api/payment/checkout', {
        product_id: plan.productId,
        payment_provider: provider,
        purchase_bonus: packCheckoutQuote(offer, provider),
        // Land on the order list so the user sees the payment they just made.
        redirect: '/settings/payments',
        locale: getLocale(),
      }),
    onSuccess: (data) => {
      if (!data?.checkout_url) {
        toast.error('Checkout failed');
        setLoadingProvider(null);
        return;
      }
      navigating.current = true;
      window.location.href = data.checkout_url;
    },
    onError: (error) => {
      if (error.message === 'offer_changed') {
        toast.error(m['common.pricing.offer_changed']());
        setModalOpen(false);
        setPending(null);
        void queryClient.invalidateQueries({
          queryKey: ['payment', 'pack-offers'],
        });
      } else {
        toast.error(error.message || 'Checkout failed');
      }
      setLoadingProvider(null);
    },
  });

  useCheckoutRestoration(checkoutMutation.isPending, navigating, () => {
    setModalOpen(false);
    setPending(null);
    setLoadingProvider(null);
    checkoutMutation.reset();
  });

  function startCheckout(
    plan: PricingPlan,
    provider: PaymentProvider,
    offer?: PackOffer
  ) {
    if (loadingProvider || checkoutMutation.isPending) return;
    setLoadingProvider(provider);
    checkoutMutation.mutate({ plan, provider, offer });
  }

  function paymentOptions(plan: PricingPlan) {
    const providers = providersFor(plan);
    const configuredDefault = configs.default_payment_provider;
    const defaultProvider = configuredDefault
      ? providers.find((provider) => provider === configuredDefault)
      : providers[0];
    const showPicker =
      configs.select_payment_enabled === 'true' &&
      providers.length > 0 &&
      (providers.length > 1 || !defaultProvider);
    return { providers, defaultProvider, showPicker };
  }

  function canUseWaffo(plan: PricingPlan) {
    const { providers, defaultProvider, showPicker } = paymentOptions(plan);
    if (visitor?.purchase && !session?.user) return false;
    return showPicker
      ? providers.includes('waffo')
      : defaultProvider === 'waffo';
  }

  function handleCheckout(plan: PricingPlan, offer?: PackOffer) {
    if (waiting || unavailable) return;
    if (
      (visitor?.linked && !visitor.purchase) ||
      (!session?.user && visitor?.purchase && !visitor.verified)
    ) {
      router.push('/settings/guest');
      return;
    }
    if (!session?.user && !visitor?.purchase) {
      const callbackUrl = encodeURIComponent(currentPathWithQuery('/pricing'));
      router.push(`/sign-in?callbackUrl=${callbackUrl}`);
      return;
    }

    const { defaultProvider, showPicker } = paymentOptions(plan);

    if (showPicker) {
      setPending({ plan, offer });
      setModalOpen(true);
      return;
    }

    if (!defaultProvider) {
      toast.error(m['common.pricing.no_payment_method']());
      return;
    }

    startCheckout(plan, defaultProvider, offer);
  }

  function handleProviderSelect(provider: PaymentProvider) {
    if (!pending || !providersFor(pending.plan).includes(provider)) return;
    startCheckout(pending.plan, provider, pending.offer);
  }

  if (!groups.length && !catalog.isError) return null;
  return (
    <section
      id="pricing"
      className="border-border border-t px-4 py-24 sm:py-32"
    >
      <div data-clarity-unmask="true" className="mx-auto max-w-5xl">
        <div className="mb-20 text-center">
          <h2 className="font-serif text-4xl font-normal tracking-tight sm:text-5xl">
            {title ?? m['landing.pricing.title']()}
          </h2>
          <p className="text-muted-foreground mt-5">
            {m['landing.pricing.description']()}
          </p>
        </div>
        {unavailable && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-center gap-2 text-sm"
          >
            {m['common.error.description']()}
            <Button
              variant="outline"
              disabled={waiting}
              onClick={() => {
                if (catalog.isError) void catalog.refetch();
                if (auth.error) void auth.refetch();
                if (guest.isError) void guest.refetch();
                if (configuration.isError) void configuration.refetch();
              }}
            >
              {m['common.error.retry']()}
            </Button>
          </div>
        )}
        <PricingTable
          groups={groups}
          disabled={waiting || unavailable}
          loadingId={
            loadingProvider ? checkoutMutation.variables?.plan.id : undefined
          }
          onCheckout={handleCheckout}
          canUseWaffo={canUseWaffo}
        />
      </div>

      <PaymentProviderModal
        open={modalOpen}
        onOpenChange={(open) => {
          setModalOpen(open);
          if (!open) {
            setPending(null);
            setLoadingProvider(null);
          }
        }}
        providers={pendingPlan ? providersFor(pendingPlan) : []}
        loadingProvider={loadingProvider}
        onSelect={handleProviderSelect}
        planName={pendingPlan?.name}
        price={pendingPlan?.price}
      />
    </section>
  );
}
