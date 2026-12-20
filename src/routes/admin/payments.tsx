import { useEffect, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { Pencil, Undo2 } from 'lucide-react';
import { toast } from 'sonner';

import { useSession } from '@/core/auth/client';
import { tDynamic } from '@/core/i18n/dynamic';
import { PaymentType, RefundStatus } from '@/core/payment/types';
import { adminErrorMessage } from '@/lib/admin-error-message';
import { adminPaymentProvider, adminStatusLabel } from '@/lib/admin-labels';
import { apiGet, apiPatch, apiPost, type PageResult } from '@/lib/api-client';
import { formatDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { DataTable, type Column } from '@/components/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { UserCell } from '@/components/user-cell';

import { UserTypeFilter } from './-user-type-filter';

const ORDER_STATUSES = [
  'pending',
  'created',
  'paid',
  'failed',
  'refunded',
  'deleted',
] as const;

// Filter-only: `refunding` is set by an in-flight refund, never by hand.
const FILTER_STATUSES = [...ORDER_STATUSES, 'refunding'] as const;

interface RefundResult {
  refundStatus: string;
  creditsDeducted: number;
  creditsRequested: number;
  subscriptionError?: string;
}

interface Order {
  id: string;
  orderNo: string;
  userId: string;
  userEmail?: string | null;
  status: string;
  amount: number;
  currency: string;
  paymentType: string | null;
  paymentProvider: string;
  productId: string | null;
  productName: string | null;
  description: string | null;
  createdAt: string;
  paidAt: string | null;
  paymentAmount: number | null;
  creditsAmount: number | null;
  subscriptionNo: string | null;
  refundAmount: number | null;
  refundedAt: string | null;
  userName?: string | null;
  userImage?: string | null;
  userAccountEmail?: string | null;
  userType: string | null;
  guestEmail?: string | null;
}

interface OrdersPage extends PageResult<Order> {
  canEdit?: boolean;
  canRefund?: boolean;
}

function orderEditValues(order: Order | null) {
  return {
    status: order?.status ?? '',
    productId: order?.productId ?? '',
    productName: order?.productName ?? '',
    description: order?.description ?? '',
  };
}

const PAGE_SIZE = 20;

const TABS = ['all', 'subscription', 'one_time'] as const;
type Tab = (typeof TABS)[number];

function PaymentsPage() {
  const { data, error, isPending, isRefetching } = useSession();
  const viewer = error ? undefined : data?.user.id;
  return (
    <Payments
      key={viewer}
      viewer={viewer}
      checkingSession={isPending || isRefetching}
    />
  );
}

function Payments({
  viewer,
  checkingSession,
}: {
  viewer?: string;
  checkingSession: boolean;
}) {
  const queryClient = useQueryClient();
  const queryKey = ['admin-payments', viewer] as const;
  const mayLoad = !!viewer && !checkingSession;
  // `?search=` prefills the filter (deep links from payment notifications).
  const initialSearch = Route.useSearch().search ?? '';
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [statusFilter, setStatusFilter] = useState('all');
  const [userType, setUserType] = useState('');
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [refundingOrder, setRefundingOrder] = useState<Order | null>(null);
  const [refundCredits, setRefundCredits] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundCancelSub, setRefundCancelSub] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [tab, statusFilter, userType, debouncedSearch]);

  const query = useQuery({
    queryKey: [...queryKey, page, tab, statusFilter, userType, debouncedSearch],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (tab === 'subscription')
        params.set('paymentType', PaymentType.SUBSCRIPTION);
      if (tab === 'one_time') params.set('paymentType', PaymentType.ONE_TIME);
      if (userType) params.set('userType', userType);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (debouncedSearch) params.set('search', debouncedSearch);
      return apiGet<OrdersPage>(`/api/admin/orders?${params}`, { signal });
    },
    enabled: mayLoad,
    staleTime: 0,
  });

  const loading =
    checkingSession ||
    (mayLoad && (query.isPending || query.fetchStatus !== 'idle'));
  // A fresh response is required for both customer details and write grants.
  const data =
    mayLoad && !loading && query.isSuccess && query.isFetchedAfterMount
      ? query.data
      : undefined;
  const canEdit = data?.canEdit === true;
  const canRefund = data?.canRefund === true;

  useEffect(() => {
    if (!canEdit) setEditingOrder(null);
    if (!canRefund) setRefundingOrder(null);
  }, [canEdit, canRefund]);

  const editMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiPatch('/api/admin/orders', body),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  const editForm = useForm({
    defaultValues: orderEditValues(editingOrder),
    onSubmit: async ({ value }) => {
      if (!canEdit || !editingOrder || editMutation.isPending) return;
      await editMutation
        .mutateAsync(
          {
            orderNo: editingOrder.orderNo,
            status:
              value.status === editingOrder.status ? undefined : value.status,
            productId: value.productId || null,
            productName: value.productName || null,
            description: value.description || null,
          },
          {
            onSuccess: () => {
              toast.success(m['admin.payments.update_success']());
              setEditingOrder(null);
            },
            onError: (e: Error) => toast.error(adminErrorMessage(e)),
          }
        )
        .catch(() => {});
    },
  });

  const refundMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiPost<RefundResult>('/api/admin/orders/refund', body),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  function finishRefund(result: RefundResult) {
    toast.success(
      result.refundStatus === 'pending'
        ? m['admin.payments.refund_pending']()
        : m['admin.payments.refund_success']({
            credits: result.creditsDeducted,
          })
    );
    if (
      result.refundStatus !== RefundStatus.PENDING &&
      result.creditsDeducted < result.creditsRequested
    ) {
      toast.warning(
        m['admin.payments.refund_credits_short']({
          deducted: result.creditsDeducted,
          requested: result.creditsRequested,
        })
      );
    }
    if (result.subscriptionError) {
      toast.error(
        m['admin.payments.refund_cancel_failed']({
          error: adminErrorMessage(result.subscriptionError),
        })
      );
    }
    setRefundingOrder(null);
  }

  function openRefund(order: Order) {
    if (!canRefund) return;
    setRefundCredits(String(order.creditsAmount ?? 0));
    setRefundReason('');
    setRefundCancelSub(true);
    setRefundingOrder(order);
  }

  function submitRefund() {
    if (!canRefund || !refundingOrder || refundMutation.isPending) return;
    const credits = Number(refundCredits);
    if (!Number.isInteger(credits) || credits < 0) {
      toast.error(m['admin.payments.refund_credits_invalid']());
      return;
    }
    refundMutation.mutate(
      {
        orderNo: refundingOrder.orderNo,
        deductCredits: credits,
        reason: refundReason.trim() || undefined,
        cancelSubscription: !!refundingOrder.subscriptionNo && refundCancelSub,
      },
      {
        onSuccess: finishRefund,
        onError: (e: Error) => toast.error(adminErrorMessage(e)),
      }
    );
  }

  const orders = data?.items ?? [];
  const total = data?.total ?? 0;

  function formatAmount(amount: number, currency: string) {
    const value = amount / 100;
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency: currency || 'USD',
    }).format(value);
  }

  const statusVariant = (s: string) => {
    if (s === 'paid') return 'default';
    if (s === 'failed') return 'destructive';
    if (s === 'refunded' || s === 'refunding') return 'outline';
    return 'secondary';
  };

  function openEdit(order: Order) {
    if (!canEdit) return;
    editForm.reset(orderEditValues(order));
    setEditingOrder(order);
  }

  const columns: Column<Order>[] = [
    {
      header: m['admin.payments.order_no'](),
      cell: (o) => <span className="font-mono text-xs">{o.orderNo}</span>,
    },
    {
      header: m['admin.payments.user'](),
      cell: (o) => (
        <UserCell
          userId={o.userId}
          name={o.userName}
          email={o.userAccountEmail || o.userEmail}
          userType={o.userType}
          guestEmail={o.guestEmail}
          image={o.userImage}
        />
      ),
    },
    {
      header: m['admin.payments.amount'](),
      cell: (o) => (
        <div className="flex flex-col">
          <span className="font-medium">
            {formatAmount(o.amount, o.currency)}
          </span>
          {o.refundAmount != null && (
            <span className="text-muted-foreground text-xs">
              {m['admin.payments.refunded_amount']({
                amount: formatAmount(o.refundAmount, o.currency),
              })}
            </span>
          )}
        </div>
      ),
    },
    {
      header: m['admin.payments.status'](),
      cell: (o) => (
        <Badge variant={statusVariant(o.status)}>
          {tDynamic(`admin.payments.status_${o.status}`)}
        </Badge>
      ),
    },
    {
      header: m['admin.payments.type'](),
      cell: (o) =>
        o.paymentType
          ? adminStatusLabel(
              'admin.payments.tab_',
              o.paymentType === PaymentType.ONE_TIME
                ? 'one_time'
                : o.paymentType
            )
          : '—',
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

  if (canEdit || canRefund)
    columns.push({
      header: '',
      className: 'w-[88px]',
      cell: (o) => (
        <div className="flex items-center gap-1">
          {canRefund && (o.status === 'paid' || o.status === 'refunding') && (
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              title={m['admin.payments.refund']()}
              aria-label={m['admin.payments.refund']()}
              onClick={() => openRefund(o)}
            >
              <Undo2 className="size-4" />
            </Button>
          )}
          {canEdit && (
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              title={m['admin.payments.edit_title']()}
              aria-label={m['admin.payments.edit_title']()}
              onClick={() => openEdit(o)}
            >
              <Pencil className="size-4" />
            </Button>
          )}
        </div>
      ),
    });

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">{m['admin.payments.title']()}</h1>
        <p className="text-muted-foreground">
          {m['admin.payments.description']()}
        </p>
      </div>

      <div className="border-border flex gap-1 overflow-x-auto overflow-y-hidden border-b">
        {TABS.map((tb) => (
          <button
            key={tb}
            onClick={() => setTab(tb)}
            className={cn(
              '-mb-px border-b-2 px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors',
              tab === tb
                ? 'border-primary text-foreground'
                : 'text-muted-foreground hover:text-foreground border-transparent'
            )}
          >
            {tDynamic(`admin.payments.tab_${tb}`)}
          </button>
        ))}
      </div>

      <Card>
        <CardContent>
          <DataTable
            columns={columns}
            data={orders}
            total={total}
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
            searchPlaceholder={m['admin.payments.search_placeholder']()}
            stackToolbarOnMobile
            toolbar={
              <div className="flex flex-wrap gap-2">
                <UserTypeFilter value={userType} onChange={setUserType} />
                <Select
                  value={statusFilter}
                  onValueChange={(value) => setStatusFilter(value || 'all')}
                >
                  <SelectTrigger className="h-8 w-[120px]">
                    <SelectValue>
                      {(status: string) =>
                        status === 'all'
                          ? m['admin.payments.tab_all']()
                          : adminStatusLabel('admin.payments.status_', status)
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {m['admin.payments.tab_all']()}
                    </SelectItem>
                    {FILTER_STATUSES.map((status) => (
                      <SelectItem key={status} value={status}>
                        {tDynamic(`admin.payments.status_${status}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            }
            onRefresh={mayLoad ? () => query.refetch() : undefined}
            loading={loading}
          />
        </CardContent>
      </Card>

      <Dialog
        open={canEdit && !!editingOrder}
        onOpenChange={(open) => {
          if (!open && !editMutation.isPending) setEditingOrder(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{m['admin.payments.edit_title']()}</DialogTitle>
            <DialogDescription>
              {m['admin.payments.edit_description']()}
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              editForm.handleSubmit();
            }}
          >
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label>{m['admin.payments.order_no']()}</Label>
                <Input value={editingOrder?.orderNo || ''} disabled />
              </div>
              <editForm.Field name="status">
                {(field) => (
                  <div className="space-y-1.5">
                    <Label>{m['admin.payments.status_label']()}</Label>
                    <Select
                      value={field.state.value}
                      onValueChange={(value) => field.handleChange(value || '')}
                    >
                      <SelectTrigger>
                        <SelectValue>
                          {(status: string) =>
                            adminStatusLabel('admin.payments.status_', status)
                          }
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {/* Only an unpaid order can be closed by hand; payment
                            states change through checkout and refunds. */}
                        {[
                          editingOrder?.status || '',
                          ...(['created', 'pending'].includes(
                            editingOrder?.status || ''
                          )
                            ? ['failed']
                            : []),
                        ]
                          .filter(Boolean)
                          .map((status) => (
                            <SelectItem key={status} value={status}>
                              {tDynamic(`admin.payments.status_${status}`)}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </editForm.Field>
              {(['productId', 'productName', 'description'] as const).map(
                (name) => (
                  <editForm.Field key={name} name={name}>
                    {(field) => (
                      <div className="space-y-1.5">
                        <Label>
                          {m[
                            `admin.payments.${
                              name === 'productId'
                                ? 'product_id_label'
                                : name === 'productName'
                                  ? 'product_name_label'
                                  : 'product_description_label'
                            }`
                          ]()}
                        </Label>
                        <Input
                          value={field.state.value}
                          onChange={(event) =>
                            field.handleChange(event.target.value)
                          }
                        />
                      </div>
                    )}
                  </editForm.Field>
                )
              )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={editMutation.isPending}
                onClick={() => setEditingOrder(null)}
              >
                {m['admin.payments.cancel']()}
              </Button>
              <Button type="submit" disabled={editMutation.isPending}>
                {editMutation.isPending
                  ? m['admin.payments.saving']()
                  : m['admin.payments.save']()}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={canRefund && !!refundingOrder}
        onOpenChange={(open) => {
          if (!open && !refundMutation.isPending) setRefundingOrder(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{m['admin.payments.refund_title']()}</DialogTitle>
            <DialogDescription>
              {m['admin.payments.refund_description']({
                provider: adminPaymentProvider(
                  refundingOrder?.paymentProvider || ''
                ),
              })}
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              submitRefund();
            }}
          >
            <div className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  <div className="text-muted-foreground">
                    {m['admin.payments.order_no']()}
                  </div>
                  <div className="font-mono text-xs break-all">
                    {refundingOrder?.orderNo}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-muted-foreground">
                    {m['admin.payments.refund_amount']()}
                  </div>
                  <div className="font-medium">
                    {refundingOrder &&
                      formatAmount(
                        refundingOrder.paymentAmount ?? refundingOrder.amount,
                        refundingOrder.currency
                      )}
                  </div>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="refund-credits">
                  {m['admin.payments.refund_credits_label']()}
                </Label>
                <Input
                  id="refund-credits"
                  type="number"
                  min={0}
                  step={1}
                  value={refundCredits}
                  onChange={(event) => setRefundCredits(event.target.value)}
                />
                <p className="text-muted-foreground text-xs">
                  {m['admin.payments.refund_credits_hint']({
                    credits: refundingOrder?.creditsAmount ?? 0,
                  })}
                </p>
              </div>
              {refundingOrder?.subscriptionNo && (
                <label className="flex cursor-pointer items-center gap-3 text-sm">
                  <Checkbox
                    checked={refundCancelSub}
                    onCheckedChange={(checked) =>
                      setRefundCancelSub(checked === true)
                    }
                  />
                  {m['admin.payments.refund_cancel_subscription']()}
                </label>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="refund-reason">
                  {m['admin.payments.refund_reason_label']()}
                </Label>
                <Input
                  id="refund-reason"
                  value={refundReason}
                  maxLength={500}
                  onChange={(event) => setRefundReason(event.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={refundMutation.isPending}
                onClick={() => setRefundingOrder(null)}
              >
                {m['admin.payments.cancel']()}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={refundMutation.isPending}
              >
                {refundMutation.isPending
                  ? m['admin.payments.refunding']()
                  : m['admin.payments.refund_confirm']()}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export const Route = createFileRoute('/admin/payments')({
  validateSearch: (search: Record<string, unknown>): { search?: string } =>
    typeof search.search === 'string' && search.search
      ? { search: search.search }
      : {},
  component: PaymentsPage,
});
