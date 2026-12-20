// The main site's frame is in its own folder (sites/default/). Next only serves routes from app/, so this hands it over.
export { default, metadata } from '@/sites/default/layout.tsx';
