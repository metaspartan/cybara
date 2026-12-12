import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync } from "fs";
import { join } from "path";
import { collapsePersistedInstructionLedgers } from "./instruction-ledger-repair";
import { dataDir } from "./paths";
import { nextSessionMessageOrdinalSql } from "./session-message-ordinal";
import { isSealedSecret, openSecret, sealSecret } from "./secret-storage";
import { applyPendingSystemRestore } from "./system-backup";

const restoreStatus = applyPendingSystemRestore();
if (restoreStatus.state === "completed") {
  console.error(`[Database] Restored system backup ${restoreStatus.backupId || ""}`.trim());
}
if (restoreStatus.state === "failed") {
  console.error(`[Database] Backup restore failed: ${restoreStatus.error || "unknown error"}`);
}

const dbPath = join(dataDir, "platform.db");

if (!existsSync(dataDir)) {
  mkdirSync(dataDir, { recursive: true });
}

function restrictPermissions(): void {
  try {
    chmodSync(dataDir, 0o700);
    for (const suffix of ["", "-wal", "-shm"]) {
      const p = `${dbPath}${suffix}`;
      if (existsSync(p)) chmodSync(p, 0o600);
    }
  } catch {}
}
restrictPermissions();

const db = new Database(dbPath);
restrictPermissions();
db.exec("PRAGMA foreign_keys = ON");
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA synchronous = NORMAL");
db.exec("PRAGMA busy_timeout = 5000");
db.exec("PRAGMA secure_delete = ON");

