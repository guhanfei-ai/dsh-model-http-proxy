/** Global network exceptions and named proxy cards, saved as one routing document. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { HostSuggestion, ProxyFace, ProxyFields } from './settings-io.js'
import { cloneProxyFields, isBackendReloadRequired, isSettingsConflict, rebaseRoutingFields, sameProxyFields } from './settings-io.js'
import { hostMatches, normalizeHostEntry } from '../hosts.js'
import { proxyConflicts, routingFieldsOf, selectProxy } from '../routes.js'
import type { ProxyEntry } from '../routes.js'
import { configProblem } from '../validate.js'
import { ValueField, HostField } from './fields.js'
import css from './card.module.css'

export type ModelProxyPageProps = PropsRuntime<'settings.section'> & { proxyFace?: ProxyFace }

/** A saved custom rule stays selectable after removal, including across cards. */
function keepSavedSuggestions(suggestions: HostSuggestion[], saved: Set<string>): HostSuggestion[] {
  const byHost = new Map(suggestions.map(option => [option.host, option]))
  for (const host of saved) {
    if (!byHost.has(host)) byHost.set(host, { host, providers: [], kind: 'saved' })
  }
  return [...byHost.values()].sort((a, b) => a.host.localeCompare(b.host))
}

function rememberSaved(fields: ProxyFields, saved: Set<string>): void {
  for (const entry of [...fields.proxies.flatMap(proxy => proxy.proxyHosts), ...fields.excludeHosts]) {
    const host = normalizeHostEntry(entry)
    if (host !== undefined) saved.add(host)
  }
}

/** A stable, document-local identity, unrelated to the card's display name or position. */
function newProxy(fields: ProxyFields): ProxyEntry {
  const label = (n: number): string => `代理${String(n).padStart(2, '0')}`
  let number = 1
  while (fields.proxies.some(entry => entry.name === label(number))) number++
  let id: string
  do { id = `proxy-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` }
  while (fields.proxies.some(entry => entry.id === id))
  return { id, name: label(number), enabled: true, proxy: '', proxyHosts: [] }
}

function CardGroup(props: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return <section className={css.cardGroup} aria-labelledby={props.id}>
    <header className={css.groupHeader}>
      <h2 id={props.id} className={css.groupTitle}>{props.title}</h2>
      {props.action}
    </header>
    {props.children}
  </section>
}

function DisclosureCard(props: {
  title: string
  summary: string
  issue: string | null
  panelId: string
  open: boolean
  locked?: boolean
  proxyId?: string
  onToggle: () => void
  children: ReactNode
}) {
  return <article className={css.disclosureCard} data-proxy-card={props.proxyId} aria-label={props.title}>
    <button type="button" className={css.summaryRow} aria-expanded={props.open} aria-controls={props.panelId}
      aria-labelledby={`${props.panelId}-label`} aria-describedby={`${props.panelId}-summary`} disabled={props.locked} onClick={props.onToggle}>
      <span className={css.summaryTitle} id={`${props.panelId}-label`}>{props.title}</span>
      <span className={css.summaryInfo} id={`${props.panelId}-summary`}>
        {props.summary}
        {props.issue ? <span className={css.summaryIssue}>{props.issue}</span> : null}
      </span>
      <svg className={css.summaryAction} aria-hidden="true" focusable="false" width="14" height="14" viewBox="0 0 16 16" fill="none">
        <path d="m6 3.5 4.5 4.5L6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
    <div className={css.cardContent} id={props.panelId} hidden={!props.open}>
      {props.open ? props.children : null}
    </div>
  </article>
}

const PREVIEW_LIMIT = 12

