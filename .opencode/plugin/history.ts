import { Plugin } from "@opencode-ai/plugin"
// @ts-expect-error bun:sqlite is a Bun built-in module
import { Database } from "bun:sqlite"
import * as fs from "node:fs/promises"
import * as path from "node:path"
import * as os from "node:os"

// ─── Paths ───────────────────────────────────────────────────────────────────

const DATA_DIR = process.env.OPENCODE_DATA_DIR ?? path.join(os.homedir(), ".local/share/opencode")
const DATABASE_PATH = path.join(DATA_DIR, "opencode-integration.db")
const HISTORY_DIR = path.join(DATA_DIR, "history")
const STATE_FILE = path.join(HISTORY_DIR, ".backup-state.json")

const SEP = "=".repeat(40)

// ─── State ───────────────────────────────────────────────────────────────────

interface BackupState {
  lastBackupTimestamp: number
  sessionFiles: Record<string, number>
}

async function loadState(): Promise<BackupState> {
  try {
    const raw = await fs.readFile(STATE_FILE, "utf-8")
    return JSON.parse(raw)
  } catch {
    return { lastBackupTimestamp: 0, sessionFiles: {} }
  }
}

async function saveState(state: BackupState): Promise<void> {
  await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2))
}

// ─── Database helpers ────────────────────────────────────────────────────────

function openDb(): Database {
  return new Database(DATABASE_PATH, { readonly: true })
}

// ─── Time helpers ────────────────────────────────────────────────────────────