try {
  db.exec(`
  -- Platform configuration
  CREATE TABLE IF NOT EXISTS config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- AI Providers with credentials
  CREATE TABLE IF NOT EXISTS providers (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    name TEXT NOT NULL,
    base_url TEXT,
    api_key TEXT,
    access_token TEXT,
    refresh_token TEXT,
    settings TEXT,
    expires_at INTEGER,
    is_default INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Provider models cache
  CREATE TABLE IF NOT EXISTS provider_models (
    id TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    model_name TEXT,
    context_window INTEGER,
    max_tokens INTEGER,
    reasoning BOOLEAN,
    input_types TEXT,
    cost_input REAL,
    cost_output REAL,
    cost_cache_read REAL,
    cost_cache_write REAL,
    FOREIGN KEY (provider_id) REFERENCES providers(id)
  );

  -- MCP Servers
  CREATE TABLE IF NOT EXISTS mcp_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    command TEXT NOT NULL,
    args TEXT,
    env TEXT,
    url TEXT,
    enabled BOOLEAN DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Agents
  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT DEFAULT 'main',
    model TEXT,
    provider_id TEXT,
    system_prompt TEXT,
    tools TEXT,
    config TEXT,
    status TEXT DEFAULT 'stopped',
    memory_enabled BOOLEAN DEFAULT 0,
    fallback_provider_id TEXT,
    fallback_model TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Messaging Channels
  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    config TEXT NOT NULL,
    enabled INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Scheduled Tasks
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    agent_id TEXT,
    session_id TEXT,
    name TEXT NOT NULL,
    type TEXT DEFAULT 'scheduled',
    schedule TEXT,
    config TEXT,
    status TEXT DEFAULT 'pending',
    last_run DATETIME,
    next_run DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Task Run History
  CREATE TABLE IF NOT EXISTS task_runs (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at DATETIME NOT NULL,
    completed_at DATETIME,
    session_id TEXT,
    result_preview TEXT,
    error TEXT,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  );

  -- Sessions/Conversations
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    channel_type TEXT,
    channel_id TEXT,
    title TEXT,
    status TEXT DEFAULT 'active',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (agent_id) REFERENCES agents(id)
  );

  -- Setup wizard state
  CREATE TABLE IF NOT EXISTS setup_state (
    step TEXT PRIMARY KEY,
    completed INTEGER DEFAULT 0,
    config TEXT
  );

  -- Chat sessions (conversations)
  CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    use_model_router INTEGER NOT NULL DEFAULT 0,
    title TEXT,
    messages TEXT NOT NULL,
    context_state TEXT,
    workspace_dir TEXT,
    parent_session_id TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    room_config TEXT,
    last_read_assistant_message_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS pending_chat_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    client_pending_id TEXT,
    request_json TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    mode TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    materialized INTEGER NOT NULL DEFAULT 0
  );

  -- Chat memory (TOON format - Tools, Objects, Operators, Narratives)
  CREATE TABLE IF NOT EXISTS chat_memory (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    type TEXT NOT NULL,
    content TEXT NOT NULL,
    embedding TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (session_id) REFERENCES chat_sessions(id)
  );

  -- Session messages (all messages sent/received)
  CREATE TABLE IF NOT EXISTS session_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    agent_id TEXT,
    channel_type TEXT,
    channel_id TEXT,
    role TEXT NOT NULL, -- 'user', 'assistant', 'system', 'tool'
    content TEXT NOT NULL,
    metadata TEXT, -- JSON: tool_calls, thinking, etc.
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (session_id) REFERENCES chat_sessions(id)
  );

  CREATE TABLE IF NOT EXISTS session_events (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(session_id, sequence),
    FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS agent_trajectories (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    turn_index INTEGER NOT NULL,
    agent_id TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    request_json TEXT NOT NULL,
    response_json TEXT NOT NULL,
    structure_json TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(session_id, turn_index)
  );

  CREATE TABLE IF NOT EXISTS agent_goldens (
    id TEXT PRIMARY KEY,
    trajectory_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    tags_json TEXT NOT NULL DEFAULT '[]',
    assertions_json TEXT,
    baseline_json TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (trajectory_id) REFERENCES agent_trajectories(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS agent_eval_runs (
    id TEXT PRIMARY KEY,
    golden_id TEXT NOT NULL,
    replay_session_id TEXT,
    status TEXT NOT NULL,
    score REAL,
    diff_json TEXT,
    error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    completed_at DATETIME,
    FOREIGN KEY (golden_id) REFERENCES agent_goldens(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS agent_benchmark_runs (
    id TEXT PRIMARY KEY,
    suite_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    status TEXT NOT NULL DEFAULT 'completed',
    score REAL NOT NULL DEFAULT 0,
    current_task INTEGER NOT NULL DEFAULT 0,
    results_json TEXT NOT NULL,
    error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    completed_at DATETIME
  );

  CREATE TABLE IF NOT EXISTS agent_dataset_runs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    samples_per_prompt INTEGER NOT NULL,
    concurrency INTEGER NOT NULL,
    tools_enabled INTEGER NOT NULL DEFAULT 1,
    max_output_tokens INTEGER NOT NULL DEFAULT 4096,
    sample_timeout_seconds INTEGER NOT NULL DEFAULT 300,
    total_items INTEGER NOT NULL,
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    started_at DATETIME,
    completed_at DATETIME
  );

  CREATE TABLE IF NOT EXISTS agent_dataset_items (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    prompt_index INTEGER NOT NULL,
    sample_index INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    session_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'queued',
    trajectory_id TEXT,
    usage_json TEXT,
    error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    started_at DATETIME,
    completed_at DATETIME,
    UNIQUE(run_id, prompt_index, sample_index),
    FOREIGN KEY (run_id) REFERENCES agent_dataset_runs(id) ON DELETE CASCADE,
    FOREIGN KEY (trajectory_id) REFERENCES agent_trajectories(id) ON DELETE SET NULL
  );

  -- System logs
  CREATE TABLE IF NOT EXISTS system_logs (
    id TEXT PRIMARY KEY,
    level TEXT NOT NULL, -- 'debug', 'info', 'warn', 'error'
    source TEXT NOT NULL, -- 'agent', 'channel', 'tool', 'system'
    message TEXT NOT NULL,
    metadata TEXT, -- JSON: additional context
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Agent activity logs
  CREATE TABLE IF NOT EXISTS agent_logs (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    action TEXT NOT NULL, -- 'spawned', 'message', 'tool_call', 'error', 'completed'
    details TEXT,
    metadata TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Metrics and statistics tracking
  CREATE TABLE IF NOT EXISTS metrics (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL, -- 'token_usage', 'file_operation', 'api_call', 'tool_call', 'agent_execution'
    key TEXT NOT NULL, -- e.g., 'gpt-4', 'read', 'read', 'claude-3-opus'
    value INTEGER NOT NULL, -- Numeric value (tokens, file count, etc.)
    metadata TEXT, -- JSON: additional context like model, provider, file path, etc.
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Lifetime rollup per (type, key), maintained on every metric insert so
  -- dashboard aggregates read ~10K rollup rows instead of scanning millions of
  -- raw rows. Raw-row retention pruning intentionally does NOT reduce these:
  -- they are all-time counters. metadata holds the most recent row's metadata.
  CREATE TABLE IF NOT EXISTS metrics_totals (
    type TEXT NOT NULL,
    key TEXT NOT NULL,
    total REAL NOT NULL DEFAULT 0,
    count INTEGER NOT NULL DEFAULT 0,
    metadata TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (type, key)
  );

  -- Daily aggregates for fast querying
  CREATE TABLE IF NOT EXISTS metrics_daily (
    id TEXT PRIMARY KEY,
    date DATE NOT NULL,
    type TEXT NOT NULL,
    key TEXT NOT NULL,
    value INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(date, type, key)
  );

  -- Channel message logs
  CREATE TABLE IF NOT EXISTS channel_logs (
    id TEXT PRIMARY KEY,
    channel_type TEXT NOT NULL,
    channel_id TEXT,
    direction TEXT NOT NULL, -- 'incoming', 'outgoing'
    sender_id TEXT,
    content TEXT NOT NULL,
    metadata TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Allowed senders for channel security (persisted pairings)
  CREATE TABLE IF NOT EXISTS allowed_senders (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    platform TEXT,
    sender_name TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(channel_id, sender_id)
  );

  -- Create indexes for performance
  CREATE INDEX IF NOT EXISTS idx_session_messages_session ON session_messages(session_id);
  CREATE INDEX IF NOT EXISTS idx_session_messages_session_created ON session_messages(session_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_session_messages_created ON session_messages(created_at);
  CREATE INDEX IF NOT EXISTS idx_session_events_session_sequence ON session_events(session_id, sequence);
  CREATE INDEX IF NOT EXISTS idx_session_events_run_sequence ON session_events(run_id, sequence);
  CREATE INDEX IF NOT EXISTS idx_pending_chat_messages_session_sequence ON pending_chat_messages(session_id, sequence);
  CREATE INDEX IF NOT EXISTS idx_system_logs_level ON system_logs(level);
  CREATE INDEX IF NOT EXISTS idx_system_logs_source ON system_logs(source);
  CREATE INDEX IF NOT EXISTS idx_system_logs_created ON system_logs(created_at);
  CREATE INDEX IF NOT EXISTS idx_agent_logs_agent ON agent_logs(agent_id);
  CREATE INDEX IF NOT EXISTS idx_agent_logs_created ON agent_logs(created_at);
  CREATE INDEX IF NOT EXISTS idx_channel_logs_type ON channel_logs(channel_type);
  CREATE INDEX IF NOT EXISTS idx_channel_logs_created ON channel_logs(created_at);
  CREATE INDEX IF NOT EXISTS idx_allowed_senders_channel ON allowed_senders(channel_id);
  -- metrics is the largest, hottest table (telemetry); every /api/metrics query
  -- filters by type/key and orders by created_at. Without these it was a full
  -- multi-million-row scan per query (the slow Metrics page).
  CREATE INDEX IF NOT EXISTS idx_metrics_type_key ON metrics(type, key);
  CREATE INDEX IF NOT EXISTS idx_metrics_type_key_value ON metrics(type, key, value);
  CREATE INDEX IF NOT EXISTS idx_metrics_type_created ON metrics(type, created_at);
  CREATE INDEX IF NOT EXISTS idx_metrics_type_key_created ON metrics(type, key, created_at);
  CREATE INDEX IF NOT EXISTS idx_metrics_created ON metrics(created_at);
  CREATE INDEX IF NOT EXISTS idx_metrics_daily_date ON metrics_daily(date);
`);
  try {
    const totalsEmpty =
      (db.query("SELECT COUNT(*) as c FROM metrics_totals").get() as { c: number }).c === 0;
    if (totalsEmpty) {
      const started = Date.now();
      db.exec(
        `INSERT INTO metrics_totals (type, key, total, count, metadata, updated_at)
         SELECT type, key, SUM(value), COUNT(*), metadata, MAX(created_at)
         FROM metrics GROUP BY type, key`
      );
      const rows = (db.query("SELECT COUNT(*) as c FROM metrics_totals").get() as { c: number }).c;
      if (rows > 0) {
        console.error(
          `[Database] Migration: backfilled metrics_totals (${rows} rollup rows in ${Date.now() - started}ms)`
        );
      }
    }
  } catch (error) {
    console.warn("[Database] metrics_totals backfill failed:", error);
  }

  try {
    db.exec("ALTER TABLE providers ADD COLUMN settings TEXT");
    console.error("[Database] Migration: Added settings column to providers");
  } catch {}

  try {
    db.exec("ALTER TABLE agents ADD COLUMN fallback_provider_id TEXT");
    console.error("[Database] Migration: Added fallback_provider_id column");
  } catch {}

  try {
    db.exec("ALTER TABLE agents ADD COLUMN fallback_model TEXT");
    console.error("[Database] Migration: Added fallback_model column");
  } catch {}

  try {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN workspace_dir TEXT");
    console.error("[Database] Migration: Added workspace_dir column to chat_sessions");
  } catch {}

  try {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN parent_session_id TEXT");
    console.error("[Database] Migration: Added parent_session_id column to chat_sessions");
  } catch {}

  try {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN title TEXT");
    console.error("[Database] Migration: Added title column to chat_sessions");
  } catch {}

  try {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0");
    console.error("[Database] Migration: Added pinned column to chat_sessions");
  } catch {}

  try {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN context_state TEXT");
    console.error("[Database] Migration: Added context_state column to chat_sessions");
  } catch {}

  try {
    db.exec("ALTER TABLE session_messages ADD COLUMN ordinal INTEGER");
    console.error("[Database] Migration: Added logical ordinal to session_messages");
  } catch {}

  try {
    db.exec("UPDATE session_messages SET ordinal = rowid WHERE ordinal IS NULL");
    db.exec(
      "CREATE INDEX IF NOT EXISTS idx_session_messages_session_order ON session_messages(session_id, ordinal, id)"
    );
  } catch {}

  try {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN use_model_router INTEGER NOT NULL DEFAULT 0");
    console.error("[Database] Migration: Added use_model_router column to chat_sessions");
  } catch {}

  try {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN room_config TEXT");
    console.error("[Database] Migration: Added room_config column to chat_sessions");
  } catch {}

  try {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN last_read_assistant_message_id TEXT");
    console.error("[Database] Migration: Added session read cursors");
  } catch {}

  try {
    const migrationKey = "migration.session_read_cursors_v1";
    const migrated = db.query("SELECT value FROM config WHERE key = ?").get(migrationKey);
    if (!migrated) {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.exec(`
          UPDATE chat_sessions
          SET last_read_assistant_message_id = COALESCE(
            (
              SELECT sm.id
              FROM session_messages sm
              WHERE sm.session_id = chat_sessions.id AND sm.role = 'assistant'
              ORDER BY sm.rowid DESC
              LIMIT 1
            ),
            '__read__'
          )
        `);
        db.query("INSERT INTO config (key, value) VALUES (?, ?)").run(migrationKey, "1");
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
  } catch (error) {
    console.warn("[Database] session read cursor backfill failed:", error);
  }

  try {
    const migrationKey = "migration.instruction_ledger_collapse_v1";
    const migrated = db.query("SELECT value FROM config WHERE key = ?").get(migrationKey);
    if (!migrated) {
      const repaired = collapsePersistedInstructionLedgers(db);
      if (repaired > 0) {
        console.error(
          `[Database] Migration: Collapsed superseded instruction ledgers in ${repaired} session(s)`
        );
      }
      db.query("INSERT INTO config (key, value) VALUES (?, ?)").run(migrationKey, "1");
    }
  } catch (error) {
    console.warn("[Database] instruction ledger collapse failed:", error);
  }
  try {
    db.exec("ALTER TABLE mcp_servers ADD COLUMN url TEXT");
    console.error("[Database] Migration: Added url column to mcp_servers");
  } catch {}

  try {
    db.exec("ALTER TABLE tasks ADD COLUMN session_id TEXT");
    console.error("[Database] Migration: Added session_id column to tasks");
  } catch {}

  for (const sql of [
    "ALTER TABLE agent_benchmark_runs ADD COLUMN status TEXT NOT NULL DEFAULT 'completed'",
    "ALTER TABLE agent_benchmark_runs ADD COLUMN current_task INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE agent_benchmark_runs ADD COLUMN error TEXT",
    "ALTER TABLE agent_benchmark_runs ADD COLUMN completed_at DATETIME",
  ]) {
    try {
      db.exec(sql);
    } catch {}
  }

  try {
    db.exec("ALTER TABLE agent_goldens ADD COLUMN assertions_json TEXT");
  } catch {}

  for (const sql of [
    "ALTER TABLE agent_dataset_runs ADD COLUMN max_output_tokens INTEGER NOT NULL DEFAULT 4096",
    "ALTER TABLE agent_dataset_runs ADD COLUMN sample_timeout_seconds INTEGER NOT NULL DEFAULT 300",
  ]) {
    try {
      db.exec(sql);
    } catch {}
  }

  try {
    db.exec(
      "CREATE INDEX IF NOT EXISTS idx_chat_sessions_pinned_updated ON chat_sessions(pinned DESC, updated_at DESC)"
    );
  } catch (error) {
    console.error("[Database] Index creation error (pinned):", error);
  }
} catch (error) {
  console.error("[Database] Schema creation error:", error);
}

db.exec(`
  -- Platform configuration
  CREATE TABLE IF NOT EXISTS config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- AI Providers with credentials
  CREATE TABLE IF NOT EXISTS providers (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    name TEXT NOT NULL,
    base_url TEXT,
    api_key TEXT,
    access_token TEXT,
    refresh_token TEXT,
    settings TEXT,
    expires_at INTEGER,
    is_default INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Provider models cache
  CREATE TABLE IF NOT EXISTS provider_models (
    id TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    model_name TEXT,
    context_window INTEGER,
    max_tokens INTEGER,
    reasoning BOOLEAN,
    input_types TEXT,
    cost_input REAL,
    cost_output REAL,
    cost_cache_read REAL,
    cost_cache_write REAL,
    FOREIGN KEY (provider_id) REFERENCES providers(id)
  );

  -- MCP Servers
  CREATE TABLE IF NOT EXISTS mcp_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    command TEXT NOT NULL,
    args TEXT,
    env TEXT,
    url TEXT,
    enabled BOOLEAN DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Agents
  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT DEFAULT 'main',
    model TEXT,
    provider_id TEXT,
    system_prompt TEXT,
    tools TEXT,
    config TEXT,
    status TEXT DEFAULT 'stopped',
    memory_enabled BOOLEAN DEFAULT 0,
    fallback_provider_id TEXT,
    fallback_model TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Messaging Channels
  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    config TEXT NOT NULL,
    enabled INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Scheduled Tasks
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    agent_id TEXT,
    session_id TEXT,
    name TEXT NOT NULL,
    type TEXT DEFAULT 'scheduled',
    schedule TEXT,
    config TEXT,
    status TEXT DEFAULT 'pending',
    last_run DATETIME,
    next_run DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Sessions/Conversations
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    channel_type TEXT,
    channel_id TEXT,
    title TEXT,
    status TEXT DEFAULT 'active',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (agent_id) REFERENCES agents(id)
  );

  -- Setup wizard state
  CREATE TABLE IF NOT EXISTS setup_state (
    step TEXT PRIMARY KEY,
    completed INTEGER DEFAULT 0,
    config TEXT
  );

  -- Chat sessions (conversations)
  CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    title TEXT,
    messages TEXT NOT NULL,
    context_state TEXT,
    workspace_dir TEXT,
    parent_session_id TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    room_config TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS pending_chat_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    client_pending_id TEXT,
    request_json TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    mode TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    materialized INTEGER NOT NULL DEFAULT 0
  );

  -- Chat memory (TOON format - Tools, Objects, Operators, Narratives)
  CREATE TABLE IF NOT EXISTS chat_memory (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    type TEXT NOT NULL,
    content TEXT NOT NULL,
    embedding TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (session_id) REFERENCES chat_sessions(id)
  );

  CREATE TABLE IF NOT EXISTS agent_dataset_runs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    samples_per_prompt INTEGER NOT NULL,
    concurrency INTEGER NOT NULL,
    tools_enabled INTEGER NOT NULL DEFAULT 1,
    max_output_tokens INTEGER NOT NULL DEFAULT 4096,
    sample_timeout_seconds INTEGER NOT NULL DEFAULT 300,
    total_items INTEGER NOT NULL,
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    started_at DATETIME,
    completed_at DATETIME
  );

  CREATE TABLE IF NOT EXISTS agent_dataset_items (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    prompt_index INTEGER NOT NULL,
    sample_index INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    session_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'queued',
    trajectory_id TEXT,
    usage_json TEXT,
    error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    started_at DATETIME,
    completed_at DATETIME,
    UNIQUE(run_id, prompt_index, sample_index),
    FOREIGN KEY (run_id) REFERENCES agent_dataset_runs(id) ON DELETE CASCADE,
    FOREIGN KEY (trajectory_id) REFERENCES agent_trajectories(id) ON DELETE SET NULL
  );
`);

db.exec("DELETE FROM agent_eval_runs WHERE golden_id NOT IN (SELECT id FROM agent_goldens)");

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_chat_sessions_agent ON chat_sessions(agent_id);
  CREATE INDEX IF NOT EXISTS idx_pending_chat_messages_session_sequence ON pending_chat_messages(session_id, sequence);
  CREATE INDEX IF NOT EXISTS idx_chat_memory_session ON chat_memory(session_id);
  CREATE INDEX IF NOT EXISTS idx_agent_trajectories_session ON agent_trajectories(session_id, turn_index);
  CREATE INDEX IF NOT EXISTS idx_agent_benchmark_runs_created ON agent_benchmark_runs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_agent_dataset_runs_created ON agent_dataset_runs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_agent_dataset_items_run_status ON agent_dataset_items(run_id, status, prompt_index, sample_index);
  CREATE INDEX IF NOT EXISTS idx_agent_goldens_updated ON agent_goldens(updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_agent_eval_runs_golden ON agent_eval_runs(golden_id, created_at DESC);
`);

const prepare = (sql: string) => db.prepare(sql);

function serializeJsonColumn(value: unknown): string | null {
  if (value === undefined || value === null) return null;

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
      JSON.parse(trimmed);
      return trimmed;
    } catch {
      return JSON.stringify(trimmed);
    }
  }

  return JSON.stringify(value);
}

const stmts = {
  config: {
    get: prepare("SELECT value FROM config WHERE key = ?"),
    set: prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)"),
    all: prepare("SELECT key, value FROM config"),
  },
  providers: {
    all: prepare("SELECT * FROM providers ORDER BY created_at DESC"),
    get: prepare("SELECT * FROM providers WHERE id = ?"),
    create: prepare(
      "INSERT INTO providers (id, provider, name, base_url, api_key, access_token, refresh_token, settings, expires_at, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ),
    update: prepare(
      "UPDATE providers SET name=?, base_url=?, api_key=?, access_token=?, refresh_token=?, settings=?, expires_at=?, is_default=?, updated_at=CURRENT_TIMESTAMP WHERE id=?"
    ),
    delete: prepare("DELETE FROM providers WHERE id = ?"),
    migrateSecrets: prepare(
      "UPDATE providers SET api_key=?, access_token=?, refresh_token=? WHERE id=?"
    ),
  },
  providerModels: {
    all: prepare("SELECT * FROM provider_models"),
    byProvider: prepare("SELECT * FROM provider_models WHERE provider_id = ?"),
    byModelId: prepare("SELECT * FROM provider_models WHERE model_id = ? LIMIT 1"),
    deleteByProvider: prepare("DELETE FROM provider_models WHERE provider_id = ?"),
    deleteOrphans: prepare(
      "DELETE FROM provider_models WHERE provider_id NOT IN (SELECT id FROM providers)"
    ),
    upsert: prepare(
      "INSERT OR REPLACE INTO provider_models (id, provider_id, model_id, model_name, context_window, max_tokens, reasoning, input_types, cost_input, cost_output, cost_cache_read, cost_cache_write) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ),
  },
  mcpServers: {
    all: prepare("SELECT * FROM mcp_servers ORDER BY created_at DESC"),
    get: prepare("SELECT * FROM mcp_servers WHERE id = ?"),
    create: prepare(
      "INSERT INTO mcp_servers (id, name, command, args, env, url, enabled) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ),
    update: prepare(
      "UPDATE mcp_servers SET name=?, command=?, args=?, env=?, url=?, enabled=? WHERE id=?"
    ),
    delete: prepare("DELETE FROM mcp_servers WHERE id = ?"),
    migrateEnv: prepare("UPDATE mcp_servers SET env=? WHERE id=?"),
  },
  agents: {
    all: prepare("SELECT * FROM agents ORDER BY created_at DESC"),
    get: prepare("SELECT * FROM agents WHERE id = ?"),
    create: prepare(
      "INSERT INTO agents (id, name, type, model, provider_id, system_prompt, tools, config, status, memory_enabled, fallback_provider_id, fallback_model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ),
    update: prepare(
      "UPDATE agents SET name=?, type=?, model=?, provider_id=?, system_prompt=?, tools=?, config=?, status=?, memory_enabled=?, fallback_provider_id=?, fallback_model=?, updated_at=CURRENT_TIMESTAMP WHERE id=?"
    ),
    updateStatus: prepare("UPDATE agents SET status=? WHERE id=?"),
    delete: prepare("DELETE FROM agents WHERE id = ?"),
  },
  channels: {
    all: prepare("SELECT * FROM channels ORDER BY created_at DESC"),
    get: prepare("SELECT * FROM channels WHERE id = ?"),
    create: prepare(
      "INSERT INTO channels (id, type, name, config, enabled) VALUES (?, ?, ?, ?, ?)"
    ),
    update: prepare(
      "UPDATE channels SET name=COALESCE(?, name), config=COALESCE(?, config), enabled=COALESCE(?, enabled) WHERE id=?"
    ),
    delete: prepare("DELETE FROM channels WHERE id = ?"),
    migrateConfig: prepare("UPDATE channels SET config=? WHERE id=?"),
  },
  tasks: {
    all: prepare("SELECT * FROM tasks ORDER BY created_at DESC"),
    get: prepare("SELECT * FROM tasks WHERE id = ?"),
    create: prepare(
      "INSERT INTO tasks (id, agent_id, session_id, name, type, schedule, config, status, next_run) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ),
    update: prepare("UPDATE tasks SET status=?, last_run=?, next_run=? WHERE id=?"),
    replace: prepare(
      "UPDATE tasks SET agent_id=?, session_id=?, name=?, type=?, schedule=?, config=?, status=?, next_run=? WHERE id=?"
    ),
    delete: prepare("DELETE FROM tasks WHERE id = ?"),
  },
  taskRuns: {
    getByTask: prepare(
      "SELECT * FROM task_runs WHERE task_id = ? ORDER BY started_at DESC LIMIT 10"
    ),
    create: prepare(
      "INSERT INTO task_runs (id, task_id, status, started_at, completed_at, session_id, result_preview, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ),
    updateComplete: prepare(
      "UPDATE task_runs SET status=?, completed_at=?, session_id=?, result_preview=?, error=? WHERE id=?"
    ),
    getRecent: prepare(
      "SELECT tr.*, t.name as task_name FROM task_runs tr JOIN tasks t ON tr.task_id = t.id ORDER BY tr.started_at DESC LIMIT 20"
    ),
  },
  setup: {
    getStep: prepare("SELECT * FROM setup_state WHERE step = ?"),
    setStep: prepare(
      "INSERT OR REPLACE INTO setup_state (step, completed, config) VALUES (?, ?, ?)"
    ),
    all: prepare("SELECT step, completed FROM setup_state"),
  },
  chatSessions: {
    get: prepare("SELECT * FROM chat_sessions WHERE id = ?"),
    ensure: prepare(
      `INSERT INTO chat_sessions (id, agent_id, messages, created_at, updated_at)
       VALUES (?, ?, '[]', COALESCE(?, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO NOTHING`
    ),
    upsert: prepare(
      `INSERT INTO chat_sessions (id, agent_id, title, messages, workspace_dir, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         agent_id = excluded.agent_id,
         title = excluded.title,
         messages = excluded.messages,
         workspace_dir = excluded.workspace_dir,
         created_at = excluded.created_at,
         updated_at = excluded.updated_at`
    ),
    updateWorkspace: prepare(
      "UPDATE chat_sessions SET workspace_dir = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ),
    updateTitle: prepare(
      "UPDATE chat_sessions SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ),
    updateRouting: prepare(
      "UPDATE chat_sessions SET agent_id = ?, use_model_router = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ),
    getWorkspace: prepare("SELECT workspace_dir FROM chat_sessions WHERE id = ?"),
    getTitle: prepare("SELECT title FROM chat_sessions WHERE id = ?"),
    getRoomConfig: prepare("SELECT room_config FROM chat_sessions WHERE id = ?"),
    setRoomConfig: prepare(
      "UPDATE chat_sessions SET room_config = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ),
    setPinned: prepare("UPDATE chat_sessions SET pinned = ? WHERE id = ?"),
    markRead: prepare(
      `UPDATE chat_sessions
       SET last_read_assistant_message_id = (
         SELECT id FROM session_messages
         WHERE session_id = ? AND role = 'assistant'
         ORDER BY rowid DESC LIMIT 1
       )
       WHERE id = ?
       RETURNING id`
    ),
    delete: prepare("DELETE FROM chat_sessions WHERE id = ?"),
    list: prepare("SELECT * FROM chat_sessions ORDER BY pinned DESC, updated_at DESC"),
  },
  chatMemory: {
    getBySession: prepare("SELECT * FROM chat_memory WHERE session_id = ? ORDER BY created_at ASC"),
    add: prepare(
      "INSERT INTO chat_memory (id, session_id, type, content, embedding) VALUES (?, ?, ?, ?, ?)"
    ),
    search: prepare(
      "SELECT * FROM chat_memory WHERE content LIKE ? ORDER BY created_at DESC LIMIT ?"
    ),
  },
  sessionMessages: {
    getBySession: prepare(
      "SELECT * FROM session_messages WHERE session_id = ? ORDER BY COALESCE(ordinal, rowid) ASC, rowid ASC"
    ),
    add: prepare(
      `INSERT INTO session_messages (id, session_id, agent_id, channel_type, channel_id, role, content, metadata, created_at, ordinal)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, COALESCE(?9, CURRENT_TIMESTAMP), (${nextSessionMessageOrdinalSql("?2")}))`
    ),
    list: prepare("SELECT * FROM session_messages ORDER BY created_at DESC LIMIT 1000"),
    listSince: prepare(
      "SELECT * FROM session_messages WHERE datetime(created_at) > datetime(?) ORDER BY created_at DESC LIMIT 1000"
    ),
    recentByRole: prepare(
      "SELECT role, substr(content, 1, 4000) as content FROM session_messages WHERE role = ? AND content != '' ORDER BY created_at DESC LIMIT ?"
    ),
    search: prepare(
      "SELECT * FROM session_messages WHERE content LIKE ? ORDER BY created_at DESC LIMIT ?"
    ),
  },
  sessionEvents: {
    append: prepare(
      `INSERT INTO session_events (id, session_id, run_id, sequence, event_type, payload)
       VALUES (?, ?, ?, (SELECT COALESCE(MAX(sequence), 0) + 1 FROM session_events WHERE session_id = ?), ?, ?)
       RETURNING id, session_id, run_id, sequence, event_type, payload, created_at`
    ),
    bySession: prepare(
      "SELECT * FROM session_events WHERE session_id = ? AND sequence > ? ORDER BY sequence ASC LIMIT ?"
    ),
    byRun: prepare("SELECT * FROM session_events WHERE run_id = ? ORDER BY sequence ASC LIMIT ?"),
    byRunAfter: prepare(
      "SELECT * FROM session_events WHERE run_id = ? AND sequence > ? ORDER BY sequence ASC LIMIT ?"
    ),
    incompleteRuns: prepare(
      `SELECT run_id as runId, MIN(sequence) as firstSequence, MAX(sequence) as lastSequence
       FROM session_events
       WHERE session_id = ?
       GROUP BY run_id
       HAVING SUM(CASE WHEN event_type = 'run_started' THEN 1 ELSE 0 END) > 0
          AND SUM(CASE WHEN event_type = 'run_completed' THEN 1 ELSE 0 END) = 0
       ORDER BY firstSequence ASC`
    ),
    latestSequence: prepare(
      "SELECT COALESCE(MAX(sequence), 0) AS sequence FROM session_events WHERE session_id = ?"
    ),
    deleteRecoveryCompletion: prepare(
      `DELETE FROM session_events
       WHERE session_id = ?
         AND run_id = ?
         AND event_type = 'run_completed'
         AND json_extract(payload, '$.source') = 'gateway_crash_recovery'`
    ),
    deleteBySession: prepare("DELETE FROM session_events WHERE session_id = ?"),
  },
  systemLogs: {
    add: prepare(
      "INSERT INTO system_logs (id, level, source, message, metadata) VALUES (?, ?, ?, ?, ?)"
    ),
    getByLevel: prepare(
      "SELECT * FROM system_logs WHERE level = ? ORDER BY created_at DESC LIMIT 1000"
    ),
    getBySource: prepare(
      "SELECT * FROM system_logs WHERE source = ? ORDER BY created_at DESC LIMIT 1000"
    ),
    list: prepare("SELECT * FROM system_logs ORDER BY created_at DESC LIMIT 1000"),
    listSince: prepare(
      "SELECT * FROM system_logs WHERE datetime(created_at) > datetime(?) ORDER BY created_at DESC LIMIT 1000"
    ),
    search: prepare(
      "SELECT * FROM system_logs WHERE message LIKE ? ORDER BY created_at DESC LIMIT ?"
    ),
  },
  agentLogs: {
    add: prepare(
      "INSERT INTO agent_logs (id, agent_id, action, details, metadata) VALUES (?, ?, ?, ?, ?)"
    ),
    getByAgent: prepare(
      "SELECT * FROM agent_logs WHERE agent_id = ? ORDER BY created_at DESC LIMIT 1000"
    ),
    list: prepare("SELECT * FROM agent_logs ORDER BY created_at DESC LIMIT 1000"),
    listSince: prepare(
      "SELECT * FROM agent_logs WHERE datetime(created_at) > datetime(?) ORDER BY created_at DESC LIMIT 1000"
    ),
    search: prepare(
      "SELECT * FROM agent_logs WHERE action LIKE ? OR details LIKE ? ORDER BY created_at DESC LIMIT ?"
    ),
  },
  channelLogs: {
    add: prepare(
      "INSERT INTO channel_logs (id, channel_type, channel_id, direction, sender_id, content, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ),
    getByChannel: prepare(
      "SELECT * FROM channel_logs WHERE channel_type = ? AND channel_id = ? ORDER BY created_at DESC LIMIT 1000"
    ),
    list: prepare("SELECT * FROM channel_logs ORDER BY created_at DESC LIMIT 1000"),
    listSince: prepare(
      "SELECT * FROM channel_logs WHERE datetime(created_at) > datetime(?) ORDER BY created_at DESC LIMIT 1000"
    ),
    search: prepare(
      "SELECT * FROM channel_logs WHERE content LIKE ? ORDER BY created_at DESC LIMIT ?"
    ),
  },
  metrics: {
    add: prepare("INSERT INTO metrics (id, type, key, value, metadata) VALUES (?, ?, ?, ?, ?)"),
    addTotal: prepare(
      `INSERT INTO metrics_totals (type, key, total, count, metadata) VALUES (?, ?, ?, 1, ?)
       ON CONFLICT(type, key) DO UPDATE SET
         total = total + excluded.total,
         count = count + 1,
         metadata = COALESCE(excluded.metadata, metadata),
         updated_at = CURRENT_TIMESTAMP`
    ),
    incrementDaily: prepare(
      `INSERT INTO metrics_daily (id, date, type, key, value) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(date, type, key) DO UPDATE SET
         value = value + excluded.value`
    ),
    getByType: prepare("SELECT * FROM metrics WHERE type = ? ORDER BY created_at DESC"),
    getByTypeSince: prepare(
      "SELECT * FROM metrics WHERE type = ? AND created_at >= ? ORDER BY created_at DESC"
    ),
    getByTypeRecent: prepare(
      "SELECT * FROM metrics WHERE type = ? ORDER BY created_at DESC LIMIT ?"
    ),
    getTotal: prepare("SELECT total FROM metrics_totals WHERE type = ? AND key = ?"),
    getCount: prepare("SELECT count FROM metrics_totals WHERE type = ? AND key = ?"),
    getTotalRaw: prepare("SELECT SUM(value) as total FROM metrics WHERE type = ? AND key = ?"),
    getCountRaw: prepare("SELECT COUNT(*) as count FROM metrics WHERE type = ? AND key = ?"),
    getTotalByType: prepare("SELECT SUM(total) as total FROM metrics_totals WHERE type = ?"),
    countByType: prepare("SELECT SUM(count) as count FROM metrics_totals WHERE type = ?"),
    countByTypeMetadataLike: prepare(
      "SELECT COUNT(*) as count FROM metrics WHERE type = ? AND metadata LIKE ?"
    ),
    countByTypeSince: prepare(
      "SELECT COUNT(*) as count FROM metrics WHERE type = ? AND created_at >= ?"
    ),
    countByTypeMetadataLikeSince: prepare(
      "SELECT COUNT(*) as count FROM metrics WHERE type = ? AND metadata LIKE ? AND created_at >= ?"
    ),
    getKeyTotalsWithLatestMetadata: prepare(
      "SELECT key, total, metadata, updated_at as created_at FROM metrics_totals WHERE type = ?"
    ),
    getKeyAggregates: prepare("SELECT key, total, count FROM metrics_totals WHERE type = ?"),
    getKeyTotalsSince: prepare(
      "SELECT key, SUM(value) as total FROM metrics WHERE type = ? AND created_at >= ? GROUP BY key"
    ),
    getTotalSince: prepare(
      "SELECT SUM(value) as total FROM metrics WHERE type = ? AND key = ? AND created_at >= ? AND created_at < ?"
    ),
    getLatestValue: prepare(
      "SELECT value FROM metrics WHERE type = ? AND key = ? ORDER BY created_at DESC LIMIT 1"
    ),
    getTopKeys: prepare(
      "SELECT key, total FROM metrics_totals WHERE type = ? ORDER BY total DESC LIMIT 20"
    ),
    getByDate: prepare(
      "SELECT * FROM metrics WHERE type = ? AND date(created_at) = ? ORDER BY created_at DESC"
    ),
    getDailyTotalsFromRaw: prepare(
      "SELECT type, SUM(value) as total FROM metrics WHERE date(created_at) = ? GROUP BY type"
    ),
    getDailyTotalsFromRawRange: prepare(
      "SELECT date(created_at) as date, type, SUM(value) as total FROM metrics WHERE created_at >= ? AND created_at < ? GROUP BY date(created_at), type"
    ),
    addDaily: prepare(
      "INSERT OR REPLACE INTO metrics_daily (id, date, type, key, value) VALUES (?, ?, ?, ?, ?)"
    ),
    getDaily: prepare(
      "SELECT * FROM metrics_daily WHERE date = ? AND type = ? ORDER BY value DESC"
    ),
    getDailyTotals: prepare(
      "SELECT type, SUM(value) as total FROM metrics_daily WHERE date = ? GROUP BY type"
    ),
    getDailyTotalsRange: prepare(
      "SELECT date, type, SUM(value) as total FROM metrics_daily WHERE date >= ? AND date < ? GROUP BY date, type"
    ),
    deleteOlderThan: prepare(
      "DELETE FROM metrics WHERE created_at < datetime('now', '-' || ? || ' days')"
    ),
    compactGatewayTelemetry: prepare(
      `DELETE FROM metrics WHERE rowid IN (
         SELECT rowid FROM metrics INDEXED BY idx_metrics_type_created
         WHERE type IN ('api_status', 'api_endpoint')
            OR (type = 'api_call' AND key IN ('success', 'error'))
         LIMIT ?
       )`
    ),
    count: prepare("SELECT COUNT(*) as count FROM metrics"),
  },
};

type StoredRow = Record<string, unknown>;

function storedString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function providerSecretContext(id: string, field: string): string {
  return `provider:${id}:${field}`;
}

function tryOpenStoredSecret(value: string, context: string): string | null {
  try {
    return openSecret(value, context);
  } catch {
    console.warn(
      `[Database] Stored credential for ${context} could not be decrypted; the encryption key may have changed. Re-enter this credential.`
    );
    return null;
  }
}

function openProviderRow(row: unknown): Provider | undefined {
  if (!row || typeof row !== "object" || Array.isArray(row)) return undefined;
  const result = { ...(row as StoredRow) };
  const id = storedString(result.id) ?? "";
  for (const field of ["api_key", "access_token", "refresh_token"] as const) {
    const value = storedString(result[field]);
    if (value) {
      const opened = tryOpenStoredSecret(value, providerSecretContext(id, field));
      if (opened === null) delete result[field];
      else result[field] = opened;
    }
  }
  const settings = storedString(result.settings);
  if (settings) {
    try {
      const parsed = JSON.parse(settings) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        result.settings = parsed;
      } else {
        delete result.settings;
      }
    } catch {
      delete result.settings;
    }
  }
  return result as unknown as Provider;
}

function sealProviderValue(id: string, field: string, value: string | undefined): string | null {
  return value ? sealSecret(value, providerSecretContext(id, field)) : null;
}

function openChannelRow(row: unknown): Channel | undefined {
  if (!row || typeof row !== "object" || Array.isArray(row)) return undefined;
  const result = { ...(row as StoredRow) };
  const id = storedString(result.id) ?? "";
  const config = storedString(result.config);
  if (config) result.config = tryOpenStoredSecret(config, `channel:${id}:config`) ?? "{}";
  return result as unknown as Channel;
}

function openMcpServerRow(row: unknown): MCPServer | undefined {
  if (!row || typeof row !== "object" || Array.isArray(row)) return undefined;
  const result = { ...(row as StoredRow) };
  const id = storedString(result.id) ?? "";
  const env = storedString(result.env);
  if (env) result.env = tryOpenStoredSecret(env, `mcp:${id}:env`) ?? "";
  return result as unknown as MCPServer;
}

function scrubMigratedPlaintext(): void {
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch {}
  try {
    db.exec("VACUUM");
  } catch (error) {
    console.warn(
      "[Database] Could not compact the database after sealing legacy credentials; " +
        "previous plaintext may remain in freed pages.",
      error instanceof Error ? error.message : error
    );
    return;
  }
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch {}
}

function migrateStoredCredentials(): void {
  let sealedAny = false;
  const providers = stmts.providers.all.all() as StoredRow[];
  for (const provider of providers) {
    const id = storedString(provider.id);
    if (!id) continue;
    const values = (["api_key", "access_token", "refresh_token"] as const).map((field) => {
      const value = storedString(provider[field]);
      return value ? sealSecret(value, providerSecretContext(id, field)) : null;
    });
    const originalValues = [provider.api_key, provider.access_token, provider.refresh_token];
    if (values.some((value, index) => value !== originalValues[index])) {
      stmts.providers.migrateSecrets.run(values[0], values[1], values[2], id);
      sealedAny = true;
    }
  }
  const channels = stmts.channels.all.all() as StoredRow[];
  for (const channel of channels) {
    const id = storedString(channel.id);
    const config = storedString(channel.config);
    if (!id || !config || isSealedSecret(config)) continue;
    stmts.channels.migrateConfig.run(sealSecret(config, `channel:${id}:config`), id);
    sealedAny = true;
  }
  const servers = stmts.mcpServers.all.all() as StoredRow[];
  for (const server of servers) {
    const id = storedString(server.id);
    const env = storedString(server.env);
    if (!id || !env || isSealedSecret(env)) continue;
    stmts.mcpServers.migrateEnv.run(sealSecret(env, `mcp:${id}:env`), id);
    sealedAny = true;
  }
  if (sealedAny) scrubMigratedPlaintext();
}

migrateStoredCredentials();

export const tables = {
  config: {
    get: (key: string): { value: string } | null =>
      stmts.config.get.get(key) as { value: string } | null,
    set: (key: string, value: string) => stmts.config.set.run(key, value),
    all: (): { key: string; value: string }[] =>
      stmts.config.all.all() as { key: string; value: string }[],
  },
  providers: {
    all: (): Provider[] =>
      (stmts.providers.all.all() as StoredRow[])
        .map(openProviderRow)
        .filter((row): row is Provider => row !== undefined),
    get: (id: string) => openProviderRow(stmts.providers.get.get(id)),
    create: (p: Provider) =>
      stmts.providers.create.run(
        p.id,
        p.provider,
        p.name,
        p.base_url || null,
        sealProviderValue(p.id, "api_key", p.api_key),
        sealProviderValue(p.id, "access_token", p.access_token),
        sealProviderValue(p.id, "refresh_token", p.refresh_token),
        p.settings ? JSON.stringify(p.settings) : null,
        p.expires_at || null,
        p.is_default ? 1 : 0
      ),
    update: (id: string, p: Partial<Provider>) =>
      stmts.providers.update.run(
        p.name || null,
        p.base_url || null,
        sealProviderValue(id, "api_key", p.api_key),
        sealProviderValue(id, "access_token", p.access_token),
        sealProviderValue(id, "refresh_token", p.refresh_token),
        p.settings ? JSON.stringify(p.settings) : null,
        p.expires_at || null,
        p.is_default ? 1 : 0,
        id
      ),
    delete: (id: string) => stmts.providers.delete.run(id),
  },
  providerModels: {
    all: () => stmts.providerModels.all.all(),
    byProvider: (id: string) => stmts.providerModels.byProvider.all(id),
    deleteByProvider: (id: string) => stmts.providerModels.deleteByProvider.run(id),
    deleteOrphans: () => stmts.providerModels.deleteOrphans.run(),
    getByModelId: (modelId: string) =>
      stmts.providerModels.byModelId.get(modelId) as ProviderModel | undefined,
    upsert: (m: ProviderModel) =>
      stmts.providerModels.upsert.run(
        m.id,
        m.provider_id,
        m.model_id,
        m.model_name || null,
        m.context_window || null,
        m.max_tokens || null,
        m.reasoning ? 1 : 0,
        JSON.stringify(m.input_types || []),
        m.cost_input || 0,
        m.cost_output || 0,
        m.cost_cache_read || 0,
        m.cost_cache_write || 0
      ),
  },
  mcpServers: {
    all: (): MCPServer[] =>
      (stmts.mcpServers.all.all() as StoredRow[])
        .map(openMcpServerRow)
        .filter((row): row is MCPServer => row !== undefined),
    get: (id: string) => openMcpServerRow(stmts.mcpServers.get.get(id)),
    create: (s: MCPServer) =>
      stmts.mcpServers.create.run(
        s.id,
        s.name,
        s.command ?? "",
        s.args || null,
        s.env ? sealSecret(s.env, `mcp:${s.id}:env`) : null,
        s.url || null,
        s.enabled ? 1 : 0
      ),
    update: (id: string, s: Partial<MCPServer>) => {
      const stored = stmts.mcpServers.get.get(id) as StoredRow | undefined;
      const existing = openMcpServerRow(stored);
      if (!existing) return undefined;
      const updated = { ...existing, ...s };
      const storedEnv = storedString(stored?.env);
      const sealedEnv =
        s.env === undefined ? storedEnv : s.env ? sealSecret(s.env, `mcp:${id}:env`) : null;
      return stmts.mcpServers.update.run(
        updated.name,
        updated.command,
        updated.args || null,
        sealedEnv,
        updated.url || null,
        updated.enabled ? 1 : 0,
        id
      );
    },
    delete: (id: string) => stmts.mcpServers.delete.run(id),
  },
  agents: {
    all: () => stmts.agents.all.all(),
    get: (id: string) => stmts.agents.get.get(id),
    create: (a: Agent) =>
      stmts.agents.create.run(
        a.id,
        a.name,
        a.type || "main",
        a.model || null,
        a.provider_id || null,
        a.system_prompt || null,
        serializeJsonColumn(a.tools),
        serializeJsonColumn(a.config),
        a.status || "stopped",
        a.memory_enabled ? 1 : 0,
        a.fallback_provider_id || null,
        a.fallback_model || null
      ),
    update: (id: string, a: Partial<Agent>) =>
      stmts.agents.update.run(
        a.name || null,
        a.type || null,
        a.model || null,
        a.provider_id || null,
        a.system_prompt || null,
        serializeJsonColumn(a.tools),
        serializeJsonColumn(a.config),
        a.status || null,
        a.memory_enabled ? 1 : 0,
        a.fallback_provider_id || null,
        a.fallback_model || null,
        id
      ),
    updateStatus: (id: string, status: string) => stmts.agents.updateStatus.run(status, id),
    delete: (id: string) => stmts.agents.delete.run(id),
  },
  channels: {
    all: (): Channel[] =>
      (stmts.channels.all.all() as StoredRow[])
        .map(openChannelRow)
        .filter((row): row is Channel => row !== undefined),
    get: (id: string) => openChannelRow(stmts.channels.get.get(id)),
    create: (c: Channel) =>
      stmts.channels.create.run(
        c.id,
        c.type,
        c.name,
        sealSecret(JSON.stringify(c.config), `channel:${c.id}:config`),
        c.enabled ? 1 : 0
      ),
    update: (id: string, c: Partial<Channel>) =>
      stmts.channels.update.run(
        c.name ?? null,
        c.config ? sealSecret(JSON.stringify(c.config), `channel:${id}:config`) : null,
        c.enabled !== undefined ? (c.enabled ? 1 : 0) : null,
        id
      ),
    delete: (id: string) => stmts.channels.delete.run(id),
  },
  tasks: {
    all: () => stmts.tasks.all.all(),
    get: (id: string) => stmts.tasks.get.get(id),
    create: (t: Task) =>
      stmts.tasks.create.run(
        t.id,
        t.agent_id || null,
        t.session_id || null,
        t.name,
        t.type || "scheduled",
        t.schedule || null,
        t.config ? JSON.stringify(t.config) : null,
        t.status || "pending",
        t.next_run || null
      ),
    update: (id: string, t: Partial<Task>) =>
      stmts.tasks.update.run(t.status || null, t.last_run || null, t.next_run || null, id),
    replace: (id: string, t: Task) =>
      stmts.tasks.replace.run(
        t.agent_id || null,
        t.session_id || null,
        t.name,
        t.type || "scheduled",
        t.schedule || null,
        t.config ? JSON.stringify(t.config) : null,
        t.status || "pending",
        t.next_run || null,
        id
      ),
    delete: (id: string) => stmts.tasks.delete.run(id),
  },
  taskRuns: {
    getByTask: (taskId: string) => stmts.taskRuns.getByTask.all(taskId) as TaskRun[],
    create: (run: TaskRun) =>
      stmts.taskRuns.create.run(
        run.id,
        run.task_id,
        run.status,
        run.started_at,
        run.completed_at || null,
        run.session_id || null,
        run.result_preview || null,
        run.error || null
      ),
    complete: (
      id: string,
      data: { status: string; session_id?: string; result_preview?: string; error?: string }
    ) =>
      stmts.taskRuns.updateComplete.run(
        data.status,
        new Date().toISOString(),
        data.session_id || null,
        data.result_preview || null,
        data.error || null,
        id
      ),
    getRecent: () => stmts.taskRuns.getRecent.all() as (TaskRun & { task_name: string })[],
  },
  setup: {
    getStep: (step: string) => stmts.setup.getStep.get(step),
    setStep: (step: string, completed: boolean, config?: string) =>
      stmts.setup.setStep.run(step, completed ? 1 : 0, config || null),
    all: () => stmts.setup.all.all(),
    isComplete: () => {
      const ws = stmts.setup.getStep.get("wizard") as { completed?: number } | null;
      return ws?.completed === 1;
    },
  },
  chatSessions: {
    get: (id: string) => stmts.chatSessions?.get.get(id),
    ensure: (id: string, agentId = "", createdAt?: string) =>
      stmts.chatSessions?.ensure.run(id, agentId, createdAt || null),
    upsert: (session: ChatSessionDB) =>
      stmts.chatSessions?.upsert.run(
        session.id,
        session.agent_id,
        session.title || null,
        session.messages,
        session.workspace_dir || null,
        session.created_at,
        new Date().toISOString()
      ),
    updateWorkspace: (id: string, workspaceDir: string | null) =>
      stmts.chatSessions?.updateWorkspace.run(workspaceDir, id),
    updateTitle: (id: string, title: string | null) =>
      stmts.chatSessions?.updateTitle.run(title, id),
    updateRouting: (id: string, agentId: string, useModelRouter: boolean): boolean => {
      const result = stmts.chatSessions?.updateRouting.run(agentId, useModelRouter ? 1 : 0, id);
      return (result?.changes ?? 0) > 0;
    },
    getWorkspace: (id: string): string | null => {
      const row = stmts.chatSessions?.getWorkspace.get(id) as {
        workspace_dir?: string | null;
      } | null;
      if (!row) return null;
      return typeof row.workspace_dir === "string" && row.workspace_dir.trim().length > 0
        ? row.workspace_dir
        : null;
    },
    getTitle: (id: string): string | null => {
      const row = stmts.chatSessions?.getTitle.get(id) as { title?: string | null } | null;
      if (!row) return null;
      return typeof row.title === "string" && row.title.trim().length > 0 ? row.title : null;
    },
    setPinned: (id: string, pinned: boolean): boolean => {
      const result = stmts.chatSessions?.setPinned.run(pinned ? 1 : 0, id);
      return (result?.changes ?? 0) > 0;
    },
    getRoomConfig: (id: string): string | null => {
      const row = stmts.chatSessions?.getRoomConfig.get(id) as {
        room_config?: string | null;
      } | null;
      return typeof row?.room_config === "string" && row.room_config.trim()
        ? row.room_config
        : null;
    },
    setRoomConfig: (id: string, roomConfig: string | null): boolean => {
      const result = stmts.chatSessions?.setRoomConfig.run(roomConfig, id);
      return (result?.changes ?? 0) > 0;
    },
    markRead: (id: string): boolean =>
      Boolean(stmts.chatSessions?.markRead.get(id, id) as { id?: string } | null),
    delete: (id: string) => stmts.chatSessions?.delete.run(id),
    all: () => stmts.chatSessions?.list.all() || [],
  },
  chatMemory: {
    getBySession: (sessionId: string) => stmts.chatMemory?.getBySession.all(sessionId) || [],
    add: (memory: ChatMemoryDB) =>
      stmts.chatMemory?.add.run(
        memory.id,
        memory.session_id,
        memory.type,
        memory.content,
        memory.embedding || null
      ),
    search: (query: string, limit = 10) => stmts.chatMemory?.search.all(`%${query}%`, limit) || [],
  },
  sessionMessages: {
    getBySession: (sessionId: string) => stmts.sessionMessages?.getBySession.all(sessionId) || [],
    add: (msg: {
      id: string;
      session_id: string;
      agent_id?: string;
      channel_type?: string;
      channel_id?: string;
      role: string;
      content: string;
      metadata?: string;
      created_at?: string;
    }) =>
      stmts.sessionMessages?.add.run(
        msg.id,
        msg.session_id,
        msg.agent_id || null,
        msg.channel_type || null,
        msg.channel_id || null,
        msg.role,
        msg.content,
        msg.metadata || null,
        msg.created_at || null
      ),
    list: () => stmts.sessionMessages?.list.all() || [],
    listSince: (since: string) => stmts.sessionMessages?.listSince.all(since) || [],
    recentByRole: (role: string, limit = 600): Array<{ role: string; content: string }> =>
      (stmts.sessionMessages?.recentByRole.all(role, limit) || []) as Array<{
        role: string;
        content: string;
      }>,
    search: (query: string, limit = 100) =>
      stmts.sessionMessages?.search.all(`%${query}%`, limit) || [],
  },
  sessionEvents: {
    append: (event: {
      id: string;
      session_id: string;
      run_id: string;
      event_type: string;
      payload: string;
    }) =>
      stmts.sessionEvents.append.get(
        event.id,
        event.session_id,
        event.run_id,
        event.session_id,
        event.event_type,
        event.payload
      ),
    bySession: (sessionId: string, afterSequence = 0, limit = 1000) =>
      stmts.sessionEvents.bySession.all(sessionId, afterSequence, limit),
    byRun: (runId: string, limit = 1000) => stmts.sessionEvents.byRun.all(runId, limit),
    byRunAfter: (runId: string, afterSequence = 0, limit = 1000) =>
      stmts.sessionEvents.byRunAfter.all(runId, afterSequence, limit),
    incompleteRuns: (sessionId: string) => stmts.sessionEvents.incompleteRuns.all(sessionId),
    latestSequence: (sessionId: string): number => {
      const row = stmts.sessionEvents.latestSequence.get(sessionId) as { sequence?: number } | null;
      return typeof row?.sequence === "number" ? row.sequence : 0;
    },
    deleteRecoveryCompletion: (sessionId: string, runId: string) =>
      stmts.sessionEvents.deleteRecoveryCompletion.run(sessionId, runId),
    deleteBySession: (sessionId: string) => stmts.sessionEvents.deleteBySession.run(sessionId),
  },
  systemLogs: {
    add: (log: { id: string; level: string; source: string; message: string; metadata?: string }) =>
      stmts.systemLogs?.add.run(log.id, log.level, log.source, log.message, log.metadata || null),
    getByLevel: (level: string) => stmts.systemLogs?.getByLevel.all(level) || [],
    getBySource: (source: string) => stmts.systemLogs?.getBySource.all(source) || [],
    list: () => stmts.systemLogs?.list.all() || [],
    listSince: (since: string) => stmts.systemLogs?.listSince.all(since) || [],
    search: (query: string, limit = 100) => stmts.systemLogs?.search.all(`%${query}%`, limit) || [],
  },
  agentLogs: {
    add: (log: {
      id: string;
      agent_id: string;
      action: string;
      details?: string;
      metadata?: string;
    }) =>
      stmts.agentLogs?.add.run(
        log.id,
        log.agent_id,
        log.action,
        log.details || null,
        log.metadata || null
      ),
    getByAgent: (agentId: string) => stmts.agentLogs?.getByAgent.all(agentId) || [],
    list: () => stmts.agentLogs?.list.all() || [],
    listSince: (since: string) => stmts.agentLogs?.listSince.all(since) || [],
    search: (query: string, limit = 100) =>
      stmts.agentLogs?.search.all(`%${query}%`, `%${query}%`, limit) || [],
  },
  channelLogs: {
    add: (log: {
      id: string;
      channel_type: string;
      channel_id?: string;
      direction: string;
      sender_id?: string;
      content: string;
      metadata?: string;
    }) =>
      stmts.channelLogs?.add.run(
        log.id,
        log.channel_type,
        log.channel_id || null,
        log.direction,
        log.sender_id || null,
        log.content,
        log.metadata || null
      ),
    getByChannel: (channelType: string, channelId: string) =>
      stmts.channelLogs?.getByChannel.all(channelType, channelId) || [],
    list: () => stmts.channelLogs?.list.all() || [],
    listSince: (since: string) => stmts.channelLogs?.listSince.all(since) || [],
    search: (query: string, limit = 100) =>
      stmts.channelLogs?.search.all(`%${query}%`, limit) || [],
  },
  metrics: {
    add: (m: { id: string; type: string; key: string; value: number; metadata?: string }) => {
      stmts.metrics?.add.run(m.id, m.type, m.key, m.value, m.metadata || null);
      stmts.metrics?.addTotal.run(m.type, m.key, m.value, m.metadata || null);
    },
    addAggregate: (m: {
      type: string;
      key: string;
      value: number;
      metadata?: string;
      date?: string;
    }) => {
      stmts.metrics?.addTotal.run(m.type, m.key, m.value, m.metadata || null);
      if (m.date) {
        stmts.metrics?.incrementDaily.run(crypto.randomUUID(), m.date, m.type, m.key, m.value);
      }
    },
    getByType: (type: string) => stmts.metrics?.getByType.all(type) || [],
    getByTypeSince: (type: string, sinceSql: string) =>
      stmts.metrics?.getByTypeSince.all(type, sinceSql) || [],
    getByTypeRecent: (type: string, limit = 50) =>
      stmts.metrics?.getByTypeRecent.all(type, limit) || [],
    getTotal: (type: string, key: string) => {
      const rolledUp = stmts.metrics?.getTotal.get(type, key) as { total?: number } | null;
      if (rolledUp?.total !== undefined && rolledUp.total !== null) return rolledUp.total || 0;
      return (stmts.metrics?.getTotalRaw.get(type, key) as { total?: number } | null)?.total || 0;
    },
    getCount: (type: string, key: string) => {
      const rolledUp = stmts.metrics?.getCount.get(type, key) as { count?: number } | null;
      if (rolledUp?.count !== undefined && rolledUp.count !== null) return rolledUp.count || 0;
      return (stmts.metrics?.getCountRaw.get(type, key) as { count?: number } | null)?.count || 0;
    },
    getTotalByType: (type: string) =>
      (stmts.metrics?.getTotalByType.get(type) as { total?: number } | null)?.total || 0,
    countByType: (type: string) =>
      (stmts.metrics?.countByType.get(type) as { count?: number } | null)?.count || 0,
    countByTypeMetadataLike: (type: string, pattern: string) =>
      (stmts.metrics?.countByTypeMetadataLike.get(type, pattern) as { count?: number } | null)
        ?.count || 0,
    countByTypeSince: (type: string, sinceSql: string) =>
      (stmts.metrics?.countByTypeSince.get(type, sinceSql) as { count?: number } | null)?.count ||
      0,
    countByTypeMetadataLikeSince: (type: string, pattern: string, sinceSql: string) =>
      (
        stmts.metrics?.countByTypeMetadataLikeSince.get(type, pattern, sinceSql) as {
          count?: number;
        } | null
      )?.count || 0,
    getKeyAggregates: (type: string): Array<{ key: string; total: number; count: number }> =>
      (stmts.metrics?.getKeyAggregates.all(type) || []) as Array<{
        key: string;
        total: number;
        count: number;
      }>,
    getKeyTotalsSince: (type: string, sinceSql: string): Array<{ key: string; total: number }> =>
      (stmts.metrics?.getKeyTotalsSince.all(type, sinceSql) || []) as Array<{
        key: string;
        total: number;
      }>,
    getKeyTotalsForWindows: (
      type: string,
      startsSql: string[]
    ): Array<{ key: string; totals: number[] }> => {
      if (startsSql.length === 0) return [];
      const columns = startsSql
        .map(
          (_, index) => `SUM(CASE WHEN created_at >= ? THEN value ELSE 0 END) AS window_${index}`
        )
        .join(", ");
      const earliest = [...startsSql].sort()[0];
      const rows = db
        .query(
          `SELECT key, ${columns} FROM metrics WHERE type = ? AND created_at >= ? GROUP BY key`
        )
        .all(...startsSql, type, earliest) as Array<Record<string, unknown>>;
      return rows.map((row) => ({
        key: typeof row.key === "string" ? row.key : "",
        totals: startsSql.map((_, index) => Number(row[`window_${index}`]) || 0),
      }));
    },
    getTotalSince: (type: string, key: string, startSql: string, endSql: string) =>
      (stmts.metrics?.getTotalSince.get(type, key, startSql, endSql) as { total?: number } | null)
        ?.total || 0,
    getLatestValue: (type: string, key: string) =>
      (stmts.metrics?.getLatestValue.get(type, key) as { value?: number } | null)?.value ?? null,
    getKeyTotalsWithLatestMetadata: (
      type: string
    ): Array<{ key: string; total: number; metadata: string | null }> =>
      (stmts.metrics?.getKeyTotalsWithLatestMetadata.all(type) || []) as Array<{
        key: string;
        total: number;
        metadata: string | null;
      }>,
    getTopKeys: (type: string) =>
      (stmts.metrics?.getTopKeys.all(type) || []) as Array<{ key: string; total: number }>,
    getByDate: (type: string, date: string) => stmts.metrics?.getByDate.all(type, date) || [],
    getDailyTotalsFromRaw: (date: string): Array<{ type: string; total: number }> =>
      (stmts.metrics?.getDailyTotalsFromRaw.all(date) || []) as Array<{
        type: string;
        total: number;
      }>,
    getDailyTotalsFromRawRange: (
      start: string,
      end: string
    ): Array<{ date: string; type: string; total: number }> =>
      (stmts.metrics?.getDailyTotalsFromRawRange.all(start, end) || []) as Array<{
        date: string;
        type: string;
        total: number;
      }>,
    addDaily: (d: { id: string; date: string; type: string; key: string; value: number }) =>
      stmts.metrics?.addDaily.run(d.id, d.date, d.type, d.key, d.value),
    getDaily: (date: string, type: string) => stmts.metrics?.getDaily.all(date, type) || [],
    getDailyTotals: (date: string) => stmts.metrics?.getDailyTotals.all(date) || [],
    getDailyTotalsRange: (
      start: string,
      end: string
    ): Array<{ date: string; type: string; total: number }> =>
      (stmts.metrics?.getDailyTotalsRange.all(start, end) || []) as Array<{
        date: string;
        type: string;
        total: number;
      }>,
    deleteOlderThan: (days: number) => stmts.metrics?.deleteOlderThan.run(days),
    compactGatewayTelemetry: (limit: number): number =>
      stmts.metrics?.compactGatewayTelemetry.run(limit).changes ?? 0,
    count: () => (stmts.metrics?.count.get() as { count: number } | null)?.count || 0,
  },
};

tables.providerModels.deleteOrphans();
db.exec("CREATE INDEX IF NOT EXISTS idx_provider_models_provider ON provider_models(provider_id)");

export interface Provider {
  id: string;
  provider: string;
  name: string;
  base_url?: string;
  api_key?: string;
  access_token?: string;
  refresh_token?: string;
  settings?: Record<string, unknown>;
  expires_at?: number;
  is_default: boolean;
  headers?: Record<string, string>;
}

export interface ProviderModel {
  id: string;
  provider_id: string;
  model_id: string;
  model_name?: string;
  context_window?: number;
  max_tokens?: number;
  reasoning?: boolean;
  input_types?: string[];
  cost_input?: number;
  cost_output?: number;
  cost_cache_read?: number;
  cost_cache_write?: number;
}

export interface MCPServer {
  id: string;
  name: string;
  command: string;
  args?: string;
  env?: string;
  url?: string;
  enabled: boolean;
}

export interface Agent {
  id: string;
  name: string;
  type?: "main" | "subagent" | "worker" | "research" | "coder" | "planner" | "ops";
  model?: string;
  provider_id?: string;
  fallback_provider_id?: string;
  fallback_model?: string;
  system_prompt?: string;
  tools?: ToolDefinition[];
  config?: Record<string, unknown>;
  status: "running" | "stopped" | "error";
  memory_enabled: boolean;
  created_at?: string;
}

export interface ToolDefinition {
  name: string;
  description?: string;
  input_schema?: Record<string, unknown>;
  handler?: string;
}

export interface Channel {
  id: string;
  type:
    | "telegram"
    | "whatsapp"
    | "discord"
    | "slack"
    | "signal"
    | "imessage"
    | "web"
    | "webhook"
    | "sms"
    | "email"
    | "matrix"
    | "mattermost"
    | "irc"
    | "ntfy"
    | "twitch"
    | "line"
    | "googlechat"
    | "msteams"
    | "feishu"
    | "dingtalk"
    | "wecom"
    | "homeassistant"
    | "zulip"
    | "synology"
    | "nextcloud"
    | "zalo";
  name: string;
  config: Record<string, unknown>;
  enabled: boolean;
}

export interface Task {
  id: string;
  agent_id?: string;
  session_id?: string;
  name: string;
  type?: "scheduled" | "triggered" | "recurring";
  schedule?: string;
  action?: string;
  description?: string;
  config?: Record<string, unknown>;
  status: "pending" | "running" | "completed" | "failed" | "paused";
  enabled?: boolean;
  last_run?: string;
  next_run?: string;
}

export interface TaskRun {
  id: string;
  task_id: string;
  status: "running" | "completed" | "failed";
  started_at: string;
  completed_at?: string;
  session_id?: string;
  result_preview?: string;
  error?: string;
}

export interface ChatSessionDB {
  id: string;
  agent_id: string;
  use_model_router?: number;
  title?: string | null;
  messages: string;
  workspace_dir?: string | null;
  context_state?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface ChatMemoryDB {
  id: string;
  session_id: string;
  type: "tool" | "object" | "operator" | "narrative";
  content: string;
  embedding?: string;
  created_at: string;
}

export default db;
