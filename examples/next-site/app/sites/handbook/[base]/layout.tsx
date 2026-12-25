// The Handbook site's frame is in its own folder (sites/handbook/). Next only serves routes from app/, so this hands it over.
// [base] is what the site's links start with where it was asked for (the proxy fills it in).
export { default, metadata } from '@/sites/handbook/layout.tsx';
