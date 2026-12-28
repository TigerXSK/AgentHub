"""SQLite 存取。整個程式共用一條連線，以鎖保護。"""
import json
import sqlite3
import threading
import time
import uuid

from .paths import is_network_path

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS agents(
  id TEXT PRIMARY KEY, name TEXT, color INTEGER, provider TEXT, model TEXT, effort TEXT, role TEXT,
  permission TEXT, config TEXT, archived INTEGER DEFAULT 0, ord INTEGER DEFAULT 0, created REAL);
CREATE TABLE IF NOT EXISTS missions(
  id TEXT PRIMARY KEY, title TEXT, status TEXT, note TEXT, leader_id TEXT, dir TEXT, project_dir TEXT,
  rules TEXT, rules_version INTEGER DEFAULT 1, budget_usd REAL, batch_reports INTEGER DEFAULT 1,
  peer_chat INTEGER DEFAULT 1, auto_turns INTEGER DEFAULT 0, max_auto_turns INTEGER DEFAULT 40,
  archived INTEGER DEFAULT 0, created REAL, updated REAL);
CREATE TABLE IF NOT EXISTS members(
  mission_id TEXT, agent_id TEXT, session_id TEXT, model TEXT, effort TEXT, state TEXT DEFAULT 'idle',
  reason TEXT, cap_usd REAL, alloc_usd REAL, spent_usd REAL DEFAULT 0, tokens INTEGER DEFAULT 0,
  warned INTEGER DEFAULT 0, rules_ack INTEGER DEFAULT 0, brief TEXT, last_activity REAL, dir TEXT,
  PRIMARY KEY(mission_id, agent_id));
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY AUTOINCREMENT, mission_id TEXT, ts REAL, sender TEXT, recipient TEXT, kind TEXT,
  body TEXT, task_id INTEGER, reply_to INTEGER, expect_reply INTEGER DEFAULT 0, files TEXT, status TEXT,
  delivered_ts REAL, read_ts REAL, done_ts REAL, turn_id INTEGER, resent INTEGER DEFAULT 0, meta TEXT);
CREATE INDEX IF NOT EXISTS ix_messages ON messages(mission_id, id);
CREATE INDEX IF NOT EXISTS ix_queue ON messages(status, mission_id, recipient);
CREATE TABLE IF NOT EXISTS tasks(
  id INTEGER PRIMARY KEY AUTOINCREMENT, mission_id TEXT, num INTEGER, title TEXT, detail TEXT, assignee TEXT,
  creator TEXT, status TEXT, note TEXT, due REAL, created REAL, updated REAL);
CREATE INDEX IF NOT EXISTS ix_tasks ON tasks(mission_id, id);
CREATE TABLE IF NOT EXISTS turns(
  id INTEGER PRIMARY KEY AUTOINCREMENT, mission_id TEXT, agent_id TEXT, started REAL, ended REAL, status TEXT,
  model TEXT, effort TEXT, inp INTEGER DEFAULT 0, cached INTEGER DEFAULT 0, out INTEGER DEFAULT 0,
  cost REAL DEFAULT 0, error TEXT, changed TEXT);
CREATE INDEX IF NOT EXISTS ix_turns ON turns(mission_id, id);
CREATE TABLE IF NOT EXISTS activity(
  id INTEGER PRIMARY KEY AUTOINCREMENT, turn_id INTEGER, ts REAL, kind TEXT, title TEXT, detail TEXT);
CREATE INDEX IF NOT EXISTS ix_activity ON activity(turn_id, id);
CREATE TABLE IF NOT EXISTS files(
  id INTEGER PRIMARY KEY AUTOINCREMENT, mission_id TEXT, name TEXT, version INTEGER, size INTEGER, sha256 TEXT,
  sender TEXT, recipients TEXT, note TEXT, store TEXT, ts REAL);
CREATE INDEX IF NOT EXISTS ix_files ON files(mission_id, id);
CREATE TABLE IF NOT EXISTS approvals(
  id INTEGER PRIMARY KEY AUTOINCREMENT, mission_id TEXT, agent_id TEXT, ts REAL, kind TEXT, title TEXT,
  detail TEXT, options TEXT, status TEXT, answer TEXT, decided_ts REAL);
