import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const source = await fs.readFile(path.join(repoRoot, 'client.js'), 'utf8')

/** Load the client factory in a VM with tiny host stand-ins; no network or DOM rendering. */
async function makeClient() {
  let definition
  const sources = []
  const rules = []
  const slots = []
  const listeners = new Map()
  const cleanup = []
  const style = { id: 'ct-style', textContent: '' }
  let styleMounted = false
  const document = {
    visibilityState: 'visible',
    getElementById(id) { return id === 'ct-style' && styleMounted ? style : null },
    createElement() { return { ...style, remove() { styleMounted = false } } },
    head: {
      appendChild(node) { if (node.id === 'ct-style') styleMounted = true },
    },
    addEventListener(type, fn) { listeners.set(type, fn) },
    removeEventListener(type) { listeners.delete(type) },
  }
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useEffect() {},
    useLayoutEffect() {},
    useRef(initial) { return { current: initial } },
  }
  const require = (name) => {
    if (name === 'react') return React
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error(`unexpected require: ${name}`)
  }
  const win = { __ModuleLoader__: { load(def) { definition = def } } }
  vm.runInNewContext(source, {
    window: win, Element: class {}, document, fetch: async () => { throw new Error('unexpected fetch') },
    setTimeout, clearTimeout, console, Date, Map, Set, Array, Object, Number, String, Error,
  })
  assert.equal(definition.id, 'dsh-clip-temp')
  const plugin = definition.factory(require)
  assert.equal(plugin.name, 'dsh-clip-temp')
  assert.deepEqual([...plugin.inject], ['slots', 'inputTriggers', 'sidebarRight'])
  const ctx = {
    get(name) {
      if (name === 'inputTriggers') return { registerSource(src) { sources.push(src); return () => sources.splice(sources.indexOf(src), 1) } }
      if (name === 'sidebarRight') return { openResource() {} }
      return undefined
    },
    effect(fn) { const dispose = fn(); cleanup.push(dispose); return () => {} },
    inject(deps, callback) {
      assert.deepEqual([...deps], ['slots', 'sessions', 'conversation', 'uiConversation'])
      const scope = {
        slots: {
          inject(name, fn) { const dispose = fn(); cleanup.push(dispose); return dispose },
          register(options, component) {
            const entry = { options, component }
            slots.push(entry)
            return () => slots.splice(slots.indexOf(entry), 1)
          },
        },
        sessions: { binding() { return undefined } },
        conversation: { input: { for() { return undefined } } },
        uiConversation: {
          userText: {
            register(rule) {
              rules.push(rule)
              return () => rules.splice(rules.indexOf(rule), 1)
            },
          },
        },
        effect(fn) { const dispose = fn(); cleanup.push(dispose); return () => {} },
      }
      callback(scope)
    },
  }
  plugin.apply(ctx)
  return {
    sources, rules, slots, listeners, document,
    dispose() { for (const fn of cleanup.splice(0).reverse()) { if (typeof fn === 'function') fn() } },
  }
}

const client = await makeClient()
assert.equal(client.rules.length, 1)
assert.equal(client.rules[0].id, 'clip-temp')
assert.equal(client.rules[0].order, 30)
assert.deepEqual(client.slots.map(({ options }) => options.key || options.id), ['dsh-clip-temp', 'clip-temp'])
assert.ok(client.slots.some(({ options }) => options.name === 'conversation.user.text.node' && options.key === 'clip-temp' && options.priority === 100))
assert.equal(client.sources.length, 1)
assert.equal(client.sources[0].name, 'clip-temp')
assert.equal(client.sources[0].codec.clipboardText('clip-x.txt'), 'clip-x.txt')
assert.ok(client.listeners.has('paste'))
assert.equal(client.document.getElementById('ct-style'), null, 'style is mounted by the composer lifecycle, not plugin load')

const rule = client.rules[0]
const name = 'clip-20261221-012859-3a8d.txt'
const text = `请看 @C:\\Users\\Me\\AppData\\Local\\Temp\\${name} 再看 @"C:\\Temp\\clip-20261221-012859-3a8d-1.txt"。`
const first = rule.match(text, 0)
assert.equal(first.id, 'clip-temp')
assert.equal(first.data.path, `C:\\Users\\Me\\AppData\\Local\\Temp\\${name}`)
assert.equal(first.data.label, name)
assert.equal(text.slice(first.start, first.end), `@C:\\Users\\Me\\AppData\\Local\\Temp\\${name}`)
const second = rule.match(text, first.end)
assert.equal(second.data.path, 'C:\\Temp\\clip-20261221-012859-3a8d-1.txt')
assert.equal(second.data.label, 'clip-20261221-012859-3a8d-1.txt')
assert.equal(text.slice(second.start, second.end), '@"C:\\Temp\\clip-20261221-012859-3a8d-1.txt"')
assert.equal(rule.match(text, second.end), undefined)
for (const nonMatch of [
  '@C:\\Temp\\notes.txt',
  '@C:\\Temp\\clip-20261221-012859-3a8d.txt.bak',
  '@C:\\Temp\\clip-bad.txt',
  'notan@C:\\Temp\\clip-20261221-012859-3a8d.txt',
]) assert.equal(rule.match(nonMatch, 0), undefined, `must leave native: ${nonMatch}`)
assert.equal(text, `请看 @C:\\Users\\Me\\AppData\\Local\\Temp\\${name} 再看 @"C:\\Temp\\clip-20261221-012859-3a8d-1.txt"。`, 'rule does not modify input')

client.dispose()
assert.equal(client.rules.length, 0)
assert.equal(client.sources.length, 0)
assert.equal(client.slots.length, 0)
assert.equal(client.listeners.has('paste'), false)
assert.equal(client.document.getElementById('ct-style'), null, 'effect cleanup removes injected style')
console.log('[client] sent mention rule, registrations and cleanup OK')
