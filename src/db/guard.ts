import { isDbFailure, scrub } from "@/lib/safe-error";

// Every query builder is a thenable, so a failure arrives through then()/catch()/finally(). The handle is wrapped once, here,
// and so is everything it returns (builders, transactions): whatever the route, page, cron or after() callback, a database
// failure leaves the db layer as a DbError (src/lib/safe-error.ts), never as drizzle's "Failed query … params: …".
type Fn = (this: unknown, ...a: unknown[]) => unknown;
// Notes: every function property is returned as a fresh arrow (so proxy.m !== proxy.m, and `new proxy.X()` or fn.call(other) do
// not work: nothing in this app does either), and callback arguments (transaction(async (tx) => …)) arrive guarded.
const seen = new WeakMap<object, unknown>();
const fail = (e: unknown): never => { throw isDbFailure(e) ? scrub(e) : e; };

function wrap<T>(v: T): T {
  if (v === null || (typeof v !== "object" && typeof v !== "function")) return v;
  const o = v as unknown as object;
  if (o instanceof Promise) return o.then((r) => r, fail) as T; // transaction(), execute() on some drivers
  if (Array.isArray(o) || o instanceof Date) return v;
  const have = seen.get(o);
  if (have) return have as T;
  const proxy = new Proxy(o, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (prop === "then" && typeof value === "function") return (ok?: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => (value as Fn).call(target, ok, (e: unknown) => (bad ? bad(isDbFailure(e) ? scrub(e) : e) : fail(e)));
      if (prop === "catch" && typeof (target as { then?: unknown }).then === "function") return (bad?: (e: unknown) => unknown) => (proxy as unknown as PromiseLike<unknown>).then(undefined, bad);
      if (prop === "finally" && typeof (target as { then?: unknown }).then === "function") return (done?: () => void) => (proxy as unknown as PromiseLike<unknown>).then((r) => { done?.(); return r; }, (e) => { done?.(); throw e; });
      if (typeof value === "function") {
        // Run on the real object (private fields), with callbacks (transaction(async (tx) => …)) handed a guarded argument.
        return (...args: unknown[]) => wrap((value as Fn).apply(target, args.map((a) => (typeof a === "function" && !isClass(a) ? (...inner: unknown[]) => (a as Fn)(...inner.map(wrap)) : a))));
      }
      return wrap(value);
    },
  });
  seen.set(o, proxy);
  return proxy as T;
}
const isClass = (f: object) => /^class\b/.test(Function.prototype.toString.call(f));

/** The database handle with the guard on. Wrap every handle made for the app (src/db/index.ts), nowhere else. */
export const guardDb = <T extends object>(handle: T): T => wrap(handle);
