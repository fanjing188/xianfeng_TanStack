import { Link } from '@tanstack/react-router';

import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';

export function GuestBadge({ className }: { className?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'border-amber-400/60 bg-amber-500/10 text-amber-800 dark:text-amber-300',
        className
      )}
    >
      {m['admin.identity.guest']()}
    </Badge>
  );
}

export function guestDisplayEmail(
  guestEmail?: string | null,
  email?: string | null
) {
  return [guestEmail?.trim(), email?.trim()].find(
    (value) => value && !value.toLowerCase().endsWith('@guest.invalid')
  );
}

/** Avatar + name + email for admin tables; links to the user's detail page (new tab by default). */
export function UserCell({
  userId,
  name,
  email,
  image,
  userType,
  guestEmail,
  newTab = true,
}: {
  userId: string;
  name?: string | null;
  email?: string | null;
  image?: string | null;
  userType?: string | null;
  guestEmail?: string | null;
  newTab?: boolean;
}) {
  const guest = userType === 'guest';
  const displayName =
    guest && (!name?.trim() || name === 'Guest') ? undefined : name;
  const displayEmail = guest ? guestDisplayEmail(guestEmail, email) : email;
  return (
    <Link
      to="/admin/users/$id"
      params={{ id: userId }}
      {...(newTab && { target: '_blank', rel: 'noopener noreferrer' })}
      className="flex min-w-0 items-center gap-3 rounded-md hover:opacity-80"
    >
      <Avatar className="size-8">
        <AvatarImage src={image || undefined} />
        <AvatarFallback className="text-xs">
          {(
            displayName ||
            displayEmail ||
            (guest ? m['admin.identity.guest']() : '?')
          )
            .charAt(0)
            .toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <div className="flex min-w-0 flex-col">
        <div className="flex flex-wrap items-center gap-1.5">
          {(!guest || displayName) && (
            <span className="truncate text-sm font-medium">
              {displayName || '—'}
            </span>
          )}
          {guest && <GuestBadge />}
        </div>
        <span className="text-muted-foreground truncate text-xs">
          {displayEmail ||
            (guest
              ? `${m['admin.identity.unbound_email']()} · ${userId.slice(0, 8)}`
              : userId)}
        </span>
      </div>
    </Link>
  );
}
