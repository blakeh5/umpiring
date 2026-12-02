// A stand-in for Cloudflare D1 using Node's built-in SQLite, for local testing only.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

class Stmt {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...params) {
    return new Stmt(this.db, this.sql, params.map((p) => (p === undefined ? null : p)));
  }
  _s() {
    return this.db.prepare(this.sql);
  }
  async first(col) {
    const row = this._s().get(...this.params);
    if (!row) return null;
    const obj = { ...row };
    return col ? obj[col] : obj;
  }
  async all() {
    return { results: this._s().all(...this.params).map((r) => ({ ...r })), success: true };
  }
  async run() {
    const r = this._s().run(...this.params);
    return { success: true, meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
  }
  runSync() {
    return this._s().run(...this.params);
  }
}

export class LocalD1 {
  constructor(file = ':memory:') {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA foreign_keys = ON');
  }
  prepare(sql) {
    return new Stmt(this.db, sql);
  }
  async batch(stmts) {
    this.db.exec('BEGIN');
    try {
      const out = stmts.map((s) => {
        const r = s.runSync();
        return { success: true, meta: { changes: r.changes } };
      });
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async exec(sql) {
    this.db.exec(sql);
  }
  migrate(dir) {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      this.db.exec(readFileSync(join(dir, f), 'utf8'));
    }
  }
}