CREATE TABLE IF NOT EXISTS usage(
  key TEXT PRIMARY KEY, source TEXT, sid TEXT, thread TEXT, sub INTEGER, host TEXT, cwd TEXT, model TEXT,
  ts REAL, inp INTEGER, cr INTEGER, w5 INTEGER, w1 INTEGER, out INTEGER, rsn INTEGER, fast INTEGER, cost REAL,
  mission_id TEXT, agent_id TEXT, account TEXT DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_usage_ts ON usage(ts);
CREATE INDEX IF NOT EXISTS ix_usage_sid ON usage(source, sid);
CREATE TABLE IF NOT EXISTS sessions(
  source TEXT, sid TEXT, title TEXT, custom INTEGER DEFAULT 0, mission_id TEXT, agent_id TEXT,
  PRIMARY KEY(source, sid));
CREATE TABLE IF NOT EXISTS limits(
  source TEXT, account TEXT, win TEXT, used REAL, resets REAL, ts REAL, plan TEXT, PRIMARY KEY(source, account, win));
CREATE TABLE IF NOT EXISTS people(
  id TEXT PRIMARY KEY, name TEXT, token TEXT, joined REAL, seen REAL, removed INTEGER DEFAULT 0, info TEXT, pass TEXT);
CREATE TABLE IF NOT EXISTS mission_people(mission_id TEXT, person TEXT, PRIMARY KEY(mission_id, person));
CREATE TABLE IF NOT EXISTS web_sessions(hash TEXT PRIMARY KEY, person TEXT, created REAL);
CREATE TABLE IF NOT EXISTS invites(
  id TEXT PRIMARY KEY, secret TEXT, created REAL, expires REAL, uses INTEGER, left INTEGER);
CREATE TABLE IF NOT EXISTS texts(body TEXT PRIMARY KEY, lang TEXT, data TEXT);
CREATE TABLE IF NOT EXISTS shared_turns(
  team TEXT, turn INTEGER, cwd TEXT, changed TEXT, ts REAL, PRIMARY KEY(team, turn));
"""
# 舊版資料庫缺少的欄位
ADDED = [("people", "trust", "TEXT DEFAULT ''"), ("missions", "most", "TEXT DEFAULT ''"), ("people", "same", "TEXT DEFAULT ''"), ("invites", "same", "TEXT DEFAULT ''"), ("invites", "name", "TEXT DEFAULT ''"), ("mission_people", "readonly", "INTEGER DEFAULT 0"), ("people", "opener", "INTEGER DEFAULT 0"), ("invites", "opener", "INTEGER DEFAULT 0"), ("invites", "solo", "INTEGER DEFAULT 0"),
         ("invites", "missions", "TEXT DEFAULT ''"), ("people", "missions", "TEXT DEFAULT ''"), ("web_sessions", "seen", "REAL"), ("web_sessions", "device", "TEXT DEFAULT ''"),
         ("usage", "account", "TEXT DEFAULT ''"), ("agents", "owner", "TEXT DEFAULT ''"), ("agents", "remote", "TEXT"),
         ("missions", "stop_pct", "REAL"), ("missions", "extra_cap", "REAL"), ("members", "opened", "INTEGER DEFAULT 0"), ("members", "extra", "INTEGER DEFAULT 0"), ("members", "extra_usd", "REAL DEFAULT 0"), ("approvals", "data", "TEXT DEFAULT ''"), ("missions", "team", "INTEGER DEFAULT 0"), ("missions", "creator", "TEXT DEFAULT ''"),
         ("missions", "split", "INTEGER DEFAULT 0"), ("missions", "base", "TEXT DEFAULT ''"), ("members", "branch", "TEXT DEFAULT ''"),
         ("members", "until", "REAL"), ("members", "ctx", "INTEGER"), ("members", "ctx_max", "INTEGER"),
         ("invites", "person", "TEXT DEFAULT ''"), ("invites", "readonly", "INTEGER DEFAULT 0"), ("people", "readonly", "INTEGER DEFAULT 0"), ("invites", "approve", "INTEGER DEFAULT 0"), ("people", "waiting", "INTEGER DEFAULT 0"), ("messages", "person", "TEXT DEFAULT ''"), ("approvals", "person", "TEXT DEFAULT ''")]


def new_id():
    return uuid.uuid4().hex[:12]


def short(line, most=80):
    """任務名稱最多 80 個字，和改名稱的上限一樣。"""
    return line if len(line) <= most else line[:most - 1] + "…"


class DB:
    def __init__(self, path):
        self.lock = threading.RLock()
        self.con = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None, timeout=30)
        self.con.row_factory = sqlite3.Row
        network = is_network_path(path)
        self.con.execute("PRAGMA journal_mode=%s" % ("TRUNCATE" if network else "WAL"))
        self.con.execute("PRAGMA synchronous=NORMAL")
        old = {r["name"] for r in self.con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        self.con.executescript(SCHEMA)
        shared_role = "mission_people" in old and "readonly" not in [r["name"] for r in self.con.execute("PRAGMA table_info(mission_people)")]
        for table, col, kind in ADDED:
            if col not in [r["name"] for r in self.con.execute("PRAGMA table_info(%s)" % table)]:
                self.con.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table, col, kind))
        if "missions" in old and "mission_people" not in old:       # 舊版的「團隊都看得到」：當時在團隊裡的人都看得到
            self.con.execute("INSERT INTO mission_people(mission_id, person) SELECT m.id, p.id FROM missions m, people p WHERE m.team=1 AND p.removed=0")
        if shared_role or "missions" in old and "mission_people" not in old:       # 以前唯讀是整個團隊共用一種，現在每個任務分開：照原本的帶過來
            self.con.execute("INSERT OR IGNORE INTO mission_people(mission_id, person) SELECT m.id, p.id FROM missions m JOIN people p ON p.id=m.creator WHERE p.readonly=1")
            self.con.execute("UPDATE mission_people SET readonly=1 WHERE person IN (SELECT id FROM people WHERE readonly=1)")
        for r in self.con.execute("SELECT id, title FROM missions WHERE title LIKE '%…'").fetchall():      # 1.25.0 以前自動取的名稱只留 28 個字，側欄拉寬也看不到後面
            body = self.con.execute("SELECT body FROM messages WHERE mission_id=? AND sender='user' ORDER BY id LIMIT 1", (r["id"],)).fetchone()
            first, cut = (body["body"] or "").strip().split("\n")[0] if body else "", r["title"][:-1]
            if len(cut.encode("utf-16-le")) == 56 and first.startswith(cut):
                self.con.execute("UPDATE missions SET title=? WHERE id=?", (short(first), r["id"]))

    def all(self, sql, *args):
        with self.lock:
            return [dict(r) for r in self.con.execute(sql, args)]

    def one(self, sql, *args):
        with self.lock:
            r = self.con.execute(sql, args).fetchone()
            return dict(r) if r else None

    def val(self, sql, *args):
        with self.lock:
            r = self.con.execute(sql, args).fetchone()
            return r[0] if r else None

    def run(self, sql, *args):
        with self.lock:
            return self.con.execute(sql, args)

    def insert(self, table, **kw):
        cols = ",".join(kw)
        return self.run("INSERT INTO %s(%s) VALUES(%s)" % (table, cols, ",".join("?" * len(kw))),
                        *kw.values()).lastrowid

    def update(self, table, where, **kw):
        """where 是 {欄位: 值}；欄位名稱一律來自程式本身，不來自使用者輸入。"""
        sql = "UPDATE %s SET %s WHERE %s" % (table, ",".join(k + "=?" for k in kw),
                                             " AND ".join(k + "=?" for k in where))
        return self.run(sql, *kw.values(), *where.values()).rowcount

    def tx(self):
        return _Tx(self)

    def close(self):
        with self.lock:
            self.con.close()

    def get_setting(self, key, default=None):
        v = self.val("SELECT value FROM settings WHERE key=?", key)
        return default if v is None else json.loads(v)

    def set_setting(self, key, value):
        self.run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                 key, json.dumps(value, ensure_ascii=False))


class _Tx:
    """大量寫入用的交易；可重入。"""

    def __init__(self, db):
        self.db = db

    def __enter__(self):
        self.db.lock.acquire()
        self.outer = not self.db.con.in_transaction
        if self.outer:
            self.db.con.execute("BEGIN")
        return self.db

    def __exit__(self, exc, *_):
        try:
            if self.outer:
                self.db.con.execute("ROLLBACK" if exc else "COMMIT")
        finally:
            self.db.lock.release()


def now():
    return time.time()
