import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { JSDOM } from 'jsdom'

// These are devDependencies: the browser still gets React and ReactDOM from DSH.
const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const source = await fs.readFile(path.join(repoRoot, 'client.js'), 'utf8')
const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
  url: 'http://127.0.0.1/', pretendToBeVisual: true,
})
const win = dom.window
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle']) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: win[key] })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = (await import('react')).default
const { createPortal } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { act } = React
const realSetTimeout = globalThis.setTimeout
const pause = sleep
const settle = async () => { await act(async () => { await Promise.resolve() }); await act(async () => { await Promise.resolve() }) }
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
globalThis.ResizeObserver = undefined

const name = 'clip-20261221-012859-3a8d.txt'
const dir = 'C:\\Users\\Me\\AppData\\Local\\Temp'
const sentPath = `${dir}\\${name}`
const raw = `@${sentPath}`
const mounted = new Set()

function firePointer(el, type, pointerType = 'mouse', relatedTarget = null) {
  const event = new win.MouseEvent(type, { bubbles: true, cancelable: true, relatedTarget })
  Object.defineProperty(event, 'pointerType', { value: pointerType })
  el.dispatchEvent(event)
}
async function enter(el, pointerType = 'mouse') { await act(async () => { firePointer(el, 'pointerover', pointerType) }) }
async function leave(el, relatedTarget = null, pointerType = 'mouse') { await act(async () => { firePointer(el, 'pointerout', pointerType, relatedTarget) }) }
async function render(node) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(node) })
  const handle = { container, root, async unmount() { if (!mounted.delete(handle)) return; await act(async () => { root.unmount() }); container.remove() } }
  mounted.add(handle)
  return handle
}

async function makeClient(overrides = {}) {
  const requests = []
  let labels = {}
  let threshold = 1000
  let saveDir = dir
  const handlers = new Map()
  handlers.set('/api-clip-temp/list', async () => ({ ok: true, dir: saveDir, threshold, labels, files: [] }))
  handlers.set('/api-clip-temp/read', async ({ name: n }) => ({ ok: true, name: n, text: `原文 @ ${n}\n第二行 <保留>` }))
  handlers.set('/api-clip-temp/create', async () => {
    labels = { ...labels, [name]: '长文本标签' }
    return { ok: true, name, label: labels[name], chars: 1000, threshold }
  })
  handlers.set('/api-clip-temp/update', async ({ name: n, text }) => ({ ok: true, name: n, label: labels[n] || n, text }))
  for (const [url, handler] of Object.entries(overrides.handlers || {})) handlers.set(url, handler)
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body || '{}')
    requests.push({ url, body })
    const handler = handlers.get(url)
    if (!handler) throw new Error(`unexpected ${url}`)
    const data = await handler(body)
    return { json: async () => data }
  }
  const rules = []
  const slots = []
  const sources = []
  const opened = []
  const contextTargets = []
  const cleanups = []
  let definition
  const original = win.__ModuleLoader__
  win.__ModuleLoader__ = { load(def) { definition = def } }
  new Function('window', 'document', 'Element', 'fetch', source)(win, document, win.Element, fetch)
  win.__ModuleLoader__ = original
  assert.equal(definition.id, 'dsh-clip-temp')
  const plugin = definition.factory(requireName => {
    if (requireName === 'react') return React
    if (requireName === 'react-dom') return { createPortal }
    throw new Error(`unexpected require: ${requireName}`)
  })
  const ctx = {
    get(id) {
      if (id === 'inputTriggers') return { registerSource(s) { sources.push(s); return () => sources.splice(sources.indexOf(s), 1) } }
      if (id === 'sidebarRight') return { openResource(address) { opened.push(address) } }
      return undefined
    },
    effect(fn) { const off = fn(); cleanups.push(off); return off },
    inject(deps, callback) {
      const scope = {
        slots: {
          inject(n, fn) { const off = fn(); cleanups.push(off); return off },
          register(opts, component) {
            const injected = typeof opts.inject === 'function' ? opts.inject('test-session') : {}
            const entry = { options: opts, component, injected }
            slots.push(entry)
            return () => slots.splice(slots.indexOf(entry), 1)
          },
        },
        sessions: { binding() { return undefined } },
        conversation: { input: { for() { return undefined } } },
        uiConversation: { userText: { register(r) { rules.push(r); return () => rules.splice(rules.indexOf(r), 1) } } },
        effect(fn) { const off = fn(); cleanups.push(off); return off },
      }
      callback(scope)
    },
  }
  plugin.apply(ctx)
  const sent = slots.find(s => s.options.key === 'clip-temp')
  const anchor = slots.find(s => s.options.id === 'dsh-clip-temp')
  assert.ok(sent && anchor)
  return {
    requests, rules, sources, anchor, sent, opened, contextTargets,
    props(overrides = {}) {
      const base = { node: { id: 'clip-temp', data: { path: sentPath, label: name } }, raw, interactive: true, ...sent.injected }
      if (base.interactive && typeof base.useContextMenu !== 'function') {
        base.useContextMenu = () => ({
          getTriggerProps: (factory) => {
            contextTargets.push(factory())
            return { 'data-context-target': 'file' }
          },
        })
      }
      return { ...base, ...overrides }
    },
    async dispose() {
      for (const handle of [...mounted].reverse()) await handle.unmount()
      for (const off of cleanups.splice(0).reverse()) if (typeof off === 'function') off()
      for (const child of [...document.querySelectorAll('[data-composer-card]')]) child.remove()
    },
  }
}
const reads = c => c.requests.filter(r => r.url.endsWith('/read'))
const creates = c => c.requests.filter(r => r.url.endsWith('/create'))
async function ready(c) {
  for (let i = 0; i < 6 && !c.requests.some(r => r.url.endsWith('/list')); i++) await settle()
  assert.ok(c.requests.some(r => r.url.endsWith('/list')))
}

