/**
 * Clipboard Temp TXT — web half.
 *
 * A long text pasted into a DSH composer never lands in the draft verbatim.
 * It is snapshotted to one TXT through the Host API and the draft receives a
 * single reference capsule instead: hover previews the TXT, clicking opens
 * the editor. Submitting pins the TXT and serializes the capsule as a native
 * DSH @absolute-path file mention, so sent messages keep a file chip and the
 * model reads the file on demand instead of receiving the full text inline.
 */
window.__ModuleLoader__.load({
  id: 'dsh-clip-temp',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const { useState, useEffect, useLayoutEffect, useRef } = React
    const h = React.createElement
    const SOURCE = 'clip-temp'

    const ui = {
      labels: {},
      threshold: 1000,
      editor: null,
      toast: null,
      sent: null,
    }
    const subs = new Set()
    function emit(patch) {
      if (patch) Object.assign(ui, patch)
      subs.forEach((fn) => { try { fn() } catch { /* ignore */ } })
    }
    function subscribe(fn) {
      subs.add(fn)
      return () => { subs.delete(fn) }
    }

    async function post(url, body) {
      let res
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body || {}),
        })
      } catch {
        throw new Error('无法连接本地插件服务')
      }
      let data
      try { data = await res.json() } catch { throw new Error('本地插件返回异常') }
      if (!data || data.ok !== true) throw new Error((data && data.error) || '操作失败')
      return data
    }

    function charsOf(text) { return Array.from(String(text || '')).length }

    let toastSeq = 0
    function toast(text, kind) {
      const id = ++toastSeq
      emit({ toast: { id, text, kind: kind || 'info' } })
      setTimeout(() => { if (ui.toast && ui.toast.id === id) emit({ toast: null }) }, 3200)
    }

    // ---- shared registry refresh (draft restore / Host restart) -----------------
    let refreshing = null
    function refresh() {
      if (refreshing) return refreshing
      refreshing = (async () => {
        let ok = false
        try {
          const d = await post('/api-clip-temp/list', {})
          const labels = {}
          if (d.labels && typeof d.labels === 'object') {
            for (const k of Object.keys(d.labels)) labels[k] = d.labels[k]
          } else if (Array.isArray(d.files)) {
            for (const f of d.files) labels[f.name] = f.label
          }
          emit({ labels, threshold: Number(d.threshold) || ui.threshold })
          ok = true
        } catch { /* Host may be restarting; try again later. */ }
        finally { refreshing = null }
        return ok
      })()
      return refreshing
    }

    // ---- compositor (draft reference) lifecycle ---------------------------------
    async function openEditor(name) {
      if (typeof name !== 'string') return
      const label = ui.labels[name] || name
      emit({ editor: { name, label, text: '', loading: true, dirty: false, saving: false, savedAt: '', loadError: '', saveError: '', discardPrompt: false } })
      try {
        const d = await post('/api-clip-temp/read', { name })
        if (!ui.editor || ui.editor.name !== name) return
        emit({ editor: { ...ui.editor, text: d.text, loading: false, loadError: '' } })
      } catch (e) {
        if (!ui.editor || ui.editor.name !== name) return
        emit({ editor: { ...ui.editor, loading: false, loadError: e.message } })
      }
    }

    function editPatch(patch) {
      if (!ui.editor) return
      emit({ editor: { ...ui.editor, ...patch } })
    }

    function closeEditor() {
      const ed = ui.editor
      if (!ed || ed.saving) return
      emit({ editor: null })
    }

    function requestCloseEditor() {
      const ed = ui.editor
      if (!ed || ed.saving) return
      if (ed.dirty) { editPatch({ discardPrompt: true }); return }
      closeEditor()
    }

    function saveEditor() {
      const ed = ui.editor
      if (!ed || ed.loading || ed.saving || ed.loadError) return
      if (!ed.dirty) return
      const name = ed.name
      const text = ed.text
      editPatch({ saving: true, saveError: '', discardPrompt: false })
      post('/api-clip-temp/update', { name, text }).then((d) => {
        if (!ui.editor || ui.editor.name !== name) return
        const now = new Date()
        const p = (n) => String(n).padStart(2, '0')
        const savedAt = `${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`
        const label = d.label || ui.labels[name] || name
        const labels = { ...ui.labels, [name]: label }
        emit({ labels })
        editPatch({ saving: false, dirty: ui.editor.text !== text, savedAt, label })
      }).catch((e) => {
        if (!ui.editor || ui.editor.name !== name) return
        editPatch({ saving: false, saveError: e.message })
      })
    }

    // ---- long paste interception ------------------------------------------------
    const composers = new Map() // composer card element -> { input }

    function handleKeyDown(e) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (e.key !== 'Backspace' && e.key !== 'Delete') return
      const target = e.target
      if (!(target instanceof Element)) return
      const editorEl = target.closest('[data-composer-input][contenteditable="true"]')
      if (!editorEl) return
      const card = editorEl.closest('[data-composer-card]')
      if (!card) return
      const entry = composers.get(card)
      if (!entry || !entry.input) return
      if (!deleteSnapshotMention(entry.input, e.key)) return
      e.preventDefault()
      e.stopPropagation()
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation()
    }

    function handlePaste(e) {
      if (!e.clipboardData) return
      const target = e.target
      if (!(target instanceof Element)) return
      const editorEl = target.closest('[data-composer-input][contenteditable="true"]')
      if (!editorEl) return
      const card = editorEl.closest('[data-composer-card]')
      if (!card) return
      const entry = composers.get(card)
      if (!entry || !entry.input) return
      const types = Array.from(e.clipboardData.types || [])
      if (types.indexOf('Files') !== -1 || types.some((t) => String(t).indexOf('image/') === 0)) return
      const text = e.clipboardData.getData('text/plain') || ''
      const threshold = Number(ui.threshold) || 1000
      const chars = charsOf(text)
      if (chars < threshold || !text.trim()) return
      const input = entry.input
      if (typeof input.addReferences !== 'function' || !input.canInsertReferences()) return
      // Claim the paste before any await: the TXT snapshot must exist before
      // the capsule goes in, and the raw text must never reach the draft.
      e.preventDefault()
      e.stopPropagation()
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation()
      createCapsule(input, text).catch(() => {})
    }

    async function createCapsule(input, text) {
      let created = null
      try {
        const d = await post('/api-clip-temp/create', { text })
        const name = d.name
        created = name
        const label = d.label
        emit({ labels: { ...ui.labels, [name]: label } })
        try { input.focus() } catch { /* caret is already in the editor */ }
        const ok = input.addReferences([{ source: SOURCE, ref: name, label, clipboardText: name }])
        if (!ok) throw new Error('当前输入状态无法插入临时文本')
        created = null
        toast(`已保存为临时文本 · ${charsOf(text)} 字`, 'info')
      } catch (e) {
        // A snapshot that never made it into a draft has no visible owner:
        // remove it instead of leaving an orphaned TXT on disk.
        if (created) {
          post('/api-clip-temp/delete', { name: created }).catch(() => {})
          const labels = { ...ui.labels }
          delete labels[created]
          emit({ labels })
        }
        try { input.notify('error', `临时文本保存失败：${e.message}`) } catch { /* ignore */ }
      }
    }

    // ---- draft capsule removal ---------------------------------------------------

    /**
     * Drop one clip-temp reference node from the owning session's Lexical draft.
     * The public SessionInput facade can only replace the whole draft, so remove
     * the matching chip node directly to keep surrounding text and other
     * references intact. The snapshot TXT is deliberately left for normal
     * maxKeep cleanup: a pinned copy may still be referenced by sent messages.
     */
    function removeReference(input, name) {
      let phase = 'plain'
      try {
        const snap = input && input.state && typeof input.state.getSnapshot === 'function'
          ? input.state.getSnapshot()
          : null
        if (snap && snap.phase) phase = snap.phase
      } catch { /* treat unknown state as plain and let the editor decide */ }
      if (phase === 'adjudicating' || phase === 'submitting' || phase === 'sending') return 'busy'
      const editor = input && input.editor
      if (!editor || typeof editor.update !== 'function') return 'unsupported'
      let removed = false
      try {
        editor.update(() => {
          const nodes = editor.getEditorState()._nodeMap
          if (!nodes || typeof nodes.values !== 'function') return
          for (const node of Array.from(nodes.values())) {
            if (!node || typeof node.getType !== 'function' || node.getType() !== 'reference-chip') continue
            if (typeof node.getSource !== 'function' || node.getSource() !== SOURCE) continue
            if (typeof node.getReference !== 'function' || node.getReference() !== name) continue
            const parent = node.getParent()
            const offset = parent ? node.getIndexWithinParent() : 0
            const next = node.getNextSibling()
            // File-reference insertion adds one separator space after a chip.
            // Drop that same single space with the chip, as Backspace would.
            if (next && typeof next.getTextContent === 'function' && typeof next.setTextContent === 'function') {
              const text = next.getTextContent()
              if (text.startsWith(' ')) {
                const rest = text.slice(1)
                if (rest === '') next.remove()
                else next.setTextContent(rest)
              }
            }
            node.remove()
            if (parent && typeof parent.select === 'function') {
              const caret = Math.min(offset, parent.getChildrenSize())
              parent.select(caret, caret)
            }
            removed = true
          }
        }, { discrete: true })
      } catch {
        return 'failed'
      }
      if (removed) {
        try { input.focus() } catch { /* keep the removal even if focus is unavailable */ }
        return 'ok'
      }
      return 'missing'
    }

    // ---- styling (theme tokens, light/dark aware) --------------------------------
    const CSS = `
.ct-anchor{position:absolute;left:12px;right:12px;top:8px;display:flex;flex-wrap:wrap;align-items:center;gap:8px;pointer-events:none;z-index:40;font-family:var(--dsh-font-family,inherit);font-size:13px;line-height:1.4}
.ct-anchor *{box-sizing:border-box}
/* The draft keeps the native atomic reference for serialization, while this
   source draws it as the capsule in the composer's accessory row. */
[data-composer-input] [data-composer-chip="clip-temp"]{display:none}
.ct-item{position:relative;display:inline-flex;pointer-events:auto}
.ct-capsule{display:inline-flex;align-items:center;max-width:min(520px,62vw);height:30px;padding:0 3px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));background:var(--dsw-specific-input-major,var(--dsw-alias-bg-base,#1b1d22));color:var(--dsw-alias-label-primary,#e8eaed);font:inherit;font-size:12.5px;line-height:1;box-shadow:var(--dsw-elevation-soft,0 2px 8px rgba(0,0,0,.18));transition:background .12s ease,border-color .12s ease;font-family:inherit}
.ct-capsule:hover,.ct-capsule:focus-within{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14));border-color:var(--dsw-alias-border-l3,rgba(127,127,127,.45))}
.ct-open{display:inline-flex;align-items:center;gap:7px;min-width:0;height:24px;padding:0 7px 0 5px;border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;font-size:12.5px;line-height:1;cursor:pointer;font-family:inherit}
.ct-open:hover{background:rgba(127,127,127,.14)}
.ct-open:focus-visible,.ct-remove:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#3b9eff);outline-offset:1px}
.ct-remove{flex:none;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-tertiary,#8b929c);font:400 17px/1 system-ui,sans-serif;cursor:pointer;transition:background .12s ease,color .12s ease}
.ct-remove:hover{background:rgba(240,96,96,.16);color:var(--dsw-alias-state-error-primary,#f06060)}
.ct-glyph{flex:none;width:18px;height:18px;border-radius:5px;background:linear-gradient(135deg,#27c7ab,#0e8f8f);color:#fff;font:700 11px/1 ui-monospace,'Cascadia Mono',Consolas,monospace;display:inline-flex;align-items:center;justify-content:center;letter-spacing:0;box-shadow:inset 0 0 0 1px rgba(255,255,255,.18)}
.ct-glyph-lg{width:30px;height:30px;border-radius:8px;font-size:16px}
.ct-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.ct-pop{position:absolute;left:0;bottom:calc(100% + 10px);width:min(560px,calc(100vw - 48px));max-height:340px;display:flex;flex-direction:column;overflow:hidden;border-radius:14px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));background:var(--dsw-specific-menu,var(--dsw-alias-bg-base,#1e2127));color:var(--dsw-alias-label-primary,#e8eaed);box-shadow:var(--dsw-elevation-prominent,0 14px 40px rgba(0,0,0,.36));pointer-events:auto;cursor:default;z-index:5}
.ct-pop.ct-below{top:calc(100% + 10px);bottom:auto}
.ct-pop-body{padding:12px 14px 10px;font:12px/1.7 'Cascadia Mono',Consolas,'Courier New',ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;max-height:250px;min-height:42px;margin:0;tab-size:2}
.ct-pop-body.ct-placeholder{color:var(--dsw-alias-label-tertiary,#8b929c);font-family:inherit;font-size:12.5px}
.ct-pop-foot{padding:8px 14px 10px;border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.16));text-align:center;color:var(--dsw-alias-label-tertiary,#8b929c);font-size:12px;line-height:1.5}
.ct-toast{position:fixed;left:50%;bottom:104px;transform:translateX(-50%);padding:7px 14px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover-solid,var(--dsw-specific-menu,#262a33));color:var(--dsw-alias-label-primary,#e8eaed);border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.28));font-size:12.5px;line-height:1.5;z-index:2147483001;pointer-events:none;white-space:nowrap;max-width:80vw;overflow:hidden;text-overflow:ellipsis}
.ct-backdrop{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(8,10,14,.52);-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);pointer-events:auto}
.ct-dialog{width:min(900px,100%);height:min(660px,calc(100vh - 56px));display:flex;flex-direction:column;overflow:hidden;border-radius:16px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));background:var(--dsw-specific-menu,var(--dsw-alias-bg-base,#1c1f25));color:var(--dsw-alias-label-primary,#e8eaed);box-shadow:0 28px 72px rgba(0,0,0,.48);font-family:var(--dsh-font-family,inherit)}
.ct-head{display:flex;align-items:center;gap:11px;padding:14px 16px 13px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.16));flex:none}
.ct-headtext{flex:1;min-width:0}
.ct-title{font-size:14px;font-weight:600;line-height:1.35}
.ct-sub{font-size:12px;line-height:1.45;color:var(--dsw-alias-label-tertiary,#8b929c);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ct-count{flex:none;font-size:12px;line-height:1.4;color:var(--dsw-alias-label-tertiary,#8b929c);white-space:nowrap;margin-right:2px}
.ct-editor{flex:1;min-height:0;width:100%;resize:none;border:0;outline:none;padding:16px 18px;background:transparent;color:inherit;caret-color:var(--dsw-alias-state-business-primary,#3b9eff);font:14px/1.75 var(--dsh-font-family,inherit);white-space:pre-wrap;overflow:auto;box-sizing:border-box;tab-size:2;font-family:inherit}
.ct-editor::selection{background:rgba(59,158,255,.28)}
.ct-state{flex:1;display:flex;align-items:center;justify-content:center;padding:32px;color:var(--dsw-alias-label-secondary,#a7adb7);font-size:13px;text-align:center;line-height:1.7}
.ct-foot{display:flex;align-items:center;gap:10px;padding:11px 16px 12px;border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.16));flex:none}
.ct-hint{flex:1;min-width:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#8b929c);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ct-hint.ct-err{color:var(--dsw-alias-state-error-primary,#f06060)}
.ct-actions{flex:none;display:inline-flex;align-items:center;gap:8px}
.ct-btn{height:32px;padding:0 14px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.32));background:transparent;color:var(--dsw-alias-label-primary,#e8eaed);font:inherit;font-size:13px;line-height:1;cursor:pointer;white-space:nowrap;transition:background .12s ease,border-color .12s ease}
.ct-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}
.ct-btn:disabled{opacity:.48;cursor:default}
.ct-btn.ct-primary{background:var(--dsw-alias-button-info-fill,#2f8ff5);border-color:transparent;color:var(--dsw-alias-label-on-color,#fff);font-weight:500}
.ct-btn.ct-primary:hover:not(:disabled){background:var(--dsw-alias-button-info-hover,#1f7fe8)}
.ct-btn.ct-quiet{border-color:transparent}
.ct-btn.ct-danger{color:var(--dsw-alias-state-error-primary,#f06060)}
.ct-spin{display:inline-block;width:15px;height:15px;margin-right:8px;vertical-align:-2px;border-radius:50%;border:2px solid currentColor;border-top-color:transparent;opacity:.6;animation:ct-spin .8s linear infinite}
@keyframes ct-spin{to{transform:rotate(360deg)}}
/* Sent-message reference: native file-chip appearance, with a snapshot preview. */
.ct-sent-ref{display:inline;max-width:100%;margin:0 2px;padding:0 2px;border-radius:4px;color:var(--dsw-alias-state-business-primary,#3b9eff);font-weight:500;white-space:inherit;overflow-wrap:anywhere;cursor:default;outline:none}
.ct-sent-ref:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}
.ct-sent-ref:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#3b9eff);outline-offset:2px}
.ct-sent-button{display:inline-flex;align-items:center;vertical-align:baseline;border:0;background:transparent;color:inherit;font:inherit;font-weight:inherit;line-height:inherit;cursor:pointer;padding:0 2px}
.ct-sent-card{position:fixed;z-index:2147482600;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;border-radius:14px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));background:var(--dsw-specific-menu,var(--dsw-alias-bg-layer-1,#1e2127));color:var(--dsw-alias-label-primary,#e8eaed);box-shadow:var(--dsw-elevation-prominent,0 12px 34px rgba(0,0,0,.35));font-family:var(--dsh-font-family,inherit);cursor:default}
.ct-sent-card *{box-sizing:border-box}
.ct-sent-head{flex:none;display:flex;align-items:baseline;gap:10px;padding:10px 13px 6px}
.ct-sent-name{flex:1;min-width:0;font-size:12.5px;font-weight:600;line-height:1.45;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ct-sent-count{flex:none;font-size:11.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary,#8b929c);white-space:nowrap}
.ct-sent-body{flex:1 1 auto;min-height:42px;margin:0;padding:2px 13px 10px;border:0;background:transparent;color:inherit;font:12px/1.7 'Cascadia Mono',Consolas,'Courier New',ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;tab-size:2}
.ct-sent-body.ct-sent-placeholder{font-family:inherit;font-size:12.5px;line-height:1.7;color:var(--dsw-alias-label-tertiary,#8b929c);padding-top:4px;padding-bottom:14px}
.ct-sent-foot{flex:none;padding:7px 13px 9px;border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.16));color:var(--dsw-alias-label-tertiary,#8b929c);font-size:11.5px;line-height:1.45}
`

    // ---- capsule (hover preview) --------------------------------------------------
    function Capsule({ name, label, onOpen, onRemove }) {
      const [st, setSt] = useState({ open: false, below: false, status: 'idle', text: '', error: '' })
      const timer = useRef(0)
      const token = useRef(0)
      const itemRef = useRef(null)
      useEffect(() => () => { clearTimeout(timer.current); token.current++ }, [])

      const show = () => {
        clearTimeout(timer.current)
        const item = itemRef.current
        const rect = item ? item.getBoundingClientRect() : null
        const below = rect ? rect.top < 360 : false
        setSt((s) => ({ ...s, open: true, below, status: 'loading', error: '' }))
        const mine = ++token.current
        post('/api-clip-temp/read', { name }).then((d) => {
          if (mine !== token.current) return
          setSt((s) => ({ ...s, status: 'ok', text: d.text, error: '' }))
        }).catch((e) => {
          if (mine !== token.current) return
          setSt((s) => ({ ...s, status: 'error', error: e.message }))
        })
      }
      const hideSoon = () => {
        clearTimeout(timer.current)
        timer.current = setTimeout(() => { token.current++; setSt((s) => ({ ...s, open: false })) }, 180)
      }
      const cancelHide = () => { clearTimeout(timer.current) }
      const open = () => {
        cancelHide(); token.current++
        setSt((s) => ({ ...s, open: false }))
        onOpen(name)
      }

      let body
      let foot
      if (st.status === 'ok') {
        body = h('pre', { className: 'ct-pop-body', key: 'ok' }, st.text)
        foot = `共 ${charsOf(st.text)} 字，点击胶囊可展开内容进行编辑`
      } else if (st.status === 'error') {
        body = h('div', { className: 'ct-pop-body ct-placeholder', key: 'err' }, `无法读取这份临时文本：${st.error}`)
        foot = '文件可能已过期或被移除；可重新粘贴长文本生成新的临时文本'
      } else {
        body = h('div', { className: 'ct-pop-body ct-placeholder', key: 'wait' }, '正在读取临时文本…')
        foot = '点击胶囊可展开内容进行编辑'
      }

      return h('span', {
          className: 'ct-item',
          ref: itemRef,
          onMouseEnter: show,
          onMouseLeave: hideSoon,
          onFocus: show,
          onBlur: hideSoon,
        },
        h('span', { className: 'ct-capsule' },
          h('button', {
            type: 'button',
            className: 'ct-remove',
            title: '从草稿移除',
            'aria-label': `从草稿移除：${label || name}`,
            onClick: (e) => { e.stopPropagation(); if (typeof onRemove === 'function') onRemove(name) },
          }, h('span', { 'aria-hidden': true }, '×')),
          h('button', {
            type: 'button',
            className: 'ct-open',
            title: '点击展开编辑；悬停预览全文',
            'aria-label': `临时文本：${label || name}`,
            onClick: open,
          },
            h('span', { className: 'ct-glyph', 'aria-hidden': true }, 'T'),
            h('span', { className: 'ct-label' }, label || name))),
        st.open
          ? h('div', {
              className: 'ct-pop' + (st.below ? ' ct-below' : ''),
              role: 'dialog',
              'aria-label': '临时文本预览',
              onMouseEnter: cancelHide,
              onMouseLeave: hideSoon,
            }, body, h('div', { className: 'ct-pop-foot' }, foot))
          : null)
    }

    // ---- editor modal --------------------------------------------------------------
    function EditorModal({ ed }) {
      const taRef = useRef(null)
      const open = ed !== null && ed !== undefined
      useEffect(() => {
        if (!open) return undefined
        const onKey = (e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation()
          requestCloseEditor()
        }
        document.addEventListener('keydown', onKey, true)
        return () => { document.removeEventListener('keydown', onKey, true) }
      }, [open])

      useEffect(() => {
        if (!open || !ed || ed.loading || ed.loadError) return
        const ta = taRef.current
        if (ta) { try { ta.focus({ preventScroll: true }) } catch { ta.focus() } }
      }, [open, ed && ed.name, ed && ed.loading, ed && ed.loadError])

      if (!open) return null
      const chars = charsOf(ed.text)
      const loading = ed.loading
      const failed = !loading && !!ed.loadError

      let hint
      if (ed.saveError) hint = `保存失败：${ed.saveError}`
      else if (ed.saving) hint = '正在保存…'
      else if (ed.dirty) hint = '有未保存的修改 · Ctrl+S 保存'
      else if (ed.savedAt) hint = `已保存 ${ed.savedAt} · 发送与预览都会使用最新内容`
      else hint = 'Ctrl+S 保存 · Esc 关闭 · 修改只写入这份 TXT，不会自动改动消息草稿'

      let main
      if (loading) {
        main = h('div', { className: 'ct-state' }, h('span', null, h('span', { className: 'ct-spin', 'aria-hidden': true }), '正在读取临时文本…'))
      } else if (failed) {
        main = h('div', { className: 'ct-state' }, h('div', null,
          h('div', { style: { marginBottom: '12px', color: 'var(--dsw-alias-label-primary, #e8eaed)' } }, `无法读取这份临时文本：${ed.loadError}`),
          h('button', { type: 'button', className: 'ct-btn', onClick: () => openEditor(ed.name) }, '重试')))
      } else {
        main = h('textarea', {
          ref: taRef,
          className: 'ct-editor',
          value: ed.text,
          spellCheck: false,
          'aria-label': '临时文本内容',
          onChange: (e) => editPatch({ text: e.target.value, dirty: true, savedAt: '', saveError: '', discardPrompt: false }),
          onKeyDown: (e) => {
            if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') {
              e.preventDefault()
              e.stopPropagation()
              saveEditor()
            }
          },
        })
      }

      let foot
      if (ed.discardPrompt) {
        foot = h('div', { className: 'ct-foot' },
          h('span', { className: 'ct-hint ct-err' }, '有未保存的修改，确定放弃吗？'),
          h('div', { className: 'ct-actions' },
            h('button', { type: 'button', className: 'ct-btn ct-quiet', onClick: () => editPatch({ discardPrompt: false }) }, '继续编辑'),
            h('button', { type: 'button', className: 'ct-btn ct-danger', onClick: closeEditor }, '放弃修改')))
      } else {
        foot = h('div', { className: 'ct-foot' },
          h('span', { className: 'ct-hint' + (ed.saveError ? ' ct-err' : ''), title: hint }, hint),
          h('div', { className: 'ct-actions' },
            h('button', { type: 'button', className: 'ct-btn', disabled: ed.saving, onClick: requestCloseEditor }, '关闭'),
            failed || loading
              ? null
              : h('button', {
                  type: 'button',
                  className: 'ct-btn ct-primary',
                  disabled: ed.saving || !ed.dirty,
                  onClick: saveEditor,
                }, ed.saving ? '保存中…' : '保存修改')))
      }

      return h('div', {
        className: 'ct-backdrop',
        onMouseDown: (e) => { if (e.target === e.currentTarget) requestCloseEditor() },
      },
        h('div', { className: 'ct-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': '编辑临时文本' },
          h('div', { className: 'ct-head' },
            h('span', { className: 'ct-glyph ct-glyph-lg', 'aria-hidden': true }, 'T'),
            h('div', { className: 'ct-headtext' },
              h('div', { className: 'ct-title' }, '临时文本'),
              h('div', { className: 'ct-sub', title: `${ed.label} · ${ed.name}` }, ed.label)),
            h('span', { className: 'ct-count' }, loading ? '' : `${chars} 字`)),
          main,
          foot))
    }

    // ---- composer overlay entry ------------------------------------------------------
    function occOf(input) {
      try {
        const snap = input && input.state && typeof input.state.getSnapshot === 'function'
          ? input.state.getSnapshot()
          : null
        return snap && Array.isArray(snap.occurrences) ? snap.occurrences : []
      } catch { return [] }
    }

    function occEntries(input) {
      const entries = []
      const seen = new Set()
      for (const occ of occOf(input)) {
        if (!occ || occ.source !== SOURCE || typeof occ.ref !== 'string' || seen.has(occ.ref)) continue
        seen.add(occ.ref)
        entries.push({ name: occ.ref, label: ui.labels[occ.ref] || occ.label || occ.ref })
      }
      return entries
    }

    function Anchor(props) {
      const { sessionId, input } = props
      const [, force] = useState(0)
      const anchorRef = useRef(null)
      const entryKeyRef = useRef('')
      useEffect(() => subscribe(() => force((v) => v + 1)), [])
      useEffect(() => {
        const state = input && input.state
        if (!state || typeof state.subscribe !== 'function') return undefined
        let stopped = false
        let queued = false
        const scheduleRestore = () => {
          if (stopped || queued) return
          const snap = typeof state.getSnapshot === 'function' ? state.getSnapshot() : null
          const draft = snap && typeof snap.draft === 'string' ? snap.draft : ''
          if (draft.indexOf('@') === -1 || !draft.includes('clip-')) return
          queued = true
          queueMicrotask(() => {
            queued = false
            if (!stopped) restoreDraftMentions(input)
          })
        }
        const off = state.subscribe(() => {
          // Draft edits publish on every keystroke; re-render only when the
          // capsule list actually changes so typing stays responsive.
          const key = occEntries(input).map((e) => `${e.name}\u0000${e.label}`).join('\n')
          if (key !== entryKeyRef.current) force((v) => v + 1)
          scheduleRestore()
        })
        scheduleRestore()
        return () => {
          stopped = true
          if (typeof off === 'function') off()
        }
      }, [input])

      useEffect(() => {
        const el = anchorRef.current
        const card = el && el.closest ? el.closest('[data-composer-card]') : null
        if (!card) return undefined
        const entry = { input }
        composers.set(card, entry)
        return () => { if (composers.get(card) === entry) composers.delete(card) }
      }, [sessionId, input])

      useEffect(() => {
        refresh()
        const t = setInterval(refresh, 20000)
        const vis = () => { if (document.visibilityState === 'visible') refresh() }
        document.addEventListener('visibilitychange', vis)
        return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
      }, [])

      useEffect(() => {
        if (!document.getElementById('ct-style')) {
          const style = document.createElement('style')
          style.id = 'ct-style'
          style.textContent = CSS
          document.head.appendChild(style)
        }
        return undefined
      }, [])

      // Only references still owned by THIS composer's draft are shown. Removing
      // a capsule with Backspace or submitting the draft drops the occurrence.
      const entries = occEntries(input)
      entryKeyRef.current = entries.map((e) => `${e.name}\u0000${e.label}`).join('\n')
      const entryKey = entries.map((e) => e.name).join('\n')
      const removeEntry = (name) => {
        const result = removeReference(input, name)
        if (result === 'ok') return
        if (result === 'busy') toast('消息发送中，暂时无法移除这段临时文本', 'info')
        else if (result === 'missing') toast('这段临时文本已不在草稿中', 'info')
        else toast('无法移除这段临时文本，请在输入框中用退格键重试', 'error')
      }

      // The slot is a zero-height anchor at the card's top edge. Reserve room
      // inside the card for the capsule row so the draft text starts below it.
      useEffect(() => {
        const el = anchorRef.current
        const card = el && el.closest ? el.closest('[data-composer-card]') : null
        if (!el || !card) return undefined
        const prevPad = card.style.getPropertyValue('padding-top')
        const prevPriority = card.style.getPropertyPriority('padding-top')
        const base = Number.parseFloat(getComputedStyle(card).paddingTop) || 8
        let ro = null
        const restore = () => {
          el.style.removeProperty('height')
          card.removeAttribute('data-ct-reserved')
          if (prevPad) card.style.setProperty('padding-top', prevPad, prevPriority)
          else card.style.removeProperty('padding-top')
        }
        if (!entryKey) { restore(); return undefined }
        const sync = () => {
          el.style.removeProperty('height')
          card.setAttribute('data-ct-reserved', '')
          const h = Math.ceil(el.getBoundingClientRect().height)
          if (h > 0) card.style.paddingTop = `${base + h + 8}px`
        }
        sync()
        if (typeof ResizeObserver === 'function') {
          ro = new ResizeObserver(sync)
          ro.observe(el)
        }
        return () => { if (ro) ro.disconnect(); restore() }
      }, [entryKey])
      return h(React.Fragment, null,
        h('div', { className: 'ct-anchor', ref: anchorRef },
          entries.map((it) => h(Capsule, { key: it.name, name: it.name, label: it.label, onOpen: openEditor, onRemove: removeEntry }))),
        h(EditorModal, { ed: ui.editor }),
        ui.toast ? h('div', { className: 'ct-toast', role: 'status' }, ui.toast.text) : null)
    }

    // ---- sent reference: clip-*.txt mention preview ---------------------------------
    const SENT_NAME_RE = /^clip-\d{8}-\d{6}-[0-9a-f]{4}(?:-\d+)?\.txt$/u

    function sentMentionPath(raw) {
      return raw.slice(1).replace(/^"|"$/gu, '')
    }

    /**
     * Map a clipboard-text span onto detect coordinates (each chip counts as
     * one placeholder character) so a restored mention can be replaced through
     * the public insertReference span contract.
     */
    function detectSpanFor(input, start, end, draftRev) {
      const editor = input && input.editor
      if (!editor || typeof editor.getEditorState !== 'function') return { start, end, draftRev }
      const state = editor.getEditorState()
      const nodes = state && state._nodeMap
      const root = nodes && typeof nodes.get === 'function' ? nodes.get('root') : null
      if (!root || typeof root.getChildren !== 'function') return { start, end, draftRev }
      const compute = () => {
        const segments = []
        let detect = 0
        let clipboard = 0
        const push = (detectLength, clipboardLength) => {
          segments.push({ detect, clipboard, detectLength, clipboardLength })
          detect += detectLength
          clipboard += clipboardLength
        }
        const walk = (node) => {
          const type = typeof node.getType === 'function' ? node.getType() : ''
          if (type === 'reference-chip' || type === 'command-chip' || type === 'quote') {
            const text = typeof node.getTextContent === 'function' ? node.getTextContent() : ''
            push(1, text.length)
            return
          }
          if (typeof node.getChildren === 'function') {
            for (const kid of node.getChildren()) walk(kid)
            return
          }
          const text = typeof node.getTextContent === 'function' ? node.getTextContent() : ''
          push(text.length, text.length)
        }
        const blocks = root.getChildren()
        blocks.forEach((block, index) => {
          if (index > 0) push(1, 1)
          walk(block)
        })
        const map = (offset) => {
          for (const seg of segments) {
            const segEnd = seg.clipboard + seg.clipboardLength
            if (offset > segEnd) continue
            if (offset === segEnd) return seg.detect + seg.detectLength
            if (seg.detectLength === seg.clipboardLength) return seg.detect + (offset - seg.clipboard)
            return null // inside a chip: never rewrite text owned by another node
          }
          return detect
        }
        const detectStart = map(start)
        const detectEnd = map(end)
        if (detectStart === null || detectEnd === null) return null
        return { start: detectStart, end: detectEnd, draftRev }
      }
      // Lexical node reads require an active editor state; calling getChildren
      // or getTextContent directly outside read() throws.
      try {
        return typeof state.read === 'function' ? state.read(compute) : compute()
      } catch { return null }
    }

    /**
     * Rewind fills a sent prompt back as plain text, so snapshot mentions come
     * back as raw @paths. Restore them to clip-temp capsules: besides matching
     * the original draft, a bare @path makes DSH's file-reference trigger scan
     * the directory on every edit around the caret.
     */
    function restoreDraftMentions(input) {
      if (!input || typeof input.insertReference !== 'function') return
      const state = input.state
      const snap = state && typeof state.getSnapshot === 'function' ? state.getSnapshot() : null
      if (!snap || (snap.phase !== 'plain' && snap.phase !== 'claimed') || typeof snap.draft !== 'string') return
      const draft = snap.draft
      if (draft.indexOf('@') === -1 || !draft.includes('clip-')) return
      const occurrences = Array.isArray(snap.occurrences) ? snap.occurrences : []
      let from = 0
      for (;;) {
        const hit = nextSentMention(draft, from)
        if (hit === undefined) return
        from = hit.end
        const overlaps = occurrences.some((occ) => occ && typeof occ.offset === 'number' && typeof occ.length === 'number'
          && hit.start < occ.offset + occ.length && hit.end > occ.offset)
        if (overlaps) continue
        const ref = hit.data.label
        const span = detectSpanFor(input, hit.start, hit.end, snap.draftRev)
        if (span === null) continue
        try {
          if (input.insertReference({ source: SOURCE, ref, label: ui.labels[ref] || ref, clipboardText: ref }, span)) return
        } catch { /* keep the literal path when the editor refuses the restore */ }
        return
      }
    }

    /**
     * Treat a raw snapshot mention as one unit while editing: Backspace at or
     * inside the path (and Delete at or inside it) removes the whole mention in
     * a single edit instead of walking character by character through the
     * expensive @file trigger scan.
     */
    function deleteSnapshotMention(input, key) {
      if (!input) return false
      const state = input.state
      const snap = state && typeof state.getSnapshot === 'function' ? state.getSnapshot() : null
      if (!snap || (snap.phase !== 'plain' && snap.phase !== 'claimed') || typeof snap.draft !== 'string') return false
      const draft = snap.draft
      if (draft.indexOf('@') === -1 || !draft.includes('clip-')) return false
      const actions = input.actions
      if (!actions || typeof actions.captureInsertion !== 'function' || typeof actions.insertText !== 'function') return false
      const caret = actions.captureInsertion()
      if (!caret || caret.draftRev !== snap.draftRev || caret.start !== caret.end) return false
      const occurrences = Array.isArray(snap.occurrences) ? snap.occurrences : []
      let from = 0
      for (;;) {
        const hit = nextSentMention(draft, from)
        if (hit === undefined) return false
        from = hit.end
        const overlaps = occurrences.some((occ) => occ && typeof occ.offset === 'number' && typeof occ.length === 'number'
          && hit.start < occ.offset + occ.length && hit.end > occ.offset)
        if (overlaps) continue
        const span = detectSpanFor(input, hit.start, hit.end, snap.draftRev)
        if (span === null) continue
        const inside = key === 'Backspace'
          ? caret.start > span.start && caret.start <= span.end
          : caret.start >= span.start && caret.start < span.end
        if (!inside) continue
        return actions.insertText('', { start: span.start, end: span.end, draftRev: snap.draftRev }) === true
      }
    }

    /**
     * Find the next sent @mention whose basename is a snapshot name. Other
     * mentions are skipped and stay with DSH's native file rule.
     */
    function nextSentMention(text, from) {
      const tokens = /(?<!\S)(@"[^"\n]+"|@[^\s]+)/gu
      tokens.lastIndex = from
      for (let match = tokens.exec(text); match !== null; match = tokens.exec(text)) {
        const endsWithPunctuation = !match[0].startsWith('@"') && /[.,;:!?，。；：！？]$/u.test(match[0])
        const raw = endsWithPunctuation ? match[0].replace(/[.,;:!?，。；：！？]+$/u, '') : match[0]
        if (raw.length <= 1) continue
        const path = sentMentionPath(raw)
        const label = path.split(/[\\/]/u).filter(Boolean).at(-1) || ''
        if (!SENT_NAME_RE.test(label)) continue
        return { start: match.index, end: match.index + raw.length, data: { path, label } }
      }
      return undefined
    }

    const sentRule = {
      id: SOURCE,
      order: 30,
      match(text, from) {
        const candidate = nextSentMention(text, from)
        return candidate === undefined ? undefined : { id: SOURCE, ...candidate }
      },
    }

    // Rebuild DSH's native file address so a sent snapshot mention can be
    // opened in the right sidebar exactly like a normal @file reference.
    function encodeSegment(segment) { return encodeURIComponent(segment).replace(/%3A/giu, ':') }
    function fileAddressFor(sessionId, file) {
      const normalized = String(file || '').replace(/\\/gu, '/').replace(/^(?:\.\/)+/u, '')
      const encoded = normalized.split('/').map(encodeSegment).join('/')
      return `dsh-resource://file/session/${encodeSegment(sessionId)}/${encoded}`
    }

    function ClipReference({ node, raw, interactive, openFile, useContextMenu, sessionId }) {
      const { path, label } = node.data
      let contextMenuProps = {}
      if (interactive && typeof useContextMenu === 'function') {
        try {
          const { getTriggerProps } = useContextMenu()
          contextMenuProps = getTriggerProps(() => ({ kind: 'file', value: { sessionId, path } })) || {}
        } catch { contextMenuProps = {} }
      }
      const [, force] = useState(0)
      const [pos, setPos] = useState(null)
      const anchorRef = useRef(null)
      const cardRef = useRef(null)
      const openTimer = useRef(0)
      const closeTimer = useRef(0)
      const pointer = useRef({ x: 0, y: 0, seen: false })

      useEffect(() => subscribe(() => force((v) => v + 1)), [])
      useEffect(() => () => {
        clearTimeout(openTimer.current)
        clearTimeout(closeTimer.current)
        // The store is shared: an instance that goes away (streaming
        // re-render, virtualized row) must not leave a preview behind for a
        // different row to inherit.
        if (ui.sent && ui.sent.path === path) emit({ sent: null })
      }, [path])

      // The open preview lives in the shared ui store, not in component state:
      // a streaming message re-renders (and may remount) this node, and a
      // local open flag would be thrown away, closing the card right after it
      // appeared. One global record also means only one preview is open.
      const view = ui.sent && ui.sent.path === path ? ui.sent : null
      const open = !!(view && view.open)
      // Non-interactive renders (the sending-queue preview) never own the card:
      // only one visible instance of a snapshot draws the portal.
      const showsCard = interactive === true && open
      const openNow = () => !!(ui.sent && ui.sent.path === path && ui.sent.open)
      const setSent = (patch) => {
        const base = ui.sent && ui.sent.path === path ? ui.sent : { path, raw }
        emit({ sent: { ...base, ...patch } })
      }

      const closeNow = () => {
        clearTimeout(openTimer.current)
        clearTimeout(closeTimer.current)
        openTimer.current = 0
        closeTimer.current = 0
        setPos(null)
        if (ui.sent && ui.sent.path === path) emit({ sent: null })
      }

      const openInSidebar = () => {
        if (typeof openFile !== 'function') return
        try { openFile(path) } catch { /* native chip handles its own failure UI */ }
        closeNow()
      }

      const load = () => {
        const seq = ((ui.sent && ui.sent.seq) || 0) + 1
        setPos(null)
        emit({ sent: { path, raw, seq, open: true, status: 'loading', text: '', chars: 0, error: '' } })
        const current = () => !!(ui.sent && ui.sent.path === path && ui.sent.seq === seq && ui.sent.open)
        ;(async () => {
          try {
            // Refreshing the directory is best-effort: the read route itself
            // validates the snapshot name and only ever reads inside saveDir,
            // so a stale or unavailable directory listing must not block the
            // hover preview.
            await refresh()
            if (!current()) return
            const d = await post('/api-clip-temp/read', { name: label })
            if (!current()) return
            setSent({ status: 'ok', text: d.text, chars: charsOf(d.text), error: '' })
          } catch (e) {
            if (!current()) return
            setSent({ status: 'error', text: '', chars: 0, error: e.message })
          }
        })()
      }

      // Hover is tracked by pointer position instead of enter/leave pairs:
      // a re-render, a scroll or a layout shift under the cursor fires a
      // synthetic pointerleave, which used to start the close timer while the
      // cursor was still on the mention. Geometry keeps the card open whenever
      // the cursor is over the mention or the card itself.
      const insideRects = (pad = 10) => {
        const p = pointer.current
        if (!p.seen) return false
        const hit = (el) => {
          if (!el || typeof el.getBoundingClientRect !== 'function') return false
          const r = el.getBoundingClientRect()
          return p.x >= r.left - pad && p.x <= r.right + pad && p.y >= r.top - pad && p.y <= r.bottom + pad
        }
        return hit(anchorRef.current) || hit(cardRef.current)
      }

      /**
       * Is the cursor still on the mention or the card? A re-render, a scroll
       * or a layout shift can deliver a synthetic pointerleave while the
       * cursor never moved, and closing on that is what made the preview flash
       * and vanish. Geometry from the last pointer position answers first; the
       * browser's own :hover state is the fallback when no move was observed.
       */
      const hovering = () => {
        if (insideRects()) return true
        const isHovered = (el) => {
          if (!el || typeof el.matches !== 'function') return false
          try { return el.matches(':hover') } catch { return false }
        }
        return isHovered(anchorRef.current) || isHovered(cardRef.current)
      }

      const cancelClose = () => {
        clearTimeout(closeTimer.current)
        closeTimer.current = 0
      }
      const rememberPointer = (e) => {
        if (typeof e.clientX !== 'number') return
        pointer.current = { x: e.clientX, y: e.clientY, seen: true }
      }
      const armOpen = (delay) => {
        cancelClose()
        if (openNow() || openTimer.current) return
        openTimer.current = setTimeout(() => { openTimer.current = 0; load() }, delay)
      }
      const armClose = () => {
        clearTimeout(openTimer.current)
        openTimer.current = 0
        if (!openNow() || closeTimer.current) return
        closeTimer.current = setTimeout(() => {
          closeTimer.current = 0
          // The pointer may have come back (or never really left): keep the
          // card instead of closing under the cursor.
          if (hovering()) return
          closeNow()
        }, 260)
      }

      useEffect(() => {
        const onMove = (e) => {
          // Nothing pending and nothing open: the anchor's own pointer events
          // start the preview, so ordinary mouse movement costs no layout work.
          if (!openNow() && !openTimer.current) return
          pointer.current = { x: e.clientX, y: e.clientY, seen: true }
          if (!openNow()) {
            if (insideRects()) cancelClose()
            return
          }
          if (hovering()) { cancelClose(); return }
          if (!closeTimer.current) armClose()
        }
        const onLeave = () => { pointer.current = { ...pointer.current, seen: false }; armClose() }
        document.addEventListener('pointermove', onMove, true)
        document.addEventListener('pointerleave', onLeave, true)
        return () => {
          document.removeEventListener('pointermove', onMove, true)
          document.removeEventListener('pointerleave', onLeave, true)
        }
      }, [])

      useEffect(() => {
        if (!open) return undefined
        const onDown = (e) => {
          if (anchorRef.current && anchorRef.current.contains(e.target)) return
          if (cardRef.current && cardRef.current.contains(e.target)) return
          closeNow()
        }
        const onKey = (e) => { if (e.key === 'Escape') closeNow() }
        document.addEventListener('pointerdown', onDown, true)
        window.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('pointerdown', onDown, true)
          window.removeEventListener('keydown', onKey)
        }
      }, [open])

      useLayoutEffect(() => {
        if (!open) return undefined
        const place = () => {
          const anchor = anchorRef.current
          const card = cardRef.current
          if (!anchor || !card) return
          if (anchor.closest('[inert], [hidden]') !== null) { closeNow(); return }
          const rect = anchor.getBoundingClientRect()
          const margin = 8
          const gap = 8
          const belowSpace = window.innerHeight - rect.bottom - gap - margin
          const aboveSpace = rect.top - gap - margin
          const below = belowSpace >= aboveSpace
          const maxHeight = Math.max(120, Math.min(360, below ? belowSpace : aboveSpace))
          const width = Math.max(220, Math.min(520, window.innerWidth - margin * 2))
          const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin))
          card.style.maxHeight = `${maxHeight}px`
          const height = Math.min(card.offsetHeight, maxHeight)
          const top = below ? rect.bottom + gap : Math.max(margin, rect.top - gap - height)
          setPos({ left, top, width, maxHeight })
        }
        place()
        window.addEventListener('scroll', place, true)
        window.addEventListener('resize', place)
        return () => {
          window.removeEventListener('scroll', place, true)
          window.removeEventListener('resize', place)
        }
      }, [open, view && view.status, view && view.text, view && view.error])

      const anchorProps = {
        ref: anchorRef,
        className: 'ct-sent-ref',
        tabIndex: 0,
        title: interactive ? `${raw} · 悬停预览，点击在侧边栏打开` : `${raw} · 悬停预览`,
        'aria-label': `临时文本 ${label}，悬停或聚焦预览`,
        'data-ct-sent-ref': SOURCE,
        onPointerEnter: (e) => {
          if (e.pointerType === 'touch') return
          rememberPointer(e)
          armOpen(450)
        },
        onPointerOver: (e) => {
          if (e.pointerType === 'touch') return
          rememberPointer(e)
          if (!openNow()) armOpen(450)
        },
        onPointerLeave: () => {
          // Leaving before the delay cancels the pending open. An open card is
          // only closed once the pointer is verifiably outside the mention and
          // the card, so a synthetic leave from a re-render keeps it open.
          clearTimeout(openTimer.current)
          openTimer.current = 0
          if (openNow() && !insideRects(0) && !hovering()) armClose()
        },
        onFocus: (e) => {
          try {
            if (!e.target.matches || e.target.matches(':focus-visible')) armOpen(0)
          } catch {
            armOpen(0)
          }
        },
        onBlur: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) armClose() },
        onKeyDown: (e) => { if (e.key === 'Escape') closeNow() },
      }
      const anchorChildren = [
        h('span', { key: 'prefix', className: 'ct-sent-at' }, '@'),
        h('span', { key: 'label' }, label),
      ]
      const anchor = interactive && typeof openFile === 'function'
        ? h('button', { type: 'button', ...contextMenuProps, ...anchorProps, className: `${anchorProps.className} ct-sent-button`, onClick: openInSidebar }, anchorChildren)
        : h('span', { ...contextMenuProps, ...anchorProps }, anchorChildren)

      let card = null
      if (showsCard) {
        let body
        let foot
        if (view.status === 'ok') {
          body = h('pre', { className: 'ct-sent-body' }, view.text)
          foot = '原样预览 · 内容来自临时 TXT'
        } else if (view.status === 'error') {
          body = h('div', { className: 'ct-sent-body ct-sent-placeholder' }, `无法读取这份临时文本：${view.error}`)
          foot = '文件可能已过期、被移除，或不在当前临时目录'
        } else {
          body = h('div', { className: 'ct-sent-body ct-sent-placeholder' }, '正在读取临时文本…')
          foot = '正在加载…'
        }
        const style = pos
          ? { left: `${pos.left}px`, top: `${pos.top}px`, width: `${pos.width}px`, maxHeight: `${pos.maxHeight}px`, visibility: 'visible' }
          : { left: '0px', top: '0px', width: '320px', maxHeight: '360px', visibility: 'hidden' }
        card = createPortal(h('div', {
          ref: cardRef,
          className: 'ct-sent-card',
          role: 'dialog',
          'aria-label': '临时文本预览',
          'data-ct-sent-preview': SOURCE,
          style,
          onPointerEnter: cancelClose,
        },
          h('div', { className: 'ct-sent-head' },
            h('span', { className: 'ct-sent-name', title: label }, label),
            view.status === 'ok' ? h('span', { className: 'ct-sent-count' }, `${view.chars} 字`) : null),
          body,
          h('div', { className: 'ct-sent-foot' }, foot)), document.body)
      }

      return h(React.Fragment, null, anchor, card)
    }

    // ---- reference source: serialize + chip click → editor ---------------------------
    const source = {
      trigger: '@',
      name: SOURCE,
      order: 100,
      showGroupTitle: false,
      async candidates() { return [] },
      onPick() { return undefined },
      openReference(_session, reference) {
        if (!reference || typeof reference.ref !== 'string') return false
        openEditor(reference.ref)
        return true
      },
      codec: {
        clipboardText: (ref) => ref,
        serialize: async (ref) => {
          // Pin first: once a sent message points at this TXT, maxKeep pruning
          // must not remove it. Failure blocks the send instead of silently
          // falling back to inline text or a dead path.
          const d = await post('/api-clip-temp/pin', { name: ref })
          if (typeof d.mention !== 'string' || !d.mention) throw new Error('临时文本固定失败：缺少文件提及')
          return d.mention
        },
      },
    }

    const name = 'dsh-clip-temp'
    const inject = ['slots', 'inputTriggers', 'sidebarRight']

    function apply(ctx) {
      const inputTriggers = ctx.get('inputTriggers')
      const sidebarRight = ctx.get('sidebarRight')
      if (inputTriggers && typeof inputTriggers.registerSource === 'function') {
        ctx.effect(() => inputTriggers.registerSource(source), 'clip-temp: reference source')
      }
      ctx.effect(() => {
        document.addEventListener('paste', handlePaste, true)
        document.addEventListener('keydown', handleKeyDown, true)
        const cleanStyle = () => {
          const style = document.getElementById('ct-style')
          if (style) style.remove()
        }
        return () => {
          document.removeEventListener('paste', handlePaste, true)
          document.removeEventListener('keydown', handleKeyDown, true)
          composers.clear()
          cleanStyle()
        }
      }, 'clip-temp: paste bridge')
      ctx.inject(['slots', 'sessions', 'conversation', 'uiConversation'], (scope) => {
        const { slots, sessions, conversation, uiConversation } = scope
        slots.inject('conversation.input.overlay', () => slots.register({
          name: 'conversation.input.overlay',
          id: 'dsh-clip-temp',
          order: 60,
          inject: (sessionId) => {
            let input
            try {
              const binding = sessions.binding(sessionId)
              input = binding === undefined ? undefined : conversation.input.for(binding.ctx)
            } catch { input = undefined }
            return { sessionId, input }
          },
        }, Anchor))
        scope.effect(() => uiConversation.userText.register(sentRule), 'clip-temp: sent reference rule')
        slots.inject('conversation.user.text.node', () => slots.register({
          name: 'conversation.user.text.node',
          key: SOURCE,
          priority: 100,
          inject: (sessionId) => ({
            sessionId,
            openFile: (file) => {
              if (!sidebarRight || typeof sidebarRight.openResource !== 'function') return
              sidebarRight.openResource(fileAddressFor(sessionId, file))
            },
          }),
        }, ClipReference))
      })
    }

    return { name, inject, apply }
  },
})
