import {
  callIncrements,
  USAGE_ANALYTICS_RETENTION_DAYS,
  utcDay,
  type RecordedCall,
  type UsageDay,
  type UsageRefusal,
} from '../usageAnalytics'

const DAY_MS = 86_400_000

/** The part of node:sqlite's `DatabaseSync` this needs, so the package asks for no version of it. */
export interface SqliteDatabase {
  exec(sql: string): void
  prepare(sql: string): {
    run(...values: (string | number)[]): { changes: number | bigint }
    all(...values: (string | number)[]): unknown[]
  }
}

/**
 * The counters of `usageAnalytics` for sites whose keys are in SQLite: one row per key, day and counter. Like there, only
 * counters: never an address, a parameter or the key. Written with each call, inside one transaction, in the file that
 * already counts the request.
 */
export class SqliteUsage {
  private readonly add: ReturnType<SqliteDatabase['prepare']>
  private readonly days: ReturnType<SqliteDatabase['prepare']>
  private readonly old: ReturnType<SqliteDatabase['prepare']>

  constructor(
    private readonly db: SqliteDatabase,
    private readonly now: () => number = Date.now,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS usage_counters (
      key_id INTEGER NOT NULL, day TEXT NOT NULL, counter TEXT NOT NULL, n INTEGER NOT NULL,
      PRIMARY KEY (key_id, day, counter)
    ) STRICT, WITHOUT ROWID`)
    this.add = db.prepare('INSERT INTO usage_counters VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET n = n + excluded.n')
    this.days = db.prepare('SELECT day, counter, n FROM usage_counters WHERE key_id = ? AND day > ? ORDER BY day')
    this.old = db.prepare('DELETE FROM usage_counters WHERE day <= ?')
  }

  /** One answered call. Reporting never breaks an answer: a failed write is logged and dropped. */
  record(keyId: number, call: Omit<RecordedCall, 'at'>): void {
    const at = new Date(this.now())
    this.write(keyId, utcDay(at), callIncrements({ ...call, at }))
  }

  /** A call turned away before it reached an endpoint. */
  refuse(keyId: number, reason: UsageRefusal): void {
    this.write(keyId, utcDay(this.now()), { [`ref.${reason}`]: 1 })
  }

  private write(keyId: number, day: string, counters: Record<string, number>): void {
    try {
      this.db.exec('SAVEPOINT usage_counters')
      try {
        for (const [counter, n] of Object.entries(counters)) this.add.run(keyId, day, counter, n)
      } catch (error) {
        this.db.exec('ROLLBACK TO usage_counters')
        throw error
      } finally {
        this.db.exec('RELEASE usage_counters')
      }
    } catch (error) {
      console.error('[key-panel] a call was not added to the statistics:', (error as Error).message)
    }
  }

  private since = (): string => utcDay(this.now() - USAGE_ANALYTICS_RETENTION_DAYS * DAY_MS)

  /** The recorded days of a key, oldest first. */
  read(keyId: number): UsageDay[] {
    const days = new Map<string, UsageDay>()
    for (const row of this.days.all(keyId, this.since()) as { day: string; counter: string; n: number }[]) {
      if (!days.has(row.day)) days.set(row.day, { day: row.day, e: {} })
      const path = row.counter.split('.')
      const last = path.pop()!
      let at = days.get(row.day) as unknown as Record<string, any>
      for (const name of path) at = at[name] ??= {}
      at[last] = row.n
    }
    return [...days.values()]
  }

  /** Forgets the days past the retention. */
  prune(): number {
    return Number(this.old.run(this.since()).changes)
  }

  forget(keyId: number): void {
    this.db.prepare('DELETE FROM usage_counters WHERE key_id = ?').run(keyId)
  }
}
