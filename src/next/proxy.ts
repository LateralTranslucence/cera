/**
 * Keeps admin sessions fresh: Supabase access tokens expire after an hour,
 * and only the proxy (or a Route Handler) can write the refreshed cookies.
 * The site's proxy.ts:
 *
 *   export { ceraProxy as proxy } from '@lateraltranslucence/cera/next/proxy';
 *   export const config = { matcher: ['/admin/:path*'] };
 *
 * (`config` stays in the site's file: Next reads it without running it.)
 */
import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function ceraProxy(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({ request });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  // Without the project's settings there's no session to refresh; the admin says what's missing.
  if (!url || !key) return response;
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  await supabase.auth.getUser();
  return response;
}
