import path from 'node:path'
import fs from 'node:fs/promises'
import crypto from 'node:crypto'
import os from 'node:os'

export const name = 'dsh-clip-temp'

const DEFAULTS = {
  rootDir: '',
  dir: '',
  threshold: 1000,
  maxKeep: 200,
  enabled: true,
}

const MAX_TEXT_CHARS = 2_000_000
const MAX_BODY_BYTES = 16 * 1024 * 1024
const NAME_RE = /^clip-\d{8}-\d{6}-[0-9a-f]{4}(?:-\d+)?\.txt$/

/**
 * Clipboard Temp TXT (paste-time edition).
 *
 * No clipboard polling: the web client intercepts a long paste in the DSH
 * composer, posts the text here, and this host writes one TXT snapshot in the
 * save directory. Labels live in a small sidecar JSON in the same directory.
 */
export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...config }
  const disposers = []
  const threshold = () => Math.max(1, Math.floor(Number(cfg.threshold) || 1000))
  const maxKeep = () => Math.max(1, Math.floor(Number(cfg.maxKeep) || 200))
  const enabled = () => cfg.enabled !== false

  const root = () => {
    if (cfg.rootDir) return path.resolve(cfg.rootDir)
    return os.tmpdir()
  }
  const saveDir = () => path.resolve(root(), cfg.dir)
  const metaPath = () => path.join(saveDir(), '.clip-temp-meta.json')
  let meta = null
  let metaChain = Promise.resolve()

  function stamp(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  }

  function labelOf(text) {
    const flat = String(text || '').replace(/\s+/g, ' ').trim()
    return Array.from(flat).slice(0, 80).join('')
  }

  function uniqueLabel(m, name, base) {
    const used = new Set(Object.entries(m.labels).filter(([n]) => n !== name).map(([, l]) => l))
    if (!used.has(base)) return base
    for (let i = 2; i < 10000; i++) {
      const candidate = `${base} (${i})`
      if (!used.has(candidate)) return candidate
    }
    return `${base} ${name}`
  }

  async function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0
      const chunks = []
      let failed = false
      req.on('data', (c) => {
        if (failed) return
        size += c.length
        if (size > MAX_BODY_BYTES) {
          failed = true
          chunks.length = 0
          reject(Object.assign(new Error('request body too large'), { code: 'BODY_TOO_LARGE' }))
          return
        }
        chunks.push(c)
      })
      req.on('end', () => {
        if (failed) return
        try {
          const raw = Buffer.concat(chunks).toString('utf8')
          resolve(raw ? JSON.parse(raw) : {})
        } catch {
          reject(Object.assign(new Error('invalid json'), { code: 'BAD_JSON' }))
        }
      })
      req.on('error', (e) => { if (!failed) { failed = true; reject(e) } })
    })
  }

  function sendJson(res, code, obj) {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(obj))
  }

  async function loadMeta() {
    if (meta) return meta
    try {
      const parsed = JSON.parse(await fs.readFile(metaPath(), 'utf8'))
      const labels = parsed && typeof parsed === 'object'
        && parsed.labels && typeof parsed.labels === 'object' && !Array.isArray(parsed.labels)
        ? { ...parsed.labels }
        : {}
      const pinned = parsed && Array.isArray(parsed.pinned)
        ? Array.from(new Set(parsed.pinned.filter((n) => typeof n === 'string' && NAME_RE.test(n))))
        : []
      meta = { version: 2, labels, pinned }
    } catch {
      meta = { version: 2, labels: {}, pinned: [] }
    }
    return meta
  }

  async function saveMeta() {
    await fs.mkdir(saveDir(), { recursive: true })
    const tmp = `${metaPath()}.${process.pid}.tmp`
    await fs.writeFile(tmp, JSON.stringify(meta), 'utf8')
    await fs.rename(tmp, metaPath()).catch(async () => {
      await fs.writeFile(metaPath(), JSON.stringify(meta), 'utf8')
      await fs.unlink(tmp).catch(() => {})
    })
  }

  function withMeta(fn) {
    const run = metaChain.then(async () => {
      const m = await loadMeta()
      const result = await fn(m)
      await saveMeta()
      return result
    })
    metaChain = run.then(() => {}, () => {})
    return run
  }

  async function cleanMeta(m, keep) {
    const changed = Object.keys(m.labels).filter((n) => !keep.has(n))
    for (const n of changed) delete m.labels[n]
    m.pinned = m.pinned.filter((n) => keep.has(n))
  }

  // Must run inside withMeta: selection/unlink share the same lock as pinning,
  // so a file just pinned by a submit cannot be deleted by a concurrent prune.
  async function pruneLocked(m, dir) {
    const names = (await fs.readdir(dir)).filter((n) => NAME_RE.test(n))
    const entries = await Promise.all(names.map(async (n) => {
      try {
        return { n, mtime: (await fs.stat(path.join(dir, n))).mtimeMs }
      } catch {
        return null
      }
    }))
    const live = entries.filter(Boolean).sort((a, b) => b.mtime - a.mtime)
    const pinned = new Set(m.pinned)
    const keep = new Set(live.filter((x) => pinned.has(x.n)).map((x) => x.n))
    // maxKeep caps only unpinned snapshots; pinned files referenced by sent
    // messages are kept until the user explicitly deletes them.
    let unpinnedKept = 0
    for (const item of live) {
      if (keep.has(item.n)) continue
      if (unpinnedKept < maxKeep()) {
        keep.add(item.n)
        unpinnedKept++
      }
    }
    for (const item of live) {
      if (!keep.has(item.n)) await fs.unlink(path.join(dir, item.n)).catch(() => {})
    }
    await cleanMeta(m, keep)
  }

  async function prune() {
    try {
      const dir = saveDir()
      await withMeta((m) => pruneLocked(m, dir))
    } catch { /* best effort */ }
  }

  /**
   * Convert one snapshot path to the DSH native @file mention syntax: plain
   * @path, or @"path with spaces" (see dsh-file-reference grammar).
   * Forward slashes keep the mention readable and valid on Windows.
   */
  function formatMention(file) {
    const normalized = file.split(path.sep).join('/')
    if (/[\u0000-\u001f\u007f-\u009f"]/u.test(normalized)) return undefined
    return /\s/u.test(normalized) ? `@"${normalized}"` : `@${normalized}`
  }

  async function pinFile(name) {
    const file = path.join(saveDir(), name)
    await fs.access(file)
    const mention = formatMention(file)
    if (!mention) throw new Error('file path cannot be written as a mention')
    await withMeta((m) => {
      if (!m.pinned.includes(name)) m.pinned.push(name)
    })
    return mention
  }

  async function writeSnapshot(text) {
    const dir = saveDir()
    await fs.mkdir(dir, { recursive: true })
    const hash = crypto.createHash('sha1').update(text).digest('hex')
    const base = `clip-${stamp()}-${hash.slice(0, 4)}`
    for (let i = 0; i < 50; i++) {
      const name = `${base}${i === 0 ? '' : `-${i}`}.txt`
      try {
        await fs.writeFile(path.join(dir, name), text, { encoding: 'utf8', flag: 'wx' })
        // Label and prune in one critical section: no prune can observe this
        // fresh file between its creation and its label being recorded.
        const label = await withMeta(async (m) => {
          const l = uniqueLabel(m, name, labelOf(text))
          m.labels[name] = l
          await pruneLocked(m, dir)
          return l
        }).catch(() => labelOf(text))
        return { name, label }
      } catch (e) {
        if (!e || e.code !== 'EEXIST') throw e
        await new Promise((r) => setTimeout(r, 25))
      }
    }
    throw new Error('could not allocate a unique file name')
  }

  async function readPreview(file) {
    let handle
    try {
      handle = await fs.open(file, 'r')
      const buf = Buffer.alloc(1024)
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
      return buf.subarray(0, bytesRead).toString('utf8')
    } catch {
      return ''
    } finally {
      if (handle) await handle.close().catch(() => {})
    }
  }

  async function listFiles(limit = 60) {
    const dir = saveDir()
    await fs.mkdir(dir, { recursive: true })
    const m = await loadMeta()
    const names = (await fs.readdir(dir)).filter((n) => NAME_RE.test(n))
    const S = await Promise.all(names.map(async (n) => {
      try {
        const st = await fs.stat(path.join(dir, n))
        return { name: n, size: st.size, mtime: st.mtimeMs }
      } catch { return null }
    }))
    const rows = S.filter(Boolean).sort((a, b) => b.mtime - a.mtime).slice(0, limit)
    return Promise.all(rows.map(async (f) => {
      const preview = await readPreview(path.join(dir, f.name))
      const label = typeof m.labels[f.name] === 'string' && m.labels[f.name]
        ? m.labels[f.name]
        : labelOf(preview)
      return { ...f, label, preview: preview.slice(0, 100) }
    }))
  }

  async function removeFile(name) {
    await fs.unlink(path.join(saveDir(), name))
    await withMeta((m) => {
      if (name in m.labels) delete m.labels[name]
      m.pinned = m.pinned.filter((n) => n !== name)
    }).catch(() => {})
  }

  function routes(ws) {
    const add = (p, handler) => disposers.push(ws.register({ kind: 'exact', path: p, handler }))

    add('/api-clip-temp/list', async (req, res) => {
      try {
        const files = await listFiles()
        sendJson(res, 200, {
          ok: true,
          dir: saveDir(),
          enabled: enabled(),
          threshold: threshold(),
          files,
          labels: meta && meta.labels ? { ...meta.labels } : {},
          pinned: meta && Array.isArray(meta.pinned) ? [...meta.pinned] : [],
        })
      } catch (e) {
        sendJson(res, 200, { ok: false, error: String(e && e.message || e) })
      }
    })

    add('/api-clip-temp/create', async (req, res) => {
      try {
        if (!enabled()) return sendJson(res, 200, { ok: false, disabled: true, error: 'clip-temp disabled' })
        let body
        try { body = await readBody(req) } catch (e) { return sendJson(res, 200, { ok: false, error: String(e.message || e) }) }
        const text = body && typeof body.text === 'string' ? body.text : ''
        const chars = Array.from(text).length
        if (chars < threshold()) return sendJson(res, 200, { ok: false, error: 'text below threshold', chars, threshold: threshold() })
        if (chars > MAX_TEXT_CHARS) return sendJson(res, 200, { ok: false, error: `text too large (max ${MAX_TEXT_CHARS} chars)` })
        try {
          const saved = await writeSnapshot(text)
          sendJson(res, 200, { ok: true, name: saved.name, label: saved.label, chars, threshold: threshold() })
        } catch (e) {
          sendJson(res, 200, { ok: false, error: String(e && e.message || e) })
        }
      } catch (e) {
        sendJson(res, 200, { ok: false, error: String(e && e.message || e) })
      }
    })

    add('/api-clip-temp/pin', async (req, res) => {
      let body
      try { body = await readBody(req) } catch (e) { return sendJson(res, 200, { ok: false, error: String(e.message || e) }) }
      const name = body.name
      if (typeof name !== 'string' || !NAME_RE.test(name)) return sendJson(res, 200, { ok: false, error: 'invalid name' })
      try {
        const mention = await pinFile(name)
        sendJson(res, 200, { ok: true, name, mention })
      } catch (e) {
        sendJson(res, 200, { ok: false, error: String(e && e.message || e) })
      }
    })

    add('/api-clip-temp/read', async (req, res) => {
      let body
      try { body = await readBody(req) } catch (e) { return sendJson(res, 200, { ok: false, error: String(e.message || e) }) }
      const name = body.name
      if (typeof name !== 'string' || !NAME_RE.test(name)) return sendJson(res, 200, { ok: false, error: 'invalid name' })
      try {
        const text = await fs.readFile(path.join(saveDir(), name), 'utf8')
        sendJson(res, 200, { ok: true, name, text })
      } catch (e) {
        sendJson(res, 200, { ok: false, error: String(e && e.message || e) })
      }
    })

    add('/api-clip-temp/update', async (req, res) => {
      let body
      try { body = await readBody(req) } catch (e) { return sendJson(res, 200, { ok: false, error: String(e.message || e) }) }
      const name = body.name
      if (typeof name !== 'string' || !NAME_RE.test(name)) return sendJson(res, 200, { ok: false, error: 'invalid name' })
      if (typeof body.text !== 'string') return sendJson(res, 200, { ok: false, error: 'invalid text' })
      const chars = Array.from(body.text).length
      if (chars > MAX_TEXT_CHARS) return sendJson(res, 200, { ok: false, error: `text too large (max ${MAX_TEXT_CHARS} chars)` })
      try {
        const file = path.join(saveDir(), name)
        await fs.access(file)
        const tmp = `${file}.${process.pid}.tmp`
        await fs.writeFile(tmp, body.text, 'utf8')
        await fs.rename(tmp, file)
        // The label is the chip's stable identity in the draft, so editing the
        // text keeps the original label; only a missing label is regenerated.
        const label = await withMeta((m) => {
          if (typeof m.labels[name] === 'string' && m.labels[name]) return m.labels[name]
          const l = uniqueLabel(m, name, labelOf(body.text))
          m.labels[name] = l
          return l
        }).catch(() => labelOf(body.text))
        const st = await fs.stat(file)
        sendJson(res, 200, { ok: true, name, label, size: st.size, chars })
      } catch (e) {
        sendJson(res, 200, { ok: false, error: String(e && e.message || e) })
      }
    })

    add('/api-clip-temp/open', async (req, res) => {
      let body
      try { body = await readBody(req) } catch (e) { return sendJson(res, 200, { ok: false, error: String(e.message || e) }) }
      const name = body.name
      if (typeof name !== 'string' || !NAME_RE.test(name)) return sendJson(res, 200, { ok: false, error: 'invalid name' })
      try {
        const svc = ctx.get('subprocess')
        if (!svc) return sendJson(res, 200, { ok: false, error: 'subprocess service unavailable' })
        const handle = svc.spawn({ argv: ['explorer.exe', path.join(saveDir(), name)], cwd: root(), stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } }, graceMs: 3000 })
        await handle.done
        sendJson(res, 200, { ok: true })
      } catch (e) {
        sendJson(res, 200, { ok: false, error: String(e && e.message || e) })
      }
    })

    add('/api-clip-temp/delete', async (req, res) => {
      let body
      try { body = await readBody(req) } catch (e) { return sendJson(res, 200, { ok: false, error: String(e.message || e) }) }
      const name = body.name
      if (typeof name !== 'string' || !NAME_RE.test(name)) return sendJson(res, 200, { ok: false, error: 'invalid name' })
      try {
        await removeFile(name)
        sendJson(res, 200, { ok: true })
      } catch (e) {
        sendJson(res, 200, { ok: false, error: String(e && e.message || e) })
      }
    })
  }

  if (typeof ctx.inject === 'function') {
    disposers.push(ctx.inject(['webServer'], (wctx) => {
      const ws = wctx && wctx.webServer
      if (ws) routes(ws)
    }))
  } else {
    const ws = ctx.get('webServer')
    if (ws) routes(ws)
  }

  ctx.effect(() => {
    return () => {
      for (const d of disposers) {
        try { if (typeof d === 'function') d() } catch { /* ignore */ }
      }
      disposers.length = 0
    }
  }, 'clip-temp: lifecycle')
}