async function checkRegistrationsAndRules() {
  const c = await makeClient()
  try {
    assert.deepEqual([...c.sources].map(s => s.name), ['clip-temp'])
    assert.equal(c.sources[0].codec.clipboardText('clip-x.txt'), 'clip-x.txt')
    assert.equal(c.sent.options.priority, 100)
    assert.equal(c.sent.options.name, 'conversation.user.text.node')
    assert.equal(c.rules.length, 1)
    const rule = c.rules[0]
    assert.equal(rule.id, 'clip-temp')
    assert.equal(rule.order, 30)
    const plain = `先看 ${raw} 再看 @"D:\\Temp\\${name.replace('.txt', '-1.txt')}"，结束`
    const first = rule.match(plain, 0)
    assert.equal(first.id, 'clip-temp')
    assert.equal(first.start, 3)
    assert.equal(first.end, 3 + raw.length)
    assert.equal(first.data.path, sentPath)
    assert.equal(first.data.label, name)
    const second = rule.match(plain, first.end)
    assert.equal(second.data.path, `D:\\Temp\\${name.replace('.txt', '-1.txt')}`)
    assert.equal(second.data.label, name.replace('.txt', '-1.txt'))
    for (const ordinary of [`@${dir}\\notes.txt`, `@${dir}\\${name}.bak`, `@${dir}.txt`, `mail@${dir}\\${name}`, `@C:\\Temp\\clip-bad.txt`]) {
      assert.equal(rule.match(ordinary, 0), undefined, `leave native: ${ordinary}`)
    }
    assert.equal(rule.match(plain, 0).start, 3, 'pure match does not modify input')
  } finally { await c.dispose() }
}

