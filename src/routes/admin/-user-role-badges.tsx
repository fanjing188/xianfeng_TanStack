import { ROLES } from '@/core/auth/rbac';
import { adminRbacLabel } from '@/lib/admin-rbac-label';
import { m } from '@/paraglide/messages.js';
import { Badge } from '@/components/ui/badge';

export function UserRoleBadges({
  roles,
}: {
  roles: { name: string; title: string }[];
}) {
  if (!roles.length) {
    return <Badge variant="outline">{m['admin.users.regular_role']()}</Badge>;
  }
  return (
    <div className="flex flex-wrap gap-1">
      {roles.map(({ name, title }) => (
        <Badge
          key={name}
          variant={
            name === ROLES.ADMIN || name === ROLES.SUPER_ADMIN
              ? 'default'
              : 'secondary'
          }
          title={name}
        >
          {adminRbacLabel(title || name)}
        </Badge>
      ))}
    </div>
  );
}