function formatTimestamp(ms: number): string {
  const d = new Date(ms)
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? "+" : "-"
  const hh = String(Math.floor(Math.abs(off) / 60)).padStart(2, "0")
  const mm = String(Math.abs(off) % 60).padStart(2, "0")
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}.${String(d.getMilliseconds()).padStart(3, "0")}${sign}${hh}:${mm}`
}

// ─── Metadata query ─────────────────────────────────────────────────────────

interface SessionMeta {
  session_id: string
  title: string
  directory: string
  slug: string
  parent_id: string | null
  version: string
  share_url: string | null
  permission: string | null
  created_at: string
  updated_at: string
  time_compacting: string | null
  time_archived: string | null
  workspace_id: string | null
  workspace_name: string | null
  workspace_branch: string | null
  workspace_type: string | null
  workspace_directory: string | null
  project_id: string | null
  project_name: string | null
  worktree: string | null
  vcs: string | null
  total_messages: number
  user_messages: number
  assistant_messages: number
  models_used: string
  agents_used: string
  total_cost: number
  total_tokens: number
  summary_additions: number
  summary_deletions: number
  summary_files: number
}

function getSessionMeta(db: Database, sessionId: string): SessionMeta | null {
  // Session + project + workspace
  const s = db.query(`
    SELECT 
      s.id as session_id, s.title, s.directory, s.slug, s.parent_id,
      s.version, s.share_url, s.permission,
      s.time_created, s.time_updated, s.time_compacting, s.time_archived,
      s.workspace_id,
      p.id as project_id, p.name as project_name, p.worktree, p.vcs,
      w.name as workspace_name, w.branch as workspace_branch,
      w.type as workspace_type, w.directory as workspace_directory
    FROM session s
    LEFT JOIN project p ON s.project_id = p.id
    LEFT JOIN workspace w ON s.workspace_id = w.id
    WHERE s.id = ?
  `).get(sessionId) as any

  if (!s) return null

  // Message stats
  const stats = db.query(`
    SELECT 
      COUNT(*) as total_messages,
      SUM(CASE WHEN json_extract(data, '$.role') = 'assistant' THEN 1 ELSE 0 END) as assistant_messages,
      SUM(CASE WHEN json_extract(data, '$.role') = 'user' THEN 1 ELSE 0 END) as user_messages,
      COALESCE(SUM(CASE WHEN json_extract(data, '$.cost') IS NOT NULL AND json_extract(data, '$.cost') > 0 THEN json_extract(data, '$.cost') ELSE 0 END), 0) as total_cost,
      COALESCE(SUM(json_extract(data, '$.tokens.total')), 0) as total_tokens,
      GROUP_CONCAT(DISTINCT json_extract(data, '$.modelID')) as models_used,
      GROUP_CONCAT(DISTINCT json_extract(data, '$.agent')) as agents_used,
      s.summary_additions, s.summary_deletions, s.summary_files
    FROM message m, session s
    WHERE m.session_id = s.id AND s.id = ?
    GROUP BY s.id
  `).get(sessionId) as any

  return {
    session_id: s.session_id,
    title: s.title,
    directory: s.directory,
    slug: s.slug,
    parent_id: s.parent_id,
    version: s.version,
    share_url: s.share_url,
    permission: s.permission,
    created_at: formatTimestamp(s.time_created),
    updated_at: formatTimestamp(s.time_updated),
    time_compacting: s.time_compacting ? formatTimestamp(s.time_compacting) : null,
    time_archived: s.time_archived ? formatTimestamp(s.time_archived) : null,
    workspace_id: s.workspace_id,
    workspace_name: s.workspace_name,
    workspace_branch: s.workspace_branch,
    workspace_type: s.workspace_type,
    workspace_directory: s.workspace_directory,
    project_id: s.project_id,
    project_name: s.project_name,
    worktree: s.worktree,
    vcs: s.vcs,
    total_messages: stats?.total_messages ?? 0,
    user_messages: stats?.user_messages ?? 0,
    assistant_messages: stats?.assistant_messages ?? 0,
    models_used: stats?.models_used ?? "",
    agents_used: stats?.agents_used ?? "",
    total_cost: stats?.total_cost ?? 0,
    total_tokens: stats?.total_tokens ?? 0,
    summary_additions: stats?.summary_additions ?? 0,
    summary_deletions: stats?.summary_deletions ?? 0,
    summary_files: stats?.summary_files ?? 0,
  }
}

// ─── YAML frontmatter ────────────────────────────────────────────────────────

function buildFrontmatter(meta: SessionMeta): string {
  const lines: string[] = ["---"]
  const entries: [string, string | null][] = [
    ["session_id", meta.session_id],
    ["title", meta.title],
    ["directory", meta.directory],
    ["slug", meta.slug],
    ["parent_id", meta.parent_id],
    ["version", meta.version],
    ["share_url", meta.share_url],
    ["permission", meta.permission],
    ["created_at", meta.created_at],
    ["updated_at", meta.updated_at],
    ["time_compacting", meta.time_compacting],
    ["time_archived", meta.time_archived],
    ["workspace_id", meta.workspace_id],
    ["workspace_name", meta.workspace_name],
    ["workspace_branch", meta.workspace_branch],
    ["workspace_type", meta.workspace_type],
    ["workspace_directory", meta.workspace_directory],
    ["project_id", meta.project_id],
    ["project_name", meta.project_name],
    ["worktree", meta.worktree],
    ["vcs", meta.vcs],
    ["total_messages", String(meta.total_messages)],
    ["user_messages", String(meta.user_messages)],
    ["assistant_messages", String(meta.assistant_messages)],
    ["models_used", meta.models_used],
    ["agents_used", meta.agents_used],
    ["total_cost", String(meta.total_cost)],
    ["total_tokens", String(meta.total_tokens)],
    ["summary_additions", String(meta.summary_additions)],
    ["summary_deletions", String(meta.summary_deletions)],
    ["summary_files", String(meta.summary_files)],
  ]

  const specialKeys = new Set(["models_used", "agents_used"])

  for (const [key, val] of entries) {
    if (val === null || val === "") continue
    if (specialKeys.has(key)) {
      lines.push(`${key}:`)
      for (const item of val.split(",")) {
        const trimmed = item.trim()
        if (trimmed) lines.push(`  - ${trimmed}`)
      }
    } else {
      lines.push(`${key}: ${val}`)
    }
  }

  lines.push("---", "")
  return lines.join("\n")
}

// ─── File helpers ────────────────────────────────────────────────────────────

function sessionFilePath(sessionId: string): string {
  const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, "_")
  return path.join(HISTORY_DIR, `${safe}.md`)
}

async function getOrCreateFile(sessionId: string, meta: SessionMeta): Promise<string> {
  const fp = sessionFilePath(sessionId)
  try {
    await fs.access(fp)
    return fp
  } catch {
    await fs.mkdir(HISTORY_DIR, { recursive: true })
    const fm = buildFrontmatter(meta)
    await fs.writeFile(fp, fm, "utf-8")
    return fp
  }
}

async function appendToFile(filePath: string, content: string, lastMsgTime: number): Promise<void> {
  await fs.appendFile(filePath, content, "utf-8")
  // Set file mtime
  if (lastMsgTime > 0) {
    const sec = lastMsgTime / 1000
    const ms = lastMsgTime % 1000
    const atime = new Date()
    const mtime = new Date(sec * 1000 + ms)
    await fs.utimes(filePath, atime, mtime)
  }
}

// ─── Message formatting ──────────────────────────────────────────────────────

function sepBlock(icon: string, label: string, timeStr: string, body: string): string {
  return `${SEP}\n${icon} ${label} [${timeStr}]\n\n${body}`
}

function formatUserMessage(text: string, time: number): string {
  return sepBlock("🙋", "用户", formatTimestamp(time), `${text.trim()}\n`)
}

function formatAssistantMessage(text: string, time: number): string {
  return sepBlock("🤖", "助手", formatTimestamp(time), `${text.trim()}\n`)
}

function formatToolPart(tool: string, status: string, time: number, body: string): string {
  const statusIcon = status === "completed" || status === "success" ? "✅" : "❌"
  return sepBlock(`🛠️ ${tool} ${statusIcon}`, tool, formatTimestamp(time), body)
}

// ─── Process new parts ───────────────────────────────────────────────────────

async function processNewParts(db: Database, sessionId: string, sinceTs: number): Promise<{ lastTimestamp: number }> {
  const meta = getSessionMeta(db, sessionId)
  if (!meta) return { lastTimestamp: sinceTs }

  const filePath = await getOrCreateFile(sessionId, meta)

  // Get new messages since last backup
  const messages = db.query(`
    SELECT id, json_extract(data, '$.role') as role, time_created
    FROM message
    WHERE session_id = ? 
      AND time_updated > ?
    ORDER BY time_created ASC
  `).all(sessionId, sinceTs) as Array<{ id: string; role: string; time_created: number }>

  if (messages.length === 0) return { lastTimestamp: sinceTs }

  let lastTimestamp = sinceTs
  const contentBuffer: string[] = []

  for (const msg of messages) {
    if (msg.role === "user") {
      // Get user message text
      const textRow = db.query(`
        SELECT json_extract(data, '$.text') as text, time_created
        FROM part WHERE message_id = ? AND json_extract(data, '$.type') = 'text'
        ORDER BY time_created ASC LIMIT 1
      `).get(msg.id) as { text: string; time_created: number } | undefined

      if (textRow?.text) {
        contentBuffer.push(formatUserMessage(textRow.text, textRow.time_created))
        if (textRow.time_created > lastTimestamp) lastTimestamp = textRow.time_created
      }
    } else if (msg.role === "assistant") {
      // Get all parts for this assistant message
      const parts = db.query(`
        SELECT data, time_created, time_updated
        FROM part
        WHERE message_id = ? AND session_id = ?
        ORDER BY time_created ASC
      `).all(msg.id, sessionId) as Array<{ data: string; time_created: number; time_updated: number }>

      let textBuffer = ""
      let reasoningBuffer = ""

      for (const part of parts) {
        const partType = JSON.parse(part.data).type as string

        switch (partType) {
          case "text": {
            const text = JSON.parse(part.data).text as string
            if (text) {
              if (reasoningBuffer) {
                textBuffer += `\n\n--- Thinking ---\n\n${reasoningBuffer}\n\n--- End Thinking ---\n\n`
                reasoningBuffer = ""
              }
              textBuffer += text
            }
            break
          }
          case "reasoning": {
            const text = JSON.parse(part.data).text as string
            if (text) {
              reasoningBuffer += (reasoningBuffer ? "\n" : "") + text
            }
            break
          }
          case "tool": {
            // Flush any reasoning before tool
            if (reasoningBuffer) {
              textBuffer += `\n\n--- Thinking ---\n\n${reasoningBuffer}\n\n--- End Thinking ---\n\n`
              reasoningBuffer = ""
            }
            // Flush any text before tool
            if (textBuffer) {
              const assistantTime = part.time_created
              contentBuffer.push(formatAssistantMessage(textBuffer, assistantTime))
              textBuffer = ""
            }

            const pd = JSON.parse(part.data)
            const toolName = pd.tool ?? "unknown"
            const state = pd.state ?? {}
            const status = state.status ?? "unknown"
            const input = state.input ?? {}
            const output = state.output ?? ""
            const exit = state.exit

            const lines: string[] = []

            // Input fields
            if (input.command !== undefined) {
              lines.push(`**command:** \`${input.command}\``)
            }
            if (input.description !== undefined) {
              lines.push(`**description:** \`${input.description}\``)
            }
            if (input.title !== undefined) {
              lines.push(`**title:** \`${input.title}\``)
            }
            // Other input fields
            const skipFields = new Set(["command", "description", "title"])
            for (const [k, v] of Object.entries(input)) {
              if (skipFields.has(k)) continue
              lines.push(`**${k}:** \`${v}\``)
            }
            if (exit !== undefined && exit !== null) {
              lines.push(`**exit:** \`${exit}\``)
            }

            if (lines.length > 0) {
              lines.push("") // blank before output
            }

            // Output
            lines.push(`**输出:**\n\`\`\`\n${output}\n\`\`\``)
            
            // Truncated marker
            if (state.truncated) {
              lines.push("\n*(输出被截断)*")
            }

            const toolTime = part.time_updated
            contentBuffer.push(formatToolPart(toolName, status, toolTime, lines.join("\n") + "\n"))
            if (toolTime > lastTimestamp) lastTimestamp = toolTime
            break
          }
        }
      }

      // Flush remaining text
      if (reasoningBuffer) {
        textBuffer += `\n\n--- Thinking ---\n\n${reasoningBuffer}\n\n--- End Thinking ---\n\n`
        reasoningBuffer = ""
      }
      if (textBuffer) {
        const lastTime = parts[parts.length - 1]?.time_updated ?? msg.time_created
        contentBuffer.push(formatAssistantMessage(textBuffer, lastTime))
        if (lastTime > lastTimestamp) lastTimestamp = lastTime
      }
    }
  }

  // Write all content
  if (contentBuffer.length > 0) {
    contentBuffer.push("") // trailing newline
    await appendToFile(filePath, contentBuffer.join("\n"), lastTimestamp)
  }

  return { lastTimestamp }
}

