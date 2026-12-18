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
    const { useState, useEffect, useRef } = React
    const h = React.createElement
    const SOURCE = 'clip-temp'

    const ui = {
      labels: {},
      threshold: 500,
      editor: null,
      toast: null,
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
        try {
          const d = await post('/api-clip-temp/list', {})
          const labels = {}
          if (d.labels && typeof d.labels === 'object') {
            for (const k of Object.keys(d.labels)) labels[k] = d.labels[k]
          } else if (Array.isArray(d.files)) {
            for (const f of d.files) labels[f.name] = f.label
          }
          emit({ labels, threshold: Number(d.threshold) || ui.threshold })
        } catch { /* Host may be restarting; try again later. */ }
        finally { refreshing = null }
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
        editPatch({ saving: false, dirty: false, savedAt, label, text: ui.editor.text })
      }).catch((e) => {
        if (!ui.editor || ui.editor.name !== name) return
        editPatch({ saving: false, saveError: e.message })
      })
    }

    // ---- long paste interception ------------------------------------------------
    const composers = new Map() // composer card element -> { input }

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
      const threshold = Number(ui.threshold) || 500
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
        const ta = taRef.current
        if (ta) { try { ta.focus({ preventScroll: true }) } catch { ta.focus() } }
        const onKey = (e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation()
          requestCloseEditor()
        }
        document.addEventListener('keydown', onKey, true)
        return () => { document.removeEventListener('keydown', onKey, true) }
      }, [open, ed && ed.name])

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

    function Anchor(props) {
      const { sessionId, input } = props
      const [, force] = useState(0)
      const anchorRef = useRef(null)
      useEffect(() => subscribe(() => force((v) => v + 1)), [])
      useEffect(() => {
        const state = input && input.state
        if (!state || typeof state.subscribe !== 'function') return undefined
        const off = state.subscribe(() => force((v) => v + 1))
        return typeof off === 'function' ? off : undefined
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
      const entries = []
      const seen = new Set()
      for (const occ of occOf(input)) {
        if (!occ || occ.source !== SOURCE || typeof occ.ref !== 'string' || seen.has(occ.ref)) continue
        seen.add(occ.ref)
        entries.push({ name: occ.ref, label: ui.labels[occ.ref] || occ.label || occ.ref })
      }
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
    const inject = ['slots', 'inputTriggers']

    function apply(ctx) {
      const inputTriggers = ctx.get('inputTriggers')
      if (inputTriggers && typeof inputTriggers.registerSource === 'function') {
        ctx.effect(() => inputTriggers.registerSource(source), 'clip-temp: reference source')
      }
      ctx.effect(() => {
        document.addEventListener('paste', handlePaste, true)
        const cleanStyle = () => {
          const style = document.getElementById('ct-style')
          if (style) style.remove()
        }
        return () => {
          document.removeEventListener('paste', handlePaste, true)
          composers.clear()
          cleanStyle()
        }
      }, 'clip-temp: paste bridge')
      ctx.inject(['slots', 'sessions', 'conversation'], (scope) => {
        const { slots, sessions, conversation } = scope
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
      })
    }

    return { name, inject, apply }
  },
})
