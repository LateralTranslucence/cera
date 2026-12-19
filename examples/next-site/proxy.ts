// Keeps admin sessions fresh (Supabase access tokens expire after an hour, and only the proxy can write the refreshed cookies),
// and, when the install has several sites, sends each request to its site by domain or path prefix.
export { ceraProxy as proxy } from '@lateraltranslucence/cera/next/proxy';
// Everything but Cera's endpoints, Next's own files and files with an extension.
export const config = { matcher: ['/admin/:path*', '/((?!api/|_next/|.*\\..*).*)'] };
