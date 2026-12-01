// Keeps admin sessions fresh: Supabase access tokens expire after an hour, and only the proxy can write the refreshed cookies.
export { ceraProxy as proxy } from '@lateraltranslucence/cera/next/proxy';
export const config = { matcher: ['/admin/:path*'] };
