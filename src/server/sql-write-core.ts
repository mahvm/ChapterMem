import type { DatabaseSync } from 'node:sqlite';
import type { SqlWriteBatch } from './db-write-commands.ts';

const WRITE_PREFIX = /^\s*(insert|update|delete|replace)\b/i;

function assertSql(sql: string): void {
  if (!WRITE_PREFIX.test(sql)) {
    throw new Error('写线程只接受 INSERT / UPDATE / DELETE / REPLACE 语句');
  }
}

export function runSqlWriteCore(db: DatabaseSync, batch: SqlWriteBatch): number {
  if (!Array.isArray(batch.statements) || batch.statements.length === 0) return 0;

  const run = () => {
    let changes = 0;
    let lastInsertRowid = 0;
    for (const statement of batch.statements) {
      assertSql(statement.sql);
      const result = db.prepare(statement.sql).run(...(statement.params ?? []));
      changes += Number(result?.changes ?? 0);
      if (/^\s*(insert|replace)\b/i.test(statement.sql) && result?.lastInsertRowid !== undefined) {
        lastInsertRowid = Number(result.lastInsertRowid);
      }
    }
    return batch.returnLastInsertRowid ? lastInsertRowid : changes;
  };

  if (!batch.transaction || batch.statements.length === 1) return run();

  db.exec('BEGIN IMMEDIATE');
  try {
    const changes = run();
    db.exec('COMMIT');
    return changes;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
