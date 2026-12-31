// Moves every date a test run reads forward by SHIFT_DAYS, while time still ticks. It finds tests
// that pass today and will fail once the calendar moves (seven did on 1 January 2027).
//
//   SHIFT_DAYS=60 NODE_OPTIONS="--import $PWD/scripts/orchestrator/shift-clock.mjs" npx vitest run
//
// Leave DATABASE_URL unset: Postgres keeps the real date, so database tests would disagree with it.
const offset = Number(process.env.SHIFT_DAYS || 0) * 86_400_000

if (offset && !globalThis.__clockShifted) {
  globalThis.__clockShifted = true
  const RealDate = Date
  class ShiftedDate extends RealDate {
    constructor(...args) {
      if (args.length) super(...args)
      else super(RealDate.now() + offset)
    }

    static now() {
      return RealDate.now() + offset
    }
  }
  globalThis.Date = new Proxy(ShiftedDate, { apply: () => new ShiftedDate().toString() })
}
