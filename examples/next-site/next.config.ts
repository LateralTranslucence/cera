import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { buildPublic, watchPublic } from './lib/site-files.ts';

const config: NextConfig = {};

// public/ is put together from each site's own static files (sites/<key>/public/, by lib/site-files.ts) before the dev server or a build starts.
export default function nextConfig(phase: string): NextConfig {
  if (phase === PHASE_DEVELOPMENT_SERVER || phase === PHASE_PRODUCTION_BUILD) buildPublic();
  if (phase === PHASE_DEVELOPMENT_SERVER) watchPublic();
  return config;
}
