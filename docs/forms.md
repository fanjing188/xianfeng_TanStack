# 数据请求与表单

### Client data fetching (TanStack Query + api-client)

Components never call `fetch` directly — they use **TanStack Query** over the typed `@/lib/api-client`. `QueryClientProvider` is mounted in `src/routes/__root.tsx` (`src/lib/query-client.ts`: a fresh client per SSR request, a browser singleton).

`@/lib/api-client` unwraps the `respData`/`respErr` envelope (`{ code, message, data }`) and throws `ApiError` on `code !== 0`:

- `apiGet`/`apiPost`/`apiPut`/`apiPatch`/`apiDelete`
- `pageQuery(base, { page, pageSize, search })` — builds the list query string
- `PageResult<T>` = `{ items: T[]; total: number }`

下例用于同一身份和权限范围内的分页。切换账号或撤权时必须清除或隔离敏感缓存，禁止以已有列表作跨身份占位。写操作确认使用 `useConfirm()`，不用 `window.confirm`。

**List query** (paginated, keeps previous page while fetching):

```tsx
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { apiGet, pageQuery, type PageResult } from '@/lib/api-client';

const listQuery = useQuery({
  queryKey: ['admin-users', page, debouncedSearch],
  queryFn: () =>
    apiGet<PageResult<User>>(
      pageQuery('/api/admin/users', {
        page,
        pageSize: 10,
        search: debouncedSearch,
      })
    ),
  placeholderData: keepPreviousData,
});
// listQuery.data?.items, listQuery.data?.total, listQuery.isFetching
```

**Mutation** (invalidate + toast on success):

```tsx
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { apiPost } from '@/lib/api-client';

const queryClient = useQueryClient();
const mutation = useMutation({
  mutationFn: (vars: { userId: string; credits: number }) =>
    apiPost('/api/admin/users/credits', vars),
  onSuccess: () => {
    toast.success(m['admin.users.credits_granted']());
    queryClient.invalidateQueries({ queryKey: ['admin-users'] });
  },
  onError: (e: Error) => toast.error(e.message),
});
```

Shared hooks live in `src/hooks/` — `usePublicConfig()` (`use-public-config.ts`) and `useUserPermissions()` (`use-user-permissions.ts`). Pass `listQuery.isFetching` to `<DataTable loading={...} />`.

### Forms (TanStack Form + zod)

Forms use **TanStack Form** with zod validation and the `TextField` helper from `@/components/form-field`:

```tsx
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import { TextField } from '@/components/form-field';

const schema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const form = useForm({
  defaultValues: { email: '', password: '' },
  validators: { onSubmit: schema },
  onSubmit: async ({ value }) => {
    /* ... */
  },
});

<form
  onSubmit={(e) => {
    e.preventDefault();
    form.handleSubmit();
  }}
>
  <form.Field name="email">
    {(field) => (
      <TextField
        field={field}
        label={m['common.sign.email_title']()}
        type="email"
      />
    )}
  </form.Field>
  <form.Subscribe selector={(s) => s.isSubmitting}>
    {(isSubmitting) => (
      <Button type="submit" disabled={isSubmitting}>
        Submit
      </Button>
    )}
  </form.Subscribe>
</form>;
```

See `src/routes/(auth)/sign-in.tsx` and the admin dialog forms for reference.