async function mountAnchor(c) {
  const occurrences = { list: [], snapshot: { getSnapshot: () => ({ occurrences: occurrences.list }), subscribe: () => () => {} } }
  occurrences.list.push({ source: 'clip-temp', ref: name, label: '长文本标签' })
  const input = {
    state: occurrences.snapshot, focus() {}, notify() {},
    canInsertReferences: () => true,
    addReferences(refs) { occurrences.list.push(...refs); return true },
  }
  const card = document.createElement('div')
  card.setAttribute('data-composer-card', '')
  const editor = document.createElement('div')
  editor.setAttribute('data-composer-input', '')
  editor.setAttribute('contenteditable', 'true')
  const leaf = document.createElement('span')
  editor.appendChild(leaf)
  card.appendChild(editor)
  const container = document.createElement('div')
  card.appendChild(container)
  document.body.appendChild(card)
  const root = createRoot(container)
  await act(async () => { root.render(React.createElement(c.anchor.component, { sessionId: 'test', input })) })
  const handle = { card, editor, leaf, input, container, root }
  mounted.add({ unmount: async () => { await act(async () => root.unmount()) } })
  await ready(c)
  return handle
}
async function paste(editor, payload, type = 'text/plain', types = ['text/plain']) {
  const event = new win.Event('paste', { bubbles: true, cancelable: true })
  const data = { types, getData: requested => requested === type ? payload : '' }
  Object.defineProperty(event, 'clipboardData', { value: data })
  await act(async () => { editor.dispatchEvent(event); await Promise.resolve(); await Promise.resolve() })
  return event
}

async function checkLongPasteBoundary() {
  const c = await makeClient()
  try {
    const a = await mountAnchor(c)
    let ev = await paste(a.leaf, 'a'.repeat(999))
    assert.equal(ev.defaultPrevented, false)
    assert.equal(creates(c).length, 0)
    ev = await paste(a.leaf, '😀'.repeat(999))
    assert.equal(ev.defaultPrevented, false, 'UTF-16 length 1998 is still only 999 code points')
    assert.equal(creates(c).length, 0)
    ev = await paste(a.leaf, ' '.repeat(1400))
    assert.equal(ev.defaultPrevented, false, 'whitespace-only paste stays native')
    assert.equal(creates(c).length, 0)
    ev = await paste(a.leaf, 'a'.repeat(1200), 'text/plain', ['Files', 'text/plain'])
    assert.equal(ev.defaultPrevented, false, 'file paste stays native')
    assert.equal(creates(c).length, 0)
    ev = await paste(a.leaf, 'a'.repeat(1200), 'text/plain', ['image/png', 'text/plain'])
    assert.equal(ev.defaultPrevented, false, 'image paste stays native')
    assert.equal(creates(c).length, 0)
    ev = await paste(a.leaf, '😀'.repeat(1000))
    assert.equal(ev.defaultPrevented, true, '1000 code points includes emoji as one character each')
    await settle()
    assert.equal(creates(c).length, 1)
    assert.equal(creates(c)[0].body.text, '😀'.repeat(1000))
    assert.ok(a.card.hasAttribute('data-ct-reserved'), 'the row reserves top padding in the real composer card')
    assert.equal(document.querySelectorAll('[data-composer-card] .ct-capsule').length, 1)
    assert.ok(document.getElementById('ct-style'), 'the real Anchor lifecycle mounts the stylesheet')
    const label = document.querySelector('.ct-capsule .ct-label')
    assert.ok(label, 'the capsule shows the returned snapshot label')
    assert.equal(label.textContent, '长文本标签')
  } finally { await c.dispose() }
}

