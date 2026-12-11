// Stand-in for the `cloudflare:workers` module, which only exists in the
// Workers runtime. @cloudflare/workers-oauth-provider imports
// WorkerEntrypoint from it; tests and the Node dev server never use it.
export class WorkerEntrypoint<Env = unknown> {
  constructor(
    public ctx: unknown,
    public env: Env,
  ) {}
}