/** Only predict rule matches for known, concrete domains; never observe real traffic. */
function RoutePreview(props: { draft: ProxyFields; suggestions: HostSuggestion[]; dirty: boolean; blocked: string | null }) {
  const [showAll, setShowAll] = useState(false)
  if (props.blocked) return <p className={css.previewMessage} role="status">{props.blocked}</p>

  const domains = new Map<string, boolean>()
  for (const option of props.suggestions) {
    const host = normalizeHostEntry(option.host)
    if (host !== undefined && !host.startsWith('*.')) {
      const unverified = option.kind === 'configured' || option.kind === 'fallback'
      domains.set(host, (domains.get(host) ?? true) && unverified)
    }
  }
  for (const rule of [...props.draft.excludeHosts, ...props.draft.proxies.flatMap(entry => entry.proxyHosts)]) {
    const host = normalizeHostEntry(rule)
    if (host !== undefined && !host.startsWith('*.') && !domains.has(host)) domains.set(host, false)
  }
  const rows = [...domains].map(([host, unverified]) => {
    const direct = props.draft.excludeHosts.some(rule => hostMatches(host, rule))
    const card = direct ? undefined : selectProxy(host, props.draft)
    return { host, unverified, rank: card ? 0 : direct ? 1 : 2, route: card ? `→ ${card.name}` : direct ? '直连' : '默认网络' }
  }).sort((a, b) => a.rank - b.rank || a.host.localeCompare(b.host))

  return <div className={css.previewBody}>
    <p className={css.hint}>{props.dirty ? '按草稿预览，尚未生效。' : '按当前显示的规则预测，不是实测流量。'} 仅展示已识别的具体域名。</p>
    {rows.length > 0 ? <ul className={css.routeList}>
      {(showAll ? rows : rows.slice(0, PREVIEW_LIMIT)).map(row => <li className={css.routeRow} key={row.host}>
        <span className={css.routeHost}>{row.host}{row.unverified ? <small className={css.routeNote}>未验证地址</small> : null}</span>
        <span className={css.routeKind}>{row.route}</span>
      </li>)}
    </ul> : <p className={css.hint}>暂无可预览的具体域名。</p>}
    {rows.length > PREVIEW_LIMIT ? <button type="button" className={css.rowButton} onClick={() => { setShowAll(!showAll) }}>
      {showAll ? `只显示前 ${PREVIEW_LIMIT} 项` : `展开其余 ${rows.length - PREVIEW_LIMIT} 项`}
    </button> : null}
  </div>
}

