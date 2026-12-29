import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';

import { useSession } from '@/core/auth/client';
import { tDynamic } from '@/core/i18n/dynamic';
import { adminErrorMessage } from '@/lib/admin-error-message';
import { apiGet, type PageResult } from '@/lib/api-client';
import {
  creditDescriptionLabel,
  creditSceneLabel,
  creditScenes,
  creditTypeLabel,
  type CreditFeature,
} from '@/lib/credit-labels';
import { formatDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import {
  adminFilterWidth,
  adminPage,
  adminSelect,
} from '@/components/admin/controls';
import { AdminListFilter } from '@/components/admin/list-filter';
import { DataTable, type Column } from '@/components/data-table';
import { Card, CardContent } from '@/components/ui/card';
import { UserCell } from '@/components/user-cell';

import { AdminCreditFeature } from './-credit-feature';

interface Credit {
  id: string;
  userId: string;
  userEmail: string | null;
  userName: string | null;
  userImage: string | null;
  userType: string | null;
  guestEmail: string | null;
  transactionNo?: string;
  transactionType: string;
  transactionScene: string | null;
  feature: CreditFeature | null;
  credits: number;
  remainingCredits: number;
  description?: string | null;
  expiresAt: string | null;
  status: string;
  createdAt: string;
}

const PAGE_SIZE = 20;

const TABS = ['all', 'grant', 'consume'] as const;
type Tab = (typeof TABS)[number];

function CreditFilter({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [value: string, label: string][];
  onChange: (value: string) => void;
}) {
  return (
    <select
      aria-label={label}
      className={`${adminSelect} ${adminFilterWidth}`}
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      {options.map(([key, text]) => (
        <option key={key} value={key}>
          {text}
        </option>
      ))}
    </select>
  );
}

function CreditsPage() {
  const scope = JSON.stringify([
    useSession().data?.user.id,
    Route.useRouteContext().sections,
  ]);
  const initialSearch = Route.useSearch().search ?? '';
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [scene, setScene] = useState('');
  const [userType, setUserType] = useState('');
  const [status, setStatus] = useState('active');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [tab, debouncedSearch]);

  const query = useQuery({
    queryKey: [
      'admin-credits',
      scope,
      page,
      tab,
      debouncedSearch,
      scene,
      userType,
      status,
    ],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(PAGE_SIZE),
        status,
      });
      if (tab !== 'all') params.set('transactionType', tab);
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (scene) params.set('scene', scene);
      if (userType) params.set('userType', userType);
      return apiGet<PageResult<Credit>>(`/api/admin/credits?${params}`);
    },
    placeholderData: (data, previous) =>
      previous?.queryKey[1] === scope ? keepPreviousData(data) : undefined,
  });

  const credits = query.isError ? [] : (query.data?.items ?? []);
  const total = query.isError ? 0 : (query.data?.total ?? 0);

  const columns: Column<Credit>[] = [
    {
      header: m['admin.credits.transaction_no'](),
      cell: (c) => (
        <span className="font-mono text-xs">{c.transactionNo ?? '—'}</span>
      ),
    },
    {
      header: m['admin.credits.user'](),
      cell: (c) => (
        <UserCell
          userId={c.userId}
          name={c.userName}
          email={c.userEmail}
          image={c.userImage}
          userType={c.userType}
          guestEmail={c.guestEmail}
        />
      ),
    },
    {
      header: m['admin.credits.amount'](),
      cell: (c) => (
        <span
          className={cn(
            'font-medium',
            c.credits > 0 ? 'text-green-600' : 'text-red-500'
          )}
        >
          {c.credits > 0 ? `+${c.credits}` : c.credits}
        </span>
      ),
    },
    {
      header: m['admin.credits.remaining'](),
      cell: (c) => c.remainingCredits,
    },
    {
      header: m['admin.credits.type'](),
      cell: (c) => creditTypeLabel(c.transactionType),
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
        <span className="text-muted-foreground block max-w-[200px] truncate text-sm">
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
    <div className={adminPage}>
      <h1 className="text-2xl font-bold">{m['admin.credits.title']()}</h1>

      <AdminListFilter
        label={m['admin.credits.title']()}
        options={TABS}
        value={tab}
        onChange={setTab}
        optionLabel={(tb) => tDynamic(`admin.credits.tab_${tb}`)}
      />

      <Card>
        <CardContent>
          <DataTable
            admin
            toolbar={
              <div className="grid min-w-0 grid-cols-2 gap-2 @min-[26rem]/filters:grid-cols-3 @min-[42rem]/filters:flex @max-[26rem]/filters:[&>select:last-child]:col-span-full">
                <CreditFilter
                  label={m['admin.credits.scene']()}
                  value={scene}
                  options={[
                    ['', m['admin.credits.filter_scene']()],
                    ...creditScenes.map((value): [string, string] => [
                      value,
                      creditSceneLabel(value),
                    ]),
                  ]}
                  onChange={(value) => {
                    setPage(1);
                    setScene(value);
                  }}
                />
                <CreditFilter
                  label={m['admin.credits.filter_identity']()}
                  value={userType}
                  options={[
                    ['', m['admin.credits.identity_all']()],
                    ['user', m['admin.credits.identity_user']()],
                    ['guest', m['admin.credits.identity_guest']()],
                  ]}
                  onChange={(value) => {
                    setPage(1);
                    setUserType(value);
                  }}
                />
                <CreditFilter
                  label={m['admin.credits.filter_status']()}
                  value={status}
                  options={[
                    ['active', m['admin.credits.status_active']()],
                    ['all', m['admin.credits.status_all']()],
                    ['deleted', m['admin.credits.status_deleted']()],
                    ['expired', m['admin.credits.status_expired']()],
                  ]}
                  onChange={(value) => {
                    setPage(1);
                    setStatus(value);
                  }}
                />
              </div>
            }
            columns={columns}
            data={credits}
            total={total}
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
            searchPlaceholder={m['admin.credits.search_placeholder']()}
            onRefresh={() => query.refetch()}
            loading={query.isFetching || query.isPending}
          />
        </CardContent>
      </Card>
    </div>
  );
}

export const Route = createFileRoute('/admin/credits')({
  validateSearch: (search: Record<string, unknown>): { search?: string } =>
    typeof search.search === 'string' && search.search
      ? { search: search.search }
      : {},
  component: CreditsPage,
});
