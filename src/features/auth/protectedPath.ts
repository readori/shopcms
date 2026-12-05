/**
 * Paths behind the admin auth gate: the admin UI (`/admin/*`) AND the admin API
 * (`/api/admin/*`) — the API is a separate path, so gating only `/admin` would
 * leave the mutation endpoints open. Pure, so the locale middleware's tests can
 * prove no spelling of a prefixed URL reaches these routes unauthenticated.
 */
export function isProtected(pathname: string): boolean {
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/api/admin' ||
    pathname.startsWith('/api/admin/')
  );
}