// ─── Event listener ──────────────────────────────────────────────────────────

let listenerStarted = false

async function startListener(client: any): Promise<void> {
  if (listenerStarted) return
  listenerStarted = true

  await fs.mkdir(HISTORY_DIR, { recursive: true })

  // Check database exists
  try {
    await fs.access(DATABASE_PATH)
  } catch {
    console.error("[HistoryBackup] Database not found at", DATABASE_PATH)
    return
  }

  // Load state
  let state = await loadState()
  const sinceTs = state.lastBackupTimestamp

  console.log(`[HistoryBackup] Listener started, since=${new Date(sinceTs || Date.now()).toISOString()}`)

  // Process initial existing sessions
  // This only runs once on plugin load for sessions not yet backed up
  if (sinceTs === 0) {
    const db = openDb()
    try {
      const sessions = db.query("SELECT id FROM session ORDER BY time_created ASC").all() as Array<{ id: string }>
      for (const s of sessions) {
        try {
          const result = await processNewParts(db, s.id, 0)
          if (result.lastTimestamp > 0) {
            state.sessionFiles[s.id] = result.lastTimestamp
            if (result.lastTimestamp > state.lastBackupTimestamp) {
              state.lastBackupTimestamp = result.lastTimestamp
            }
          }
        } catch (err) {
          console.error(`[HistoryBackup] Failed to backup session ${s.id}:`, err)
        }
      }
      await saveState(state)
    } finally {
      db.close()
    }
  }

  // Subscribe to events
  try {
    const events = await client.global.event()

    for await (const event of events.stream) {
      const payload = (event as any).payload ?? event

      if (payload.type === "message.updated") {
        const info = payload.properties?.info ?? payload.properties
        if (info?.role !== "assistant") continue
        if (!info.time?.completed) continue

        const sessionId = info.sessionID ?? info.session_id
        const msgId = info.id ?? payload.messageID

        if (!sessionId) continue

        try {
          state = await loadState() // reload state each time
          const sessionSinceTs = state.sessionFiles[sessionId] ?? state.lastBackupTimestamp

          const db = openDb()
          try {
            const result = await processNewParts(db, sessionId, sessionSinceTs)
            if (result.lastTimestamp > sessionSinceTs) {
              state.sessionFiles[sessionId] = result.lastTimestamp
              if (result.lastTimestamp > state.lastBackupTimestamp) {
                state.lastBackupTimestamp = result.lastTimestamp
              }
              await saveState(state)
            }
          } finally {
            db.close()
          }
        } catch (err) {
          console.error(`[HistoryBackup] Failed to process message ${msgId}:`, err)
        }
      }
    }
  } catch (err) {
    console.error("[HistoryBackup] Event subscription error:", err)
    listenerStarted = false
  }
}

// ─── Plugin ──────────────────────────────────────────────────────────────────

export const HistoryBackupPlugin: Plugin = async (ctx) => {
  try {
    startListener(ctx.client)
  } catch (err) {
    console.error("[HistoryBackup] Plugin initialization failed:", err)
  }
  return {}
}

export default HistoryBackupPlugin
