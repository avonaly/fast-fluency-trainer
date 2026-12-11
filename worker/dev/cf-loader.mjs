// Node module hook for `npm run serve`: resolves `cloudflare:workers` (which
// only the Workers runtime has) to a stand-in.
import { register } from 'node:module';

register(
  `data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === 'cloudflare:workers') return { url: ${JSON.stringify(new URL('./cloudflare-workers.ts', import.meta.url).href)}, shortCircuit: true };
  return next(specifier, context);
}`)}`,
);
