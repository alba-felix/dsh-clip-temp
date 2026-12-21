import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import * as hostPlugin from '../index.js'

const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function checkManifest() {
  const pkg = JSON.parse(await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-clip-temp')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.private, undefined)
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.dsh.manifestVersion, 1)
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'))
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.match(pkg.engines.dsh, /0\.3\.0-rc\.3/)
  assert.equal(pkg.engines.node, '>=20')
  assert.equal(hostPlugin.name, 'dsh-clip-temp')
  assert.equal(typeof hostPlugin.apply, 'function')

  for (const relative of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json', 'screenshots.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'docs/DETAIL.md', 'assets/screenshots/01-paste-capsule.png', 'assets/screenshots/02-sent-mention-preview.png', 'assets/screenshots/03-edit-snapshot.png']) {
    await fs.access(path.join(repoRoot, relative))
  }
  assert.ok(pkg.files.includes('screenshots.json'), 'marketplace screenshot manifest is included in the published package')
  assert.ok(pkg.files.includes('assets/screenshots/*.png'), 'marketplace screenshots are included in the published package')
  const patch = await fs.readFile(path.join(repoRoot, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /id: dsh-clip-temp/)
  assert.match(patch, /name: dsh-clip-temp/)
  assert.doesNotMatch(patch, /rootDir:/)
  const client = await fs.readFile(path.join(repoRoot, 'client.js'), 'utf8')
  assert.match(client, /id: 'dsh-clip-temp'/)
  assert.match(client, /const name = 'dsh-clip-temp'/)
  assert.doesNotMatch(client, /@local\/clip-temp/)
  const icon = await fs.readFile(path.join(repoRoot, 'icon.svg'), 'utf8')
  assert.match(icon, /viewBox="0 0 36 36"/)
  assert.doesNotMatch(icon, /<image|<script|href=|url\(/i)
  console.log('[smoke] manifest, exports and public identifiers OK')
}

function makeHarness(config) {
  const routes = new Map()
  const spawned = []
  let lifecycleCleanup
  const ctx = {
    get(key) {
      if (key === 'subprocess') {
        return {
          spawn(options) {
            spawned.push(options)
            return { done: Promise.resolve({ exitCode: 0 }) }
          },
        }
      }
      return undefined
    },
    inject(deps, callback) {
      assert.deepEqual([...deps], ['webServer'])
      callback({
        webServer: {
          register(route) {
            routes.set(route.path, route.handler)
            return () => routes.delete(route.path)
          },
        },
      })
      return () => {}
    },
    effect(fn, label) {
      assert.match(label, /^clip-temp:/)
      lifecycleCleanup = fn()
      return () => {}
    },
  }
  hostPlugin.apply(ctx, config)
  return {
    routes,
    spawned,
    dispose() {
      if (typeof lifecycleCleanup === 'function') lifecycleCleanup()
    },
  }
}

function callRoute(harness, route, payload = {}) {
  const handler = harness.routes.get(route)
  assert.equal(typeof handler, 'function', `route not registered: ${route}`)
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const req = Readable.from([Buffer.from(JSON.stringify(payload), 'utf8')])
    const res = {
      status: 0,
      headers: undefined,
      chunks: [],
      writeHead(status, headers) {
        this.status = status
        this.headers = headers
      },
      end(chunk) {
        if (chunk !== undefined) this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
        const body = Buffer.concat(this.chunks).toString('utf8')
        let json
        try { json = JSON.parse(body) } catch { reject(new Error(`invalid JSON from ${route}: ${body}`)); return }
        finish({ status: this.status, headers: this.headers, json, body })
      },
    }
    Promise.resolve(handler(req, res)).catch(reject)
  })
}

