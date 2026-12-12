// Test-only: starts the clock at FFC_TEST_NOW (an ISO time) and lets it run from there, so a test can be run as if it
// were 00:05 UTC. It moves JavaScript's Date only: the database's own now() / defaultNow() (PGlite) still run on the real
// clock, so a test must pass its time to the code (the `now` parameters) rather than rely on a row's default timestamp.
// Use it with NODE_OPTIONS="--require ./tests/support/fake-clock.cjs" (child test processes inherit it).
const at = Date.parse(process.env.FFC_TEST_NOW || "");
if (Number.isFinite(at)) {
  const Real = Date, offset = at - Real.now();
  class FakeDate extends Real {
    constructor(...args) { if (args.length === 0) super(Real.now() + offset); else super(...args); }
    static now() { return Real.now() + offset; }
  }
  globalThis.Date = FakeDate;
}