async function checkRewindRestore() {
  const c = await makeClient()
  try {
    const calls = []
    let snapshot = { phase: 'plain', draft: `@${sentPath} 后续`, draftRev: 7, occurrences: [] }
    let listener = null
    const input = {
      state: {
        getSnapshot: () => snapshot,
        subscribe(fn) { listener = fn; return () => { listener = null } },
      },
      focus() {}, notify() {},
      insertReference(ref, span) { calls.push({ ref, span }); return true },
    }
    const a = await render(React.createElement(c.anchor.component, { sessionId: 'test', input }))
    await settle(); await settle()
    assert.equal(calls.length, 1, 'rewound snapshot path becomes a clip-temp reference')
    assert.deepEqual(calls[0].ref, { source: 'clip-temp', ref: name, label: name, clipboardText: name })
    assert.deepEqual(calls[0].span, { start: 0, end: raw.length, draftRev: 7 })

    // Ordinary @file paths stay native.
    snapshot = { phase: 'plain', draft: '@C:\\Temp\\notes.txt', draftRev: 8, occurrences: [] }
    await act(async () => { listener() })
    await settle()
    assert.equal(calls.length, 1)

    // Mapping accounts for existing chips (one placeholder in detect coordinates)
    // and must run inside Lexical's active editor-state read scope.
    const other = 'clip-20261220-000000-abcd.txt'
    let inRead = false
    const requireRead = () => { if (!inRead) throw new Error('Lexical node read outside active state') }
    const textNode = (text) => ({ getType: () => { requireRead(); return 'text' }, getTextContent: () => { requireRead(); return text } })
    const chipNode = (text) => ({ getType: () => { requireRead(); return 'reference-chip' }, getTextContent: () => { requireRead(); return text } })
    const paragraph = (kids) => ({ getType: () => { requireRead(); return 'paragraph' }, getChildren: () => { requireRead(); return kids } })
    const root = { getType: () => { requireRead(); return 'root' }, getChildren: () => { requireRead(); return [paragraph([chipNode(other), textNode(' '), textNode(`@${sentPath} 后续`)])] } }
    input.editor = {
      getEditorState: () => ({
        _nodeMap: new Map([['root', root]]),
        read(fn) { inRead = true; try { return fn() } finally { inRead = false } },
      }),
    }
    snapshot = {
      phase: 'plain',
      draft: `${other} @${sentPath} 后续`,
      draftRev: 9,
      occurrences: [{ source: 'clip-temp', ref: other, offset: 0, length: other.length, label: other, clipboardText: other }],
    }
    await act(async () => { listener() })
    await settle()
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[1].span, { start: 2, end: 2 + raw.length, draftRev: 9 })
    await a.unmount()
  } finally { await c.dispose() }
}

async function checkWholePathDelete() {
  const c = await makeClient()
  try {
    let snapshot = { phase: 'plain', draft: `看 @${sentPath} 后续`, draftRev: 3, occurrences: [] }
    let caret = 0
    const edits = []
    let inRead = false
    const requireRead = () => { if (!inRead) throw new Error('Lexical node read outside active state') }
    const textNode = { getType: () => { requireRead(); return 'text' }, getTextContent: () => { requireRead(); return `看 @${sentPath} 后续` } }
    const paragraph = { getType: () => { requireRead(); return 'paragraph' }, getChildren: () => { requireRead(); return [textNode] } }
    const rootNode = { getType: () => { requireRead(); return 'root' }, getChildren: () => { requireRead(); return [paragraph] } }
    const input = {
      state: { getSnapshot: () => snapshot, subscribe: () => () => {} },
      focus() {}, notify() {},
      editor: {
        getEditorState: () => ({
          _nodeMap: new Map([['root', rootNode]]),
          read(fn) { inRead = true; try { return fn() } finally { inRead = false } },
        }),
      },
      actions: {
        captureInsertion: () => ({ start: caret, end: caret, draftRev: snapshot.draftRev }),
        insertText(text, span) { edits.push({ text, span }); return true },
      },
    }
    const card = document.createElement('div')
    card.setAttribute('data-composer-card', '')
    const editor = document.createElement('div')
    editor.setAttribute('data-composer-input', '')
    editor.setAttribute('contenteditable', 'true')
    const leaf = document.createElement('span')
    editor.appendChild(leaf)
    card.appendChild(editor)
    const container = document.createElement('div')
    card.appendChild(container)
    document.body.appendChild(card)
    const root = createRoot(container)
    mounted.add({ unmount: async () => { await act(async () => root.unmount()); card.remove() } })
    await act(async () => { root.render(React.createElement(c.anchor.component, { sessionId: 'test', input })) })
    await ready(c)

    const mentionStart = 2
    const mentionEnd = mentionStart + raw.length
    caret = mentionEnd
    let ev = new win.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    await act(async () => { leaf.dispatchEvent(ev) })
    assert.equal(ev.defaultPrevented, true, 'Backspace on a raw snapshot path is intercepted')
    assert.deepEqual(edits, [{ text: '', span: { start: mentionStart, end: mentionEnd, draftRev: 3 } }])

    // Backspace at the start boundary is left to the native editor.
    caret = mentionStart
    ev = new win.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    await act(async () => { leaf.dispatchEvent(ev) })
    assert.equal(ev.defaultPrevented, false)
    assert.equal(edits.length, 1)

    // Ordinary @file paths are untouched.
    const ordinary = '@C:\\Temp\\notes.txt'
    snapshot = { phase: 'plain', draft: `看 ${ordinary}`, draftRev: 4, occurrences: [] }
    caret = 2 + ordinary.length
    ev = new win.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    await act(async () => { leaf.dispatchEvent(ev) })
    assert.equal(ev.defaultPrevented, false)
    assert.equal(edits.length, 1)
  } finally { await c.dispose() }
}