async function checkHost() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-clip-temp-smoke-'))
  const relativeDir = 'folder with spaces'
  const saveDir = path.resolve(tempRoot, relativeDir)
  let harness
  let readOnlyHarness
  try {
    harness = makeHarness({ rootDir: tempRoot, dir: relativeDir, threshold: 10, maxKeep: 2, enabled: true })
    assert.equal(harness.routes.size, 7)

    let result = await callRoute(harness, '/api-clip-temp/list')
    assert.equal(result.status, 200)
    assert.equal(result.headers['cache-control'], 'no-store')
    assert.equal(result.json.ok, true)
    assert.equal(result.json.enabled, true)
    assert.equal(result.json.threshold, 10)
    assert.equal(result.json.dir, saveDir)
    assert.deepEqual(result.json.files, [])

    result = await callRoute(harness, '/api-clip-temp/create', { text: 'short' })
    assert.equal(result.json.ok, false)
    assert.match(result.json.error, /below threshold/)

    const long1 = 'A'.repeat(20)
    result = await callRoute(harness, '/api-clip-temp/create', { text: long1 })
    assert.equal(result.json.ok, true)
    assert.match(result.json.name, /^clip-\d{8}-\d{6}-[0-9a-f]{4}\.txt$/)
    const name1 = result.json.name
    const label1 = result.json.label
    assert.equal(result.json.chars, long1.length)
    assert.equal(await fs.readFile(path.join(saveDir, name1), 'utf8'), long1)

    result = await callRoute(harness, '/api-clip-temp/read', { name: name1 })
    assert.deepEqual(result.json, { ok: true, name: name1, text: long1 })

    const updated = `${long1}\n已编辑 updated`
    result = await callRoute(harness, '/api-clip-temp/update', { name: name1, text: updated })
    assert.equal(result.json.ok, true)
    assert.equal(result.json.label, label1)
    assert.equal(result.json.chars, Array.from(updated).length)
    result = await callRoute(harness, '/api-clip-temp/read', { name: name1 })
    assert.equal(result.json.text, updated)

    const file1 = path.join(saveDir, name1)
    result = await callRoute(harness, '/api-clip-temp/pin', { name: name1 })
    assert.equal(result.json.ok, true)
    assert.equal(result.json.mention, `@"${file1.split(path.sep).join('/')}"`)
    assert.ok(result.json.mention.includes('folder with spaces'))

    await sleep(35)
    const long2 = 'B'.repeat(24)
    const long3 = 'C'.repeat(28)
    const long4 = 'D'.repeat(32)
    result = await callRoute(harness, '/api-clip-temp/create', { text: long2 })
    assert.equal(result.json.ok, true)
    const name2 = result.json.name
    await sleep(35)
    result = await callRoute(harness, '/api-clip-temp/create', { text: long3 })
    assert.equal(result.json.ok, true)
    const name3 = result.json.name
    await sleep(35)
    result = await callRoute(harness, '/api-clip-temp/create', { text: long4 })
    assert.equal(result.json.ok, true)
    const name4 = result.json.name

    result = await callRoute(harness, '/api-clip-temp/list')
    const listedNames = result.json.files.map((file) => file.name)
    assert.deepEqual(new Set(listedNames), new Set([name1, name3, name4]))
    assert.ok(result.json.pinned.includes(name1))
    assert.equal(result.json.files.length, 3, 'pinned file is outside maxKeep count')
    assert.ok(result.json.labels[name1] && result.json.labels[name3] && result.json.labels[name4])
    assert.equal(result.json.labels[name2], undefined)
    await assert.rejects(fs.access(path.join(saveDir, name2)))
    assert.equal(await fs.readFile(file1, 'utf8'), updated)

    const invalidRead = await callRoute(harness, '/api-clip-temp/read', { name: '../outside.txt' })
    assert.equal(invalidRead.json.ok, false)
    assert.equal(invalidRead.json.error, 'invalid name')
    const invalidUpdate = await callRoute(harness, '/api-clip-temp/update', { name: 'clip-bad.txt', text: 'x' })
    assert.equal(invalidUpdate.json.ok, false)
    assert.equal(invalidUpdate.json.error, 'invalid name')

    result = await callRoute(harness, '/api-clip-temp/open', { name: name3 })
    assert.equal(result.json.ok, true)
    assert.equal(harness.spawned.length, 1)
    assert.equal(harness.spawned[0].argv[0], 'explorer.exe')
    assert.equal(harness.spawned[0].argv[1], path.join(saveDir, name3))

    // Capsule removal is a draft-layer action and never calls /delete. Only an
    // explicit file-management request reaches this route.
    result = await callRoute(harness, '/api-clip-temp/delete', { name: name1 })
    assert.equal(result.json.ok, true)
    await assert.rejects(fs.access(file1))
    result = await callRoute(harness, '/api-clip-temp/list')
    assert.ok(!result.json.pinned.includes(name1))
    assert.ok(!result.json.files.some((file) => file.name === name1))

    harness.dispose()
    assert.equal(harness.routes.size, 0, 'effect cleanup disposes all routes')

    readOnlyHarness = makeHarness({ rootDir: tempRoot, dir: relativeDir, threshold: 10, maxKeep: 2, enabled: false })
    result = await callRoute(readOnlyHarness, '/api-clip-temp/create', { text: 'X'.repeat(40) })
    assert.equal(result.json.ok, false)
    assert.equal(result.json.disabled, true)
    result = await callRoute(readOnlyHarness, '/api-clip-temp/list')
    assert.equal(result.json.enabled, false)
    assert.deepEqual(new Set(result.json.files.map((file) => file.name)), new Set([name3, name4]))
    readOnlyHarness.dispose()
    assert.equal(readOnlyHarness.routes.size, 0)
    console.log('[smoke] Host lifecycle, snapshots, mentions, pruning and errors OK')
  } finally {
    if (harness) harness.dispose()
    if (readOnlyHarness) readOnlyHarness.dispose()
    await fs.rm(tempRoot, { recursive: true, force: true })
  }
}

async function checkDefaultThreshold() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-clip-temp-default-'))
  const harness = makeHarness({ rootDir: tempRoot })
  try {
    let result = await callRoute(harness, '/api-clip-temp/list')
    assert.equal(result.json.threshold, 1000)
    result = await callRoute(harness, '/api-clip-temp/create', { text: 'a'.repeat(999) })
    assert.equal(result.json.ok, false)
    assert.equal(result.json.threshold, 1000)
    assert.equal(result.json.chars, 999)

    const exact = '😀'.repeat(1000)
    result = await callRoute(harness, '/api-clip-temp/create', { text: exact })
    assert.equal(result.json.ok, true)
    assert.equal(result.json.chars, 1000, 'uses Unicode code points, not UTF-16 units')
    assert.equal(await fs.readFile(path.join(tempRoot, result.json.name), 'utf8'), exact)
    console.log('[smoke] default 1000-character boundary (999 rejected, 1000 accepted) OK')
  } finally {
    harness.dispose()
    await fs.rm(tempRoot, { recursive: true, force: true })
  }
}

await checkManifest()
await checkHost()
await checkDefaultThreshold()
console.log('[smoke] all checks passed')