export function ModelProxyPage(props: ModelProxyPageProps) {
  const face = props.proxyFace
  const [loaded, setLoaded] = useState<ProxyFields | null>(null)
  const [draft, setDraft] = useState<ProxyFields | null>(null)
  const [suggestions, setSuggestions] = useState<HostSuggestion[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [needsReload, setNeedsReload] = useState(false)
  const [conflictingFields, setConflictingFields] = useState<(keyof ProxyFields)[]>([])
  const [readAttempt, setReadAttempt] = useState(0)
  const [editingFields, setEditingFields] = useState<Set<string>>(() => new Set())
  const [editorEpoch, setEditorEpoch] = useState(0)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [directOpen, setDirectOpen] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [openCards, setOpenCards] = useState<Set<string>>(() => new Set())
  const [newCardId, setNewCardId] = useState<string | null>(null)
  const newCardName = useRef<HTMLInputElement>(null)
  const savedHosts = useRef(new Set<string>())
  const catalogRequest = useRef(0)
  const mounted = useRef(true)
  const editingHost = editingFields.size > 0

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; catalogRequest.current++ }
  }, [])

  useEffect(() => { newCardName.current?.focus() }, [newCardId])

  function setCardOpen(id: string, open: boolean): void {
    setOpenCards(previous => {
      const next = new Set(previous)
      if (open) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function markEditing(id: string, editing: boolean): void {
    setEditingFields(previous => {
      if (previous.has(id) === editing) return previous
      const next = new Set(previous)
      if (editing) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function resetEditors(): void {
    setEditorEpoch(epoch => epoch + 1)
    setEditingFields(new Set())
    setPendingDelete(null)
  }

  function enrich(snapshot: ProxyFields): void {
    if (!face) return
    const request = ++catalogRequest.current
    void face.refreshSuggestions(snapshot).then(rows => {
      if (mounted.current && catalogRequest.current === request) {
        setSuggestions(keepSavedSuggestions(rows, savedHosts.current))
      }
    }).catch(() => { /* The immediately rendered fallback candidates are labelled. */ })
  }

  useEffect(() => {
    let alive = true
    resetEditors()
    if (!face) return
    setError('')
    void face.read().then(snapshot => {
      if (!alive) return
      if (!snapshot) {
        setError('设置服务不可用：settings namespace 未注册或宿主连接缺失')
        return
      }
      const fields = routingFieldsOf(snapshot)
      setLoaded(cloneProxyFields(fields))
      setDraft(cloneProxyFields(fields))
      rememberSaved(fields, savedHosts.current)
      setSuggestions(keepSavedSuggestions(snapshot.suggestions, savedHosts.current))
      enrich(fields)
    }).catch(err => {
      if (alive) setError(String((err as Error)?.message ?? err))
    })
    return () => { alive = false; catalogRequest.current++ }
  }, [face, readAttempt])

  async function reread(): Promise<void> {
    if (!face || !draft || !loaded || saving || reloading) return
    setReloading(true)
    resetEditors()
    setError('')
    setNotice('')
    catalogRequest.current++
    try {
      const snapshot = await face.read()
      if (!mounted.current) return
      if (!snapshot) throw new Error('设置服务不可用，请稍后重试')
      const latest = routingFieldsOf(snapshot)
      const rebased = rebaseRoutingFields(loaded, draft, latest)
      rememberSaved(latest, savedHosts.current)
      setLoaded(cloneProxyFields(latest))
      setDraft(rebased.fields)
      setSuggestions(keepSavedSuggestions(snapshot.suggestions, savedHosts.current))
      setNeedsReload(false)
      setConflictingFields(rebased.conflicts)
      if (rebased.conflicts.length > 0) {
        setError('远端和本地草稿修改了相同字段；草稿已保留。确认覆盖前不会保存。')
      } else {
        setNotice('已读取最新设置；本地草稿已保留，未编辑的字段已更新。')
      }
      enrich(latest)
    } catch (err) {
      if (mounted.current) {
        setError(`重新读取失败：${String((err as Error)?.message ?? err)}；本地草稿未丢失。`)
        setNeedsReload(true)
      }
    } finally {
      if (mounted.current) setReloading(false)
    }
  }

  if (!face) return <p className={css.pageIntro}>M-H-Proxy 面板未注入。</p>
  if (draft === null || loaded === null) {
    return <div className={css.page}>
      <p className={css.pageIntro} role="status">{error || '正在读取设置…'}</p>
      {error ? <button type="button" className={css.save} onClick={() => { setReadAttempt(n => n + 1) }}>重试读取</button> : null}
    </div>
  }

  const dirty = !sameProxyFields(draft, loaded)
  const disabled = saving || reloading
  const problem = configProblem(draft)
  const conflicts = proxyConflicts(draft)
  const activeHosts = draft.proxies.filter(entry => entry.enabled).flatMap(entry => entry.proxyHosts)

  const directIssue = draft.excludeHosts.some(rule => normalizeHostEntry(rule) === undefined) ? '有无效域名' : null
  const previewBlocked = problem !== null ? '配置有误，暂不能预览。请先修正标记的设置。'
    : needsReload || conflictingFields.length > 0 ? '设置已在别处修改，请先重新读取或处理冲突。'
      : editingHost ? '请先确认或取消正在编辑的域名。'
        : pendingDelete !== null ? '请先确认或取消删除代理。' : null

  function change(next: ProxyFields): void {
    setDraft(next)
    setNotice('')
    if (!needsReload && conflictingFields.length === 0) setError('')
  }

  function editProxy(id: string, patch: Partial<ProxyEntry>): void {
    if (!draft) return
    change({ ...draft, proxies: draft.proxies.map(entry => entry.id === id ? { ...entry, ...patch } : entry) })
  }

  async function save(): Promise<void> {
    if (!face || !draft || needsReload || conflictingFields.length > 0 || disabled || editingHost || pendingDelete !== null) return
    const fields = cloneProxyFields(draft)
    fields.proxies = fields.proxies.map(entry => ({ ...entry, name: entry.name.trim(), proxy: entry.proxy.trim() }))
    const invalid = configProblem(fields)
    if (invalid !== null) { setError(invalid); return }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await face.save(fields)
      if (!mounted.current) return
      setLoaded(cloneProxyFields(fields))
      setDraft(cloneProxyFields(fields))
      const savedIds = new Set(fields.proxies.map(entry => entry.id))
      setOpenCards(previous => new Set([...previous].filter(id => savedIds.has(id))))
      rememberSaved(fields, savedHosts.current)
      setSuggestions(rows => keepSavedSuggestions(rows, savedHosts.current))
      setNotice('已保存')
    } catch (err) {
      if (!mounted.current) return
      if (isBackendReloadRequired(err)) {
        setNeedsReload(true)
        setError(String((err as Error).message))
      } else if (isSettingsConflict(err)) {
        setNeedsReload(true)
        setError('设置已在别处修改；点击「重新读取并保留草稿」后再保存，不会自动覆盖远端修改。')
      } else {
        setError(String((err as Error)?.message ?? err))
      }
    } finally {
      if (mounted.current) setSaving(false)
    }
  }

  const footerMessage = error || problem || (editingHost ? '请先确认或取消正在编辑的域名' : '')
    || (pendingDelete !== null ? '请先确认或取消删除代理' : '') || notice

  return <div className={css.page}>
    <header className={css.pageHeading}>
      <h1 className={css.pageTitle}>模型代理</h1>
      {dirty ? <p className={css.hint}>有未保存的修改</p> : null}
    </header>

    <CardGroup title="全局直连" id="model-proxy-direct-title">
      <DisclosureCard title="直连域名" summary={`${draft.excludeHosts.length} 条规则 · 优先于所有代理`} issue={directIssue}
        panelId="model-proxy-direct-editor" open={directOpen} locked={editingFields.has('global-direct')}
        onToggle={() => { setDirectOpen(!directOpen) }}>
        <HostField
          key={`direct-${editorEpoch}`}
          id="model-proxy-exclude"
          label="全局直连域名"
          hint="命中后使用本机默认网络，不关闭系统代理、VPN 或 TUN。"
          value={draft.excludeHosts}
          opposite={activeHosts}
          suggestions={suggestions}
          disabled={disabled}
          onEditingChange={editing => { markEditing('global-direct', editing) }}
          onChange={next => { change({ ...draft, excludeHosts: next }) }}
        />
      </DisclosureCard>
    </CardGroup>

    <CardGroup title="代理通道" id="model-proxy-cards" action={
      <button type="button" className={css.secondary} disabled={disabled || editingHost || pendingDelete !== null} onClick={() => {
        const entry = newProxy(draft)
        change({ ...draft, proxies: [...draft.proxies, entry] })
        setCardOpen(entry.id, true)
        setNewCardId(entry.id)
      }}>新增代理通道</button>
    }>
      <div className={css.proxyStack}>
        {draft.proxies.map((entry, index) => {
          const domId = `model-proxy-card-${index}`
          const cardName = entry.name.trim() || `未命名代理${index + 1}`
          const open = openCards.has(entry.id)
          const cardConflicts = conflicts.filter(conflict => conflict.proxyIds.includes(entry.id))
          const missingAddress = entry.enabled && !entry.proxy.trim()
          const issue = cardConflicts.length > 0 ? '域名规则冲突' : missingAddress ? '未填写代理地址'
            : configProblem({ proxies: [entry], excludeHosts: [] }) !== null ? '配置待修正' : null
          const state = missingAddress ? '待配置' : entry.enabled ? '已启用' : '已停用'
          const peers = open && entry.enabled ? draft.proxies.filter(other => other.enabled && other.id !== entry.id) : []
          const fieldConflicts = open ? cardConflicts.map(conflict => ({
            host: conflict.host,
            message: `此规则已配置到「${conflict.proxyIds.filter(id => id !== entry.id).map(id => draft.proxies.find(other => other.id === id)?.name || id).join(' / ')}」，请选择保留在哪个代理。`,
          })) : []
          return <DisclosureCard key={entry.id} proxyId={entry.id} title={cardName} summary={`${state} · ${entry.proxyHosts.length} 条域名规则`} issue={issue}
            panelId={`${domId}-editor`} open={open} locked={editingFields.has(`proxy:${entry.id}`) || pendingDelete === entry.id}
            onToggle={() => { setCardOpen(entry.id, !open) }}>
            <div className={css.proxyCardHead}>
              <label className={css.label} htmlFor={`${domId}-name`}>代理名称</label>
              <input id={`${domId}-name`} className={css.input} value={entry.name} placeholder="代理名称" maxLength={80} disabled={disabled}
                ref={newCardId === entry.id ? newCardName : null} onChange={event => { editProxy(entry.id, { name: event.target.value }) }} />
              <button type="button" role="switch" aria-checked={entry.enabled} aria-label={`启用 ${cardName}`} className={css.toggle} disabled={disabled}
                onClick={() => { editProxy(entry.id, { enabled: !entry.enabled }) }}>
                <span className={css.toggleTrack} aria-hidden="true"><span /></span>
                <span>{entry.enabled ? '已启用' : '已停用'}</span>
              </button>
            </div>
            <ValueField id={`${domId}-url`} label="代理地址" hint="支持 http、https、socks5、socks5h。"
              placeholder="http://127.0.0.1:7890" value={entry.proxy} disabled={disabled} onEdit={proxy => { editProxy(entry.id, { proxy }) }} />
            <HostField key={`${entry.id}-${editorEpoch}`} id={`${domId}-hosts`} label="代理域名" scopeLabel={cardName}
              hint="可填具体域名或 *.example.com；空列表不代理任何域名。"
              value={entry.proxyHosts} opposite={draft.excludeHosts} otherProxies={peers} conflicts={fieldConflicts}
              suggestions={suggestions} disabled={disabled} proxyRules
              onEditingChange={editing => { markEditing(`proxy:${entry.id}`, editing) }}
              onChange={proxyHosts => { editProxy(entry.id, { proxyHosts }) }} />
            <div className={css.cardFooter}>
              {pendingDelete === entry.id ? <div className={css.deleteConfirm} role="alertdialog" aria-labelledby={`${domId}-delete-title`} aria-describedby={`${domId}-delete-hint`}>
                <p id={`${domId}-delete-title`}>删除「{cardName}」？</p>
                <p id={`${domId}-delete-hint`} className={css.hint}>保存后才会移除该代理。</p>
                <div className={css.deleteActions}>
                  <button type="button" className={css.secondary} disabled={disabled} autoFocus onClick={() => { setPendingDelete(null) }}>取消删除</button>
                  <button type="button" className={css.dangerButton} disabled={disabled || editingHost} onClick={() => {
                    change({ ...draft, proxies: draft.proxies.filter(other => other.id !== entry.id) })
                    setPendingDelete(null)
                  }}>确认删除</button>
                </div>
              </div> : <button type="button" className={css.deleteButton} aria-label={`删除代理 ${cardName}`} disabled={disabled || editingHost || pendingDelete !== null}
                onClick={() => { setPendingDelete(entry.id) }}>删除代理</button>}
            </div>
          </DisclosureCard>
        })}
        {draft.proxies.length === 0 ? <p className={`${css.disclosureCard} ${css.emptyCards}`}>暂无代理通道。</p> : null}
      </div>
    </CardGroup>

    <CardGroup title="路由预览" id="model-proxy-preview-title">
      <DisclosureCard title="查看域名去向" summary={dirty ? '按未保存的草稿预测' : '按当前规则预测'} issue={problem !== null ? '配置有误，暂不能预览' : null}
        panelId="model-proxy-preview" open={previewOpen} onToggle={() => { setPreviewOpen(!previewOpen) }}>
        <RoutePreview draft={draft} suggestions={suggestions} dirty={dirty} blocked={previewBlocked} />
      </DisclosureCard>
    </CardGroup>

    <div className={css.footer}>
      <p className={`${css.status} ${error || problem ? css.statusFailed : ''}`} role="status">{footerMessage}</p>
      {needsReload ? <button type="button" className={css.secondary} disabled={disabled} onClick={() => { void reread() }}>重新读取并保留草稿</button> : null}
      {conflictingFields.length > 0 ? <button type="button" className={css.secondary} disabled={disabled} onClick={() => {
        setConflictingFields([])
        setError('')
        setNotice('已确认覆盖冲突字段；点击保存后才会写入。')
      }}>确认以草稿覆盖冲突字段</button> : null}
      <button type="button" className={css.secondary} disabled={disabled || (!dirty && !editingHost && pendingDelete === null)} onClick={() => {
        resetEditors()
        setDraft(cloneProxyFields(loaded))
        setConflictingFields([])
        setError(needsReload ? '请先重新读取最新设置后再保存。' : '')
        setNotice('已撤销未保存的修改。')
      }}>撤销修改</button>
      <button type="button" className={css.save} disabled={!dirty || disabled || needsReload || conflictingFields.length > 0 || editingHost || problem !== null || pendingDelete !== null}
        onClick={() => { void save() }}>{saving ? '保存中…' : '保存'}</button>
    </div>
  </div>
}