async function checkSentPreview() {
  let version = '第一版'
  let readGate = null
  const c = await makeClient({ handlers: {
    '/api-clip-temp/read': async ({ name: n }) => {
      if (readGate) await readGate.promise
      return { ok: true, name: n, text: `${version} @ ${n}\n第二行 <保留>` }
    },
  } })
  try {
    const a = await render(React.createElement(c.sent.component, c.props()))
    assert.equal(reads(c).length, 0, 'mount does not eagerly read snapshot content')
    const anchor = a.container.querySelector('.ct-sent-ref')
    assert.ok(anchor && anchor.getAttribute('data-ct-sent-ref') === 'clip-temp')
    assert.equal(anchor.textContent, `@${name}`)
    assert.equal(document.querySelector('.ct-sent-card'), null)

    // A touch screen does not open a hover-only card.
    await enter(anchor, 'touch')
    await pause(460); await settle()
    assert.equal(reads(c).length, 0)
    await leave(anchor, null, 'touch')
    await pause(220); await settle()
    // Brief hover cancels before the delay and never reads.
    await enter(anchor)
    await pause(200); await settle()
    await leave(anchor, null)
    await pause(300); await settle()
    assert.equal(reads(c).length, 0)

    await enter(anchor)
    await pause(470); await settle()
    await settle()
    assert.equal(reads(c).length, 1)
    assert.equal(reads(c)[0].body.name, name)
    let card = document.querySelector('.ct-sent-card')
    assert.ok(card && card.parentElement === document.body, 'preview uses a body portal')
    assert.equal(card.getAttribute('role'), 'dialog')
    assert.equal(card.getAttribute('aria-label'), '临时文本预览')
    assert.equal(card.querySelector('.ct-sent-name').textContent, name)
    assert.equal(card.querySelector('.ct-sent-body').textContent, `${version} @ ${name}\n第二行 <保留>`)
    assert.equal(card.querySelector('.ct-sent-count').textContent, `${Array.from(`${version} @ ${name}\n第二行 <保留>`).length} 字`)
    assert.equal(card.querySelector('textarea, input, [contenteditable="true"]'), null, 'sent preview is read-only')
    assert.equal(card.style.visibility, 'visible')
    assert.ok(parseFloat(card.style.maxHeight) > 0)

    // Moving from the mention into the portal must survive the close timeout.
    await leave(anchor, card)
    await enter(card)
    await pause(230); await settle()
    assert.equal(reads(c).length, 1, 'moving into the preview does not reload it')
    assert.ok(document.querySelector('.ct-sent-card'), 'moving into the preview keeps it open')
    await leave(card, anchor)
    await enter(anchor)
    await pause(230); await settle()
    assert.ok(document.querySelector('.ct-sent-card'), 'returning to the mention keeps it open')

    // Escape and outside pointerdown are immediate; inside click does not close.
    await act(async () => { card.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    assert.equal(document.querySelector('.ct-sent-card'), null)
    await pause(230); await settle()
    // Reopening fetches current contents rather than reusing the old preview.
    version = '已编辑的最新全文'
    await enter(anchor)
    await pause(470); await settle()
    await settle()
    assert.equal(reads(c).length, 2)
    card = document.querySelector('.ct-sent-card')
    assert.ok(card.textContent.includes('已编辑的最新全文'))
    await act(async () => { card.dispatchEvent(new win.Event('pointerdown', { bubbles: true })) })
    assert.ok(document.querySelector('.ct-sent-card'))
    await act(async () => { document.body.dispatchEvent(new win.Event('pointerdown', { bubbles: true })) })
    assert.equal(document.querySelector('.ct-sent-card'), null)

    // Keyboard focus opens without waiting and blur schedules close.
    const originalMatches = anchor.matches
    await act(async () => {
      anchor.matches = (selector) => selector === ':focus-visible' || originalMatches.call(anchor, selector)
      anchor.focus()
    })
    await pause(20); await settle()
    assert.equal(reads(c).length, 3)
    card = document.querySelector('.ct-sent-card')
    assert.ok(card)
    await act(async () => { card.dispatchEvent(new win.MouseEvent('click', { bubbles: true })) })
    assert.ok(document.querySelector('.ct-sent-card'))
    await act(async () => { document.body.dispatchEvent(new win.MouseEvent('click', { bubbles: true })) })
    assert.ok(document.querySelector('.ct-sent-card'), 'clicking the preview text does not dismiss it')
    await act(async () => { document.body.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    assert.equal(document.querySelector('.ct-sent-card'), null)
    anchor.matches = originalMatches

    // A slow read must stay visible when the content arrives: in a real
    // browser the loading render commits before the HTTP response returns.
    readGate = deferred()
    await enter(anchor)
    await pause(470); await settle()
    card = document.querySelector('.ct-sent-card')
    assert.ok(card)
    assert.equal(card.style.visibility, 'visible', 'loading preview is visible')
    readGate.resolve(); readGate = null
    await settle()
    card = document.querySelector('.ct-sent-card')
    assert.ok(card)
    assert.equal(card.style.visibility, 'visible', 'preview stays visible after content loads')
    assert.ok(card.textContent.includes(version))
    await act(async () => { document.body.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    assert.equal(document.querySelector('.ct-sent-card'), null)

    // A response arriving after Escape must not reopen the old preview.
    readGate = deferred()
    await enter(anchor)
    await pause(470); await settle()
    assert.ok(document.querySelector('.ct-sent-card'))
    await act(async () => { anchor.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    assert.equal(document.querySelector('.ct-sent-card'), null)
    readGate.resolve(); readGate = null
    await settle()
    assert.equal(document.querySelector('.ct-sent-card'), null, 'stale async result is ignored')

    // Regression: a streaming message re-renders the node under the cursor,
    // which fires a synthetic pointerleave. The preview must survive it
    // instead of flashing open and closing ~200ms later.
    await enter(anchor)
    await pause(470); await settle()
    card = document.querySelector('.ct-sent-card')
    assert.ok(card)
    await leave(anchor)
    await pause(400); await settle()
    assert.ok(document.querySelector('.ct-sent-card'), 'a synthetic leave while hovering keeps the preview open')
    // A genuine re-render (same props, new element identity) must also keep it.
    await act(async () => { a.root.render(React.createElement(c.sent.component, c.props())) })
    await pause(400); await settle()
    assert.ok(document.querySelector('.ct-sent-card'), 're-render keeps the open preview')
    // Moving the pointer away for real still closes it.
    await act(async () => {
      const away = new win.MouseEvent('pointermove', { bubbles: true })
      Object.defineProperty(away, 'clientX', { value: 900 })
      Object.defineProperty(away, 'clientY', { value: 900 })
      document.dispatchEvent(away)
    })
    await pause(400); await settle()
    assert.ok(document.querySelector('.ct-sent-card') === null, 'leaving the mention and card closes the preview')

    // Unmount while a read is in flight; resolving it must not leak or throw.
    await leave(anchor, null)
    await pause(230); await settle()
    readGate = deferred()
    await enter(anchor)
    await pause(470); await settle()
    await a.unmount()
    readGate.resolve(); readGate = null
    await settle()
    assert.equal(document.querySelector('.ct-sent-card'), null)
  } finally { await c.dispose() }
}

async function checkSentErrorsAndPaths() {
  const c = await makeClient({ handlers: {
    '/api-clip-temp/list': async () => ({ ok: true, dir, labels: {}, files: [] }),
    '/api-clip-temp/read': async ({ name: n }) => ({ ok: false, error: 'ENOENT: 文件被移除' }),
  } })
  try {
    const a = await render(React.createElement(c.sent.component, c.props()))
    const anchor = a.container.querySelector('.ct-sent-ref')
    await enter(anchor)
    await pause(470); await settle()
    let card = document.querySelector('.ct-sent-card')
    assert.ok(card.textContent.includes('无法读取这份临时文本：ENOENT: 文件被移除'))
    assert.equal(card.querySelector('pre'), null)
    await act(async () => { anchor.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    // More than one Linux slashes, lower-case drive letter, or forward slashes are equivalent on Windows.
    const pathVariants = ['c:/users/me/appdata/local/temp/' + name, 'C:\\Users\\Me\\AppData\\Local\\Temp//' + name]
    for (const p of pathVariants) {
      await act(async () => { a.root.render(React.createElement(c.sent.component, c.props({ node: { id: 'clip-temp', data: { path: p, label: name } }, raw: '@' + p }))) })
      const node = a.container.querySelector('.ct-sent-ref')
      await enter(node); await pause(470); await settle()
      assert.ok(document.querySelector('.ct-sent-card'), `path accepted: ${p}`)
      await act(async () => { node.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
      await leave(node)
    }
    await act(async () => { a.root.render(React.createElement(c.sent.component, c.props({ node: { id: 'clip-temp', data: { path: 'C:\\Evil\\' + name, label: name } }, raw: '@C:\\Evil\\' + name }))) })
    const wrong = a.container.querySelector('.ct-sent-ref')
    assert.ok(wrong)
    const before = reads(c).length
    await enter(wrong); await pause(470); await settle()
    card = document.querySelector('.ct-sent-card')
    assert.ok(card)
    // The read route only ever receives the validated snapshot NAME; the
    // arbitrary @mention path is never sent back to the file read API. (It is
    // used only for the native sidebar-open address, like any @file chip.)
    const newReads = reads(c).slice(before)
    for (const r of newReads) {
      assert.deepEqual(Object.keys(r.body), ['name'], 'read request carries only the snapshot name')
      assert.equal(r.body.name, name, 'read uses the validated snapshot name, never the mention path')
    }
  } finally { await c.dispose() }
}

async function checkSentSidebarOpen() {
  const c = await makeClient()
  try {
    const a = await render(React.createElement(c.sent.component, c.props()))
    const anchor = a.container.querySelector('.ct-sent-ref')
    assert.ok(anchor, 'sent chip rendered')
    assert.equal(anchor.tagName, 'BUTTON', 'interactive chip is a button')
    assert.equal(c.opened.length, 0)
    await act(async () => { anchor.dispatchEvent(new win.MouseEvent('click', { bubbles: true })) })
    assert.equal(c.opened.length, 1, 'click opens the snapshot in the right sidebar')
    const addr = c.opened[0]
    assert.ok(addr.startsWith('dsh-resource://file/session/test-session/'), 'native file address with session')
    assert.ok(addr.includes(encodeURIComponent(name)), 'address carries the snapshot filename')
    // Non-interactive contexts (e.g. plain text) must not open anything.
    const b = await render(React.createElement(c.sent.component, c.props({ interactive: false })))
    const plain = b.container.querySelector('.ct-sent-ref')
    assert.equal(plain.tagName, 'SPAN')
    await act(async () => { plain.dispatchEvent(new win.MouseEvent('click', { bubbles: true })) })
    assert.equal(c.opened.length, 1, 'non-interactive chip does not open the sidebar')
    // Context menu must describe the real file with its session id, like a native @file chip.
    const target = c.contextTargets.at(-1)
    assert.deepEqual(target, { kind: 'file', value: { sessionId: 'test-session', path: sentPath } }, 'context menu target carries session and file path')
  } finally { await c.dispose() }
}

await checkRegistrationsAndRules()
console.log('[ui] rule and factory registrations OK')
await checkLongPasteBoundary()
console.log('[ui] 999/1000 code points, whitespace/files/images and real React paste bridge OK')
await checkRewindRestore()
console.log('[ui] rewound snapshot path restores as capsule with detect-coordinate span OK')
await checkWholePathDelete()
console.log('[ui] raw snapshot path Backspace deletes the whole mention in one edit OK')
await checkSentPreview()
console.log('[ui] sent hover delay, portal, read-only content, bridge, reload, Escape, outside click, focus and stale response OK')
await checkSentErrorsAndPaths()
console.log('[ui] missing file error, path normalization and out-of-directory refusal OK')
await checkSentSidebarOpen()
console.log('[ui] sent chip opens native file address in sidebar OK')
dom.window.close()
