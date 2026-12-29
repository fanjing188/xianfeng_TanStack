import { useMemo, useState } from 'react';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';

import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export interface Column<T> {
  header: string;
  cell: (row: T) => React.ReactNode;
  className?: string;
}

interface DataTableProps<T> {
  admin?: boolean;
  columns: Column<T>[];
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  search?: string;
  onSearchChange?: (search: string) => void;
  searchPlaceholder?: string;
  toolbar?: React.ReactNode;
  stackToolbarOnMobile?: boolean;
  emptyText?: string;
  rowKey: (row: T) => string;
  onRefresh?: () => void | Promise<unknown>;
  loading?: boolean;
}

export function DataTable<T>({
  admin = false,
  columns,
  data,
  total,
  page,
  pageSize,
  onPageChange,
  search,
  onSearchChange,
  searchPlaceholder,
  toolbar,
  stackToolbarOnMobile,
  emptyText,
  rowKey,
  onRefresh,
  loading,
}: DataTableProps<T>) {
  const [refreshing, setRefreshing] = useState(false);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  // Adapt the simple Column<T> shape to react-table column defs. Server-side
  // pagination stays fully controlled by the page/total props.
  const tableColumns = useMemo<ColumnDef<T>[]>(
    () =>
      columns.map((col, i) => ({
        id: String(i),
        header: () => col.header,
        cell: ({ row }) => col.cell(row.original),
        meta: { className: col.className },
      })),
    [columns]
  );

  const table = useReactTable({
    data,
    columns: tableColumns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    rowCount: total,
    getRowId: (row) => rowKey(row),
  });

  async function handleRefresh() {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  const showHeader = onSearchChange || toolbar || onRefresh;

  const searchLabel = searchPlaceholder || m['common.search.placeholder']();
  const busy = refreshing || loading;
  // Nothing to show yet and a fetch in flight: first load (or a filter whose
  // previous result was also empty). Refetches with rows keep showing them.
  const initialLoading = !!loading && data.length === 0;

  return (
    <div className={cn('space-y-4', admin && '@container/filters min-w-0')}>
      {showHeader && (
        <div
          data-table-toolbar
          className={cn(
            'flex items-center gap-2',
            admin
              ? 'min-w-0 flex-wrap'
              : stackToolbarOnMobile && 'max-sm:flex-wrap'
          )}
        >
          {onSearchChange && (
            <div
              className={cn(
                'relative',
                admin
                  ? 'min-w-0 flex-1 @min-[42rem]/filters:max-w-sm'
                  : ['max-w-sm', stackToolbarOnMobile && 'max-sm:flex-1']
              )}
            >
              <Search
                aria-hidden
                className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
              />
              <Input
                value={search || ''}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchLabel}
                aria-label={searchLabel}
                className={cn('pl-8', !admin && 'h-9')}
              />
            </div>
          )}
          {toolbar && (admin || stackToolbarOnMobile) ? (
            <div
              className={cn(
                'max-w-full min-w-0',
                admin
                  ? onSearchChange &&
                      '@max-[42rem]/filters:order-last @max-[42rem]/filters:basis-full'
                  : 'max-sm:order-last max-sm:basis-full'
              )}
            >
              {toolbar}
            </div>
          ) : (
            toolbar
          )}
          {onRefresh && (
            <Button
              variant="outline"
              size="icon"
              className={cn('ml-auto', !admin && 'size-9')}
              onClick={handleRefresh}
              disabled={busy}
              aria-label={m['common.table.refresh']()}
            >
              <RefreshCw className={cn('size-4', busy && 'animate-spin')} />
            </Button>
          )}
        </div>
      )}

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className={
                      (header.column.columnDef.meta as { className?: string })
                        ?.className
                    }
                  >
                    {flexRender(
                      header.column.columnDef.header,
                      header.getContext()
                    )}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {initialLoading || table.getRowModel().rows.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={columns.length}
                  className={cn(
                    'text-muted-foreground text-center',
                    admin ? 'p-0 whitespace-normal' : 'py-8'
                  )}
                >
                  <span
                    role="status"
                    data-table-status
                    className={cn(
                      'items-center justify-center gap-2',
                      // Keep the message in the viewport as wide columns scroll.
                      admin
                        ? 'sticky left-0 flex w-[100cqw] px-3 py-8 wrap-anywhere'
                        : 'inline-flex'
                    )}
                  >
                    {initialLoading ? (
                      <>
                        <Loader2 aria-hidden className="size-4 animate-spin" />
                        {m['common.table.loading']()}
                      </>
                    ) : (
                      emptyText || m['common.table.no_data']()
                    )}
                  </span>
                </TableCell>
              </TableRow>
            ) : (
              table.getRowModel().rows.map((row) => (
                <TableRow key={row.id}>
                  {row.getVisibleCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      className={
                        (cell.column.columnDef.meta as { className?: string })
                          ?.className
                      }
                    >
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext()
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <div
        className={cn(
          'flex items-center justify-between px-2',
          admin && 'flex-wrap gap-2 max-sm:px-0'
        )}
      >
        <p className="text-muted-foreground text-sm">
          {initialLoading ? '' : m['common.table.total']({ count: total })}
        </p>
        {total > pageSize && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onPageChange(page - 1)}
              disabled={page <= 1}
            >
              <ChevronLeft className="size-4" />
              {m['common.table.previous']()}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onPageChange(page + 1)}
              disabled={page >= totalPages}
            >
              {m['common.table.next']()}
              <ChevronRight className="size-4" />
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
