import { useEffect, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ArrowLeft, Copy } from 'lucide-react';
import { toast } from 'sonner';

import { useSession } from '@/core/auth/client';
import { tDynamic } from '@/core/i18n/dynamic';
import { adminErrorMessage } from '@/lib/admin-error-message';
import { adminPaymentProvider, adminStatusLabel } from '@/lib/admin-labels';
import { apiGet, type PageResult } from '@/lib/api-client';
import {
  creditDescriptionLabel,
  creditSceneLabel,
  type CreditFeature,
} from '@/lib/credit-labels';
import { formatDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { DataTable, type Column } from '@/components/data-table';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { GuestBadge, guestDisplayEmail } from '@/components/user-cell';

import { AdminCreditFeature } from './-credit-feature';
import { UserRoleBadges } from './-user-role-badges';
import { UserSignupSource } from './-user-signup-source';
import { UserTimeline } from './-user-timeline';

interface UserDetail {
  user: {
    id: string;
    name: string;
    email: string;
    userType: string;
    guestEmail: string | null;
    emailVerified: boolean;
    image: string | null;
    createdAt: string;
    source: string;
    utmSource: string;
    utmMedium: string;
    utmCampaign: string;
    utmTerm: string;
    utmContent: string;
    referrer: string;
    ip: string;
    country: string;
    locale: string;
  };
  roles: { roleId: string; roleName: string; roleTitle: string }[];
  stats: {
    creditBalance?: number;
    creditsGranted?: number;
    creditsConsumed?: number;
    orderCount?: number;
    lastOrderAt?: string | null;
    paidOrderCount?: number;
    paidAmounts?: { currency: string; amount: number }[];
  };
}

interface Order {
  id: string;
  orderNo: string;
  status: string;
  amount: number;
  currency: string;
  paymentType: string | null;
  paymentProvider: string;
  productName: string | null;
  createdAt: string;
  paidAt: string | null;
}

interface Credit {
  id: string;
  transactionNo?: string;
  transactionType: string;
  transactionScene: string | null;
  feature?: CreditFeature | null;
  credits: number;
  remainingCredits: number;
  description?: string | null;
  expiresAt: string | null;
  status: string;
  createdAt: string;
}

const PAGE_SIZE = 10;
const CREDIT_TYPES = ['grant', 'consume'] as const;
const CREDIT_STATUSES = ['active', 'expired', 'deleted'] as const;
const ORDER_STATUSES = [
  'pending',
  'created',
  'paid',
  'failed',
  'refunding',
  'refunded',
  'deleted',
] as const;
// Stored order.paymentType values → label keys (settings.payments.tab_*).
const ORDER_TYPES = [
  ['one-time', 'one_time'],
  ['subscription', 'subscription'],
  ['renew', 'renew'],
] as const;

function formatAmount(amount: number, currency: string) {
  return new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency: currency || 'USD',
  }).format(amount / 100);
}

const orderStatusVariant = (s: string) => {
  if (s === 'paid') return 'default';
  if (s === 'failed') return 'destructive';
  return 'secondary';
};

function Empty() {
  return <span className="text-muted-foreground">—</span>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-3 py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <Card>
      <CardContent className="space-y-1">
        <p className="text-muted-foreground text-sm">{label}</p>
        <p className="text-xl font-semibold wrap-anywhere tabular-nums sm:text-2xl">
          {value}
        </p>
        {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
      </CardContent>
    </Card>
  );
}

