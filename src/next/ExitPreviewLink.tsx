'use client';
import { usePathname } from 'next/navigation';

/** Leaves draft mode and returns to the page being previewed. `cera.PreviewBanner` shows it. */
export function ExitPreviewLink({ endpoint = '/api/cera/exit-preview', children = 'Exit preview' }: { endpoint?: string; children?: string }) {
  const path = usePathname();
  return <a href={`${endpoint}?path=${encodeURIComponent(path)}`}>{children}</a>;
}