function UserDetailPage() {
  const { id } = Route.useParams();
  const { sections } = Route.useRouteContext();
  const viewer = useSession().data?.user.id;
  const scope = JSON.stringify([viewer, sections]);

  const detailQuery = useQuery({
    queryKey: ['admin-user', id, scope],
    queryFn: () =>
      apiGet<UserDetail>(`/api/admin/users/${encodeURIComponent(id)}`),
  });

  if (detailQuery.isPending) {
    return (
      <div className="space-y-6 p-4 sm:p-6">
        <Skeleton className="h-16 w-72" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <div className="space-y-4 p-6">
        <BackLink />
        <p className="text-muted-foreground">
          {adminErrorMessage(detailQuery.error)}
        </p>
        <Button
          variant="outline"
          disabled={detailQuery.isFetching}
          onClick={() => detailQuery.refetch()}
        >
          {m['common.error.retry']()}
        </Button>
      </div>
    );
  }

  const { user, roles, stats } = detailQuery.data;
  const {
    creditBalance,
    creditsGranted,
    creditsConsumed,
    paidAmounts,
    paidOrderCount,
    orderCount,
  } = stats;
  const showCredits =
    sections.includes('/credits') &&
    creditBalance !== undefined &&
    creditsGranted !== undefined &&
    creditsConsumed !== undefined;
  const showOrders =
    sections.includes('/payments') &&
    paidAmounts !== undefined &&
    paidOrderCount !== undefined &&
    orderCount !== undefined;
  const guest = user.userType === 'guest';
  const email = guest
    ? guestDisplayEmail(user.guestEmail, user.email)
    : user.email;
  const name =
    guest && (!user.name?.trim() || user.name === 'Guest')
      ? undefined
      : user.name;
  const roleBadges = () =>
    guest ? (
      <GuestBadge />
    ) : (
      <UserRoleBadges
        roles={roles.map((r) => ({ name: r.roleName, title: r.roleTitle }))}
      />
    );
  const utmFields = [
    ['utm_source', user.utmSource],
    ['utm_medium', user.utmMedium],
    ['utm_campaign', user.utmCampaign],
    ['utm_term', user.utmTerm],
    ['utm_content', user.utmContent],
  ] as const;

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <BackLink />

      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        <Avatar className="size-12 sm:size-14">
          <AvatarImage src={user.image || undefined} />
          <AvatarFallback>
            {(name || email || (guest ? m['admin.identity.guest']() : '?'))
              .charAt(0)
              .toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold wrap-anywhere sm:text-2xl">
              {name ||
                (guest ? <GuestBadge className="px-2 py-1 text-base" /> : '—')}
            </h1>
            {(!guest || name) && roleBadges()}
          </div>
          <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-0 wrap-anywhere">
              {email || (guest ? m['admin.identity.unbound_email']() : '—')}
            </span>
            {!guest && (
              <Badge variant={user.emailVerified ? 'default' : 'secondary'}>
                {user.emailVerified
                  ? m['admin.user_detail.email_verified']()
                  : m['admin.user_detail.email_unverified']()}
              </Badge>
            )}
            <span>
              {m['admin.user_detail.joined']({
                date: formatDateTime(user.createdAt),
              })}
            </span>
          </div>
        </div>
        {email && (
          <Button
            variant="outline"
            size="sm"
            className="col-start-2 justify-self-start sm:col-start-3"
            onClick={() => {
              navigator.clipboard
                .writeText(email)
                .then(() => toast.success(m['admin.user_detail.copied']()));
            }}
          >
            <Copy className="size-4" />
            {m['admin.user_detail.copy_email']()}
          </Button>
        )}
      </div>

      {(showCredits || showOrders) && (
        <div
          className={cn(
            'grid gap-4',
            showCredits &&
              (showOrders ? 'grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3')
          )}
        >
          {showCredits && (
            <>
              <Stat
                label={m['admin.user_detail.stat_balance']()}
                value={creditBalance.toLocaleString('zh-CN')}
              />
              <Stat
                label={m['admin.user_detail.stat_granted']()}
                value={creditsGranted.toLocaleString('zh-CN')}
              />
              <Stat
                label={m['admin.user_detail.stat_consumed']()}
                value={creditsConsumed.toLocaleString('zh-CN')}
              />
            </>
          )}
          {showOrders && (
            <Stat
              label={m['admin.user_detail.stat_paid']()}
              value={
                paidAmounts.length > 0
                  ? paidAmounts
                      .map((p) => formatAmount(p.amount, p.currency))
                      .join(' + ')
                  : formatAmount(0, 'USD')
              }
              hint={m['admin.user_detail.stat_orders']({
                paid: paidOrderCount,
                total: orderCount,
              })}
            />
          )}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{m['admin.user_detail.attribution_title']()}</CardTitle>
          <CardDescription>
            {m['admin.user_detail.attribution_desc']()}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-8 md:grid-cols-2">
            <div className="divide-y">
              <Field label={m['admin.users.source_col']()}>
                <UserSignupSource {...user} />
              </Field>
              <Field label={m['admin.user_detail.referrer']()}>
                {user.referrer ? (
                  <a
                    href={user.referrer}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="font-mono text-xs underline-offset-4 hover:underline"
                  >
                    {user.referrer}
                  </a>
                ) : (
                  <span className="text-muted-foreground">
                    {m['admin.user_detail.direct']()}
                  </span>
                )}
              </Field>
              {utmFields.map(([label, value]) => (
                <Field key={label} label={label}>
                  {value ? (
                    <span className="bg-muted inline-flex rounded-md px-2 py-0.5 text-xs font-medium">
                      {value}
                    </span>
                  ) : (
                    <Empty />
                  )}
                </Field>
              ))}
            </div>
            <div className="divide-y">
              <Field label={m['admin.user_detail.ip']()}>
                {user.ip ? (
                  <span className="font-mono text-xs">{user.ip}</span>
                ) : (
                  <Empty />
                )}
              </Field>
              <Field label={m['admin.user_detail.country']()}>
                {user.country || <Empty />}
              </Field>
              <Field label={m['admin.user_detail.locale']()}>
                {user.locale ? (
                  adminStatusLabel('admin.settings.option.', user.locale)
                ) : (
                  <Empty />
                )}
              </Field>
              <Field label={m['admin.user_detail.roles']()}>
                {roleBadges()}
              </Field>
            </div>
          </dl>
        </CardContent>
      </Card>

      <UserTimeline scope={scope} key={user.id} userId={user.id} />
      {showOrders && (
        <UserOrders scope={scope} key={'orders-' + user.id} userId={user.id} />
      )}
      {showCredits && (
        <UserCredits
          scope={scope}
          key={'credits-' + user.id}
          userId={user.id}
        />
      )}
    </div>
  );
}

function BackLink() {
  return (
    <Link
      to="/admin/users"
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeft className="size-4" />
      {m['admin.user_detail.back']()}
    </Link>
  );
}

function UserOrders({ userId, scope }: { userId: string; scope: string }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('all');
  const [paymentType, setPaymentType] = useState('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [status, paymentType, debouncedSearch]);

  const query = useQuery({
    queryKey: [
      'admin-user-orders',
      userId,
      scope,
      page,
      status,
      paymentType,
      debouncedSearch,
    ],
    queryFn: () => {
      const params = new URLSearchParams({
        userId,
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (status !== 'all') params.set('status', status);
      if (paymentType !== 'all') params.set('paymentType', paymentType);
      if (debouncedSearch) params.set('search', debouncedSearch);
      return apiGet<PageResult<Order>>(`/api/admin/orders?${params}`);
    },
    placeholderData: (data, previous) =>
      previous?.queryKey[2] === scope ? keepPreviousData(data) : undefined,
  });

  const columns: Column<Order>[] = [
    {
      header: m['admin.payments.order_no'](),
      cell: (o) => <span className="font-mono text-xs">{o.orderNo}</span>,
    },
    {
      header: m['admin.payments.product_name_label'](),
      cell: (o) => o.productName || '—',
    },
    {
      header: m['admin.payments.amount'](),
      cell: (o) => (
        <span className="font-medium">
          {formatAmount(o.amount, o.currency)}
        </span>
      ),
    },
    {
      header: m['admin.payments.status'](),
      cell: (o) => (
        <Badge variant={orderStatusVariant(o.status)}>
          {tDynamic(`admin.payments.status_${o.status}`)}
        </Badge>
      ),
    },
    {
      header: m['admin.payments.type'](),
      cell: (o) => {
        const type = ORDER_TYPES.find(([value]) => value === o.paymentType);
        return type
          ? tDynamic(`settings.payments.tab_${type[1]}`)
          : o.paymentType || '—';
      },
    },
    {
      header: m['admin.payments.provider'](),
      cell: (o) => adminPaymentProvider(o.paymentProvider),
    },
    {
      header: m['admin.payments.created_at'](),
      cell: (o) => (
        <span className="text-muted-foreground text-sm">
          {formatDateTime(o.createdAt)}
        </span>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{m['admin.user_detail.orders_title']()}</CardTitle>
      </CardHeader>
      <CardContent>
        <DataTable
          columns={columns}
          data={query.isError ? [] : (query.data?.items ?? [])}
          total={query.isError ? 0 : (query.data?.total ?? 0)}
          page={page}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
          rowKey={(o) => o.id}
          emptyText={
            query.isError
              ? adminErrorMessage(query.error)
              : m['admin.payments.no_payments']()
          }
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder={m['admin.user_detail.order_search']()}
          toolbar={
            <div className="flex flex-wrap gap-2">
              <Select
                value={status}
                onValueChange={(value) => setStatus(value || 'all')}
              >
                <SelectTrigger
                  className="w-40"
                  aria-label={m['admin.payments.status']()}
                >
                  <SelectValue>
                    {(value: string) =>
                      value === 'all'
                        ? m['admin.user_detail.status_all']()
                        : tDynamic(`admin.payments.status_${value}`)
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {m['admin.user_detail.status_all']()}
                  </SelectItem>
                  {ORDER_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {tDynamic(`admin.payments.status_${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={paymentType}
                onValueChange={(value) => setPaymentType(value || 'all')}
              >
                <SelectTrigger
                  className="w-40"
                  aria-label={m['admin.payments.type']()}
                >
                  <SelectValue>
                    {(value: string) => {
                      const type = ORDER_TYPES.find(([v]) => v === value);
                      return type
                        ? tDynamic(`settings.payments.tab_${type[1]}`)
                        : m['admin.user_detail.type_all']();
                    }}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {m['admin.user_detail.type_all']()}
                  </SelectItem>
                  {ORDER_TYPES.map(([value, key]) => (
                    <SelectItem key={value} value={value}>
                      {tDynamic(`settings.payments.tab_${key}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          }
          onRefresh={() => query.refetch()}
          loading={query.isFetching || query.isPending}
        />
      </CardContent>
    </Card>
  );
}

function UserCredits({ userId, scope }: { userId: string; scope: string }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('all');
  const [transactionType, setTransactionType] = useState('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [status, transactionType, debouncedSearch]);

  const query = useQuery({
    queryKey: [
      'admin-user-credits',
      userId,
      scope,
      page,
      status,
      transactionType,
      debouncedSearch,
    ],
    queryFn: () => {
      const params = new URLSearchParams({
        userId,
        page: String(page),
        pageSize: String(PAGE_SIZE),
        // The endpoint defaults to active records; 'all' lifts that filter.
        status,
      });
      if (transactionType !== 'all')
        params.set('transactionType', transactionType);
      if (debouncedSearch) params.set('search', debouncedSearch);
      return apiGet<PageResult<Credit>>(`/api/admin/credits?${params}`);
    },
    placeholderData: (data, previous) =>
      previous?.queryKey[2] === scope ? keepPreviousData(data) : undefined,
  });

  const columns: Column<Credit>[] = [
    {
      header: m['admin.credits.transaction_no'](),
      cell: (c) => (
        <span className="font-mono text-xs">{c.transactionNo ?? '—'}</span>
      ),
    },
    {
      header: m['admin.credits.amount'](),
      cell: (c) => (
        <span
          className={cn(
            'font-medium tabular-nums',
            c.credits > 0 ? 'text-green-600' : 'text-red-500'
          )}
        >
          {c.credits > 0 ? `+${c.credits}` : c.credits}
        </span>
      ),
    },
    {
      header: m['admin.credits.remaining'](),
      cell: (c) =>
        c.transactionType === 'grant' ? c.remainingCredits : <Empty />,
    },
    {
      header: m['admin.payments.status'](),
      cell: (c) => (
        <Badge variant={c.status === 'active' ? 'default' : 'secondary'}>
          {tDynamic(`admin.user_detail.credit_status_${c.status}`)}
        </Badge>
      ),
    },
    {
      header: m['admin.credits.type'](),
      cell: (c) => tDynamic(`admin.user_detail.tab_${c.transactionType}`),
    },
    {
      header: m['admin.credits.scene'](),
      cell: (c) => creditSceneLabel(c.transactionScene),
    },
    {
      header: m['admin.credits.feature'](),
      cell: (c) => <AdminCreditFeature feature={c.feature} />,
    },
    {
      header: m['admin.credits.description'](),
      cell: (c) => (
        <span className="text-muted-foreground block max-w-[240px] truncate text-sm">
          {creditDescriptionLabel(c.transactionScene, c.description) || '—'}
        </span>
      ),
    },
    {
      header: m['admin.credits.expires_at'](),
      cell: (c) => (
        <span className="text-muted-foreground text-sm">
          {c.expiresAt ? formatDateTime(c.expiresAt) : '—'}
        </span>
      ),
    },
    {
      header: m['admin.credits.created_at'](),
      cell: (c) => (
        <span className="text-muted-foreground text-sm">
          {formatDateTime(c.createdAt)}
        </span>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{m['admin.user_detail.credits_title']()}</CardTitle>
      </CardHeader>
      <CardContent>
        <DataTable
          columns={columns}
          data={query.isError ? [] : (query.data?.items ?? [])}
          total={query.isError ? 0 : (query.data?.total ?? 0)}
          page={page}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
          rowKey={(c) => c.id}
          emptyText={
            query.isError
              ? adminErrorMessage(query.error)
              : m['admin.credits.no_credits']()
          }
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder={m['admin.user_detail.credit_search']()}
          toolbar={
            <div className="flex flex-wrap gap-2">
              <Select
                value={status}
                onValueChange={(value) => setStatus(value || 'all')}
              >
                <SelectTrigger
                  className="w-40"
                  aria-label={m['admin.payments.status']()}
                >
                  <SelectValue>
                    {(value: string) =>
                      value === 'all'
                        ? m['admin.user_detail.status_all']()
                        : tDynamic(`admin.user_detail.credit_status_${value}`)
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {m['admin.user_detail.status_all']()}
                  </SelectItem>
                  {CREDIT_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {tDynamic(`admin.user_detail.credit_status_${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={transactionType}
                onValueChange={(value) => setTransactionType(value || 'all')}
              >
                <SelectTrigger
                  className="w-40"
                  aria-label={m['admin.credits.type']()}
                >
                  <SelectValue>
                    {(value: string) =>
                      value === 'all'
                        ? m['admin.user_detail.type_all']()
                        : tDynamic(`admin.user_detail.tab_${value}`)
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {m['admin.user_detail.type_all']()}
                  </SelectItem>
                  {CREDIT_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {tDynamic(`admin.user_detail.tab_${t}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          }
          onRefresh={() => query.refetch()}
          loading={query.isFetching || query.isPending}
        />
      </CardContent>
    </Card>
  );
}

export const Route = createFileRoute('/admin/(user-detail)/users/$id')({
  component: UserDetailPage,
});
