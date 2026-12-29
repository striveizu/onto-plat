import React, { useEffect, useRef, useState } from 'react'
import icons from './icons.js'
import { getRuleCategoryMeta, getRuleSourceMeta } from './rule-meta.js'

function Icon({ name, size = 'sm' }) {
  return <span className={`svg-icon ${size}`} aria-hidden="true">
    <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: icons[name] || '' }}/>
  </span>
}

function Chip({ tone = 'gray', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

const riskTone = {
  L0_READ_ONLY: ['brand', 'L0 只读'],
  L1_LOW_WRITE: ['blue', 'L1 低危'],
  L2_MEDIUM_SECURITY: ['orange', 'L2 中危'],
  L3_HIGH_FINANCIAL: ['red', 'L3 高危'],
}

const ACCEPTED_FILE_TYPES = '.txt,.md,.markdown,.pdf,.docx,.xlsx,.pptx,.csv,.json,.yaml,.yml,.xml,.html,.htm,.doc,.xls'

const STARTER_CHIPS = [
  ['📱 手机银行一句话办事', '我是零售手机银行的业务老师，想做一个「手机银行一句话办事」：客户说“下周去日本玩，带哪张卡划算，把能领的权益领了，再看贵宾厅剩几次”，系统要能听懂口语、自动算最优返现叠加、主动发现境外锁没开并一键办理。'],
  ['🏦 零贷信审智能体', '我是零售信贷风控老师，想构建「零贷信审智能体」：自动校验年龄+期限≤70岁红线、DTI/LTV 定义性指标与连三累六征信底线，触发拦截时给出降期限或加共借人的反事实建议。'],
  ['⚡ 产业储能链拓客', '我是对公授信与产业链拓客老师，想构建「产业储能链拓客」本体：穿透储能核心企业上下游与 2 跳担保圈风险传导，自动识别高潜力链属企业测算反向保理预授信并派发客户经理拓客任务。'],
  ['💳 信用卡年费减免', '我想构建一个信用卡年费与减免规则本体，能区分主卡和附属卡，处理白金卡多卡种消歧并核对次年刷卡减免门槛。'],
]

function formatFileSize(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function AttachmentStrip({ items, onRemove, previewId, onTogglePreview, compact = false }) {
  if (!items || !items.length) return null
  const active = items.find(a => a.id === previewId)
  return <div className="form-stack tight">
    <div className="home-attach-list">
      {items.map(att => (
        <div key={att.id} className={`home-attach-chip ${att.status === 'warning' ? 'warn' : ''} ${previewId === att.id ? 'active' : ''}`}>
          <button type="button" className="home-attach-main" title="点击预览已解析文本"
            onClick={() => onTogglePreview && onTogglePreview(previewId === att.id ? '' : att.id)}>
            <span className="home-attach-ext">{(att.ext || 'DOC').toUpperCase()}</span>
            <span className="home-attach-name">{att.filename}</span>
            <span className="home-attach-meta">
              {formatFileSize(att.size)}{att.chunkCount ? ` · ${att.chunkCount}切片` : ''}
            </span>
          </button>
          {onRemove && <button type="button" className="home-attach-del" title="移除附件" onClick={() => onRemove(att.id)}>
            <Icon name="close" size="xs"/>
          </button>}
        </div>
      ))}
    </div>
    {active && <div className="home-attach-preview">
      <div className="between">
        <strong><Icon name="fileText" size="xs"/> {active.filename}（共 {active.charCount || 0} 字 · {active.chunkCount || 0} 个切片）</strong>
        <button type="button" className="btn-link" onClick={() => onTogglePreview('')}>收起预览</button>
      </div>
      {active.notice && <div className="home-attach-notice">⚠ {active.notice}</div>}
      <div className="home-attach-snippet">{active.preview || '未提取到正文内容'}</div>
    </div>}
    {!compact && items.length > 0 && <div className="muted-sm">点击附件标签可预览解析摘录；发送时将与上方文字描述自动融合建模。</div>}
  </div>
}

export function HomeCopilot({
  api,
  busy,
  agentReady,
  initialTemplate = null,
  onConsumeInitialTemplate,
  onProjectCreated,
  work,
}) {
  const [blueprint, setBlueprint] = useState(null)
  const [projectName, setProjectName] = useState('')
  const [syncDict, setSyncDict] = useState(true)
  const [previewTab, setPreviewTab] = useState('entities')
  const [input, setInput] = useState('')
  const [messages, setMessages] = useState([])
  const [suggestions, setSuggestions] = useState([])
  const [pendingAttachments, setPendingAttachments] = useState([])
  const [previewAttId, setPreviewAttId] = useState('')
  const [bpPreviewDocId, setBpPreviewDocId] = useState('')
  const [dragActive, setDragActive] = useState(false)
  const fileInputRef = useRef(null)

  // Support launching directly from 平台视图「去首页对话精修」
  useEffect(() => {
    if (!initialTemplate) return
    setBlueprint(initialTemplate.blueprint)
    setProjectName(initialTemplate.name || '')
    setPreviewTab('entities')
    setPendingAttachments([])
    setMessages([
      { role: 'user', text: initialTemplate.samplePrompt || `请为我构建「${initialTemplate.name}」本体蓝图` },
      {
        role: 'assistant',
        text: `已为您载入「${initialTemplate.name}」本体蓝图（${initialTemplate.blueprint?.entities?.length || 0} 个事实对象、${(initialTemplate.blueprint?.rules?.length || 0) + (initialTemplate.blueprint?.axioms?.length || 0)} 条规则公理、${initialTemplate.blueprint?.actionContracts?.length || 0} 个受控动作）。\n\n您可以直接用文字描述继续增删对象/规则，或上传制度与业务需求文档附件进行融合精修，满意后点击右侧「一键生成本体项目并进入工作台」。`,
      },
    ])
    setSuggestions([
      '增加一条「大额消费满5000享12期分期免息」的业务规则',
      '补充一条口语同义词：「换汇/买日元」映射到购汇服务',
      '再增加一个「机场接送机服务」实体并关联到生活场景',
    ])
    onConsumeInitialTemplate && onConsumeInitialTemplate()
  }, [initialTemplate])

  function resetSession() {
    setBlueprint(null)
    setProjectName('')
    setMessages([])
    setSuggestions([])
    setInput('')
    setPendingAttachments([])
    setPreviewAttId('')
    setBpPreviewDocId('')
  }

  function handleFiles(fileList) {
    const picked = Array.from(fileList || [])
    if (!picked.length) return
    const remain = Math.max(0, 5 - pendingAttachments.length)
    const batch = picked.slice(0, remain)
    if (!batch.length) return
    void work(`正在解析 ${batch.length} 份文档附件`, async () => {
      const form = new FormData()
      batch.forEach(f => form.append('files', f))
      const res = await api('/copilot/parse-attachment', form, 'POST')
      const parsed = res.attachments || []
      setPendingAttachments(prev => [...prev, ...parsed].slice(0, 5))
    })
  }

  function removePending(id) {
    setPendingAttachments(prev => prev.filter(a => a.id !== id))
    if (previewAttId === id) setPreviewAttId('')
  }

  function onDropFiles(e) {
    e.preventDefault()
    e.stopPropagation()
    setDragActive(false)
    if (busy) return
    if (e.dataTransfer?.files?.length) {
      handleFiles(e.dataTransfer.files)
    }
  }

  function send(text) {
    const content = (text ?? input).trim()
    const attached = pendingAttachments
    if (!content && attached.length === 0) return
    setInput('')
    setPendingAttachments([])
    setPreviewAttId('')

    const userMsg = {
      role: 'user',
      text: content || `请结合上传的 ${attached.length} 份文档附件构建本体蓝图。`,
      attachments: attached.map(a => ({ id: a.id, filename: a.filename, ext: a.ext, size: a.size, chunkCount: a.chunkCount })),
    }
    const nextHistory = [...messages, userMsg]
    setMessages(nextHistory)
    const statusLabel = attached.length > 0
      ? `正在融合文字描述与 ${attached.length} 份文档附件生成本体蓝图`
      : '正在解析业务描述并生成本体蓝图'
    void work(statusLabel, async () => {
      const reply = await api('/copilot/chat', {
        message: content,
        attachments: attached,
        history: nextHistory.map(m => ({ role: m.role, text: m.text })),
        blueprint: blueprint || {},
      })
      setMessages(prev => [...prev, { role: 'assistant', text: reply.reply, model: reply.model }])
      if (reply.blueprint?.entities?.length) {
        setBlueprint(reply.blueprint)
        if (!projectName && reply.blueprint.name) setProjectName(reply.blueprint.name)
      }
      if (reply.suggestedReplies?.length) setSuggestions(reply.suggestedReplies)
    })
  }

  function createProject() {
    if (!blueprint?.entities?.length) return
    const userPromptSummary = messages
      .filter(m => m.role === 'user')
      .map(m => m.text)
      .join('\n')
      .slice(0, 1800)
    void work('正在创建本体建模项目并写入文档溯源与统一语义', async () => {
      const created = await api('/copilot/create-project', {
        name: projectName.trim() || blueprint.name || '自定义业务本体',
        blueprint,
        attachments: blueprint.attachments || [],
        docChunks: blueprint.docChunks || [],
        requirementSummary: blueprint.requirement || userPromptSummary,
        syncDictionary: syncDict,
      })
      onProjectCreated(created)
    })
  }

  const entities = blueprint?.entities || []
  const relations = blueprint?.relations || []
  const terms = blueprint?.terms || []
  const rules = blueprint?.rules || []
  const axioms = blueprint?.axioms || []
  const intents = blueprint?.intents || []
  const actions = blueprint?.actionContracts || []
  const bpAttachments = blueprint?.attachments || []
  const bpDocChunks = blueprint?.docChunks || []
  const started = messages.length > 0 || Boolean(blueprint)
  const canSend = !busy && (Boolean(input.trim()) || pendingAttachments.length > 0)

  const hiddenFileInput = (
    <input
      ref={fileInputRef}
      type="file"
      multiple
      accept={ACCEPTED_FILE_TYPES}
      style={{ display: 'none' }}
      onChange={e => {
        if (e.target.files?.length) handleFiles(e.target.files)
        e.target.value = ''
      }}
    />
  )

  // Ultra-clean centered "Text + Document Attachments Ontology Builder" landing view
  if (!started) {
    return <div className="page-scroll home-minimal-wrap">
      {hiddenFileInput}
      <div className="home-hero-center">
        <div className="home-hero-badge">
          <Icon name="spark" size="xs"/>
          <span>一句话构建本体 · 文字描述 + 文档附件融合 · {agentReady ? '智能体引擎在线' : '规则蓝图模式'}</span>
        </div>
        <h1 className="home-hero-title">文字描述结合文档附件，即刻构建本体</h1>
        <p className="home-hero-sub">
          无需懂图数据库或建模语法，直接输入业务场景与合规红线，或上传/拖入制度文件、需求书与产品表，自动融合提炼事实对象、事理规则与行动守卫。
        </p>

        <form
          className={`home-composer card ${dragActive ? 'drag-active' : ''}`}
          onSubmit={e => { e.preventDefault(); send() }}
          onDragOver={e => { e.preventDefault(); setDragActive(true) }}
          onDragLeave={e => { e.preventDefault(); if (!e.currentTarget.contains(e.relatedTarget)) setDragActive(false) }}
          onDrop={onDropFiles}
        >
          {dragActive && <div className="home-drop-overlay">松开鼠标即可上传并解析文档附件（PDF / Word / Excel / MD / TXT）</div>}
          {pendingAttachments.length > 0 && (
            <div className="home-composer-attaches">
              <AttachmentStrip
                items={pendingAttachments}
                onRemove={removePending}
                previewId={previewAttId}
                onTogglePreview={setPreviewAttId}
              />
            </div>
          )}
          <textarea
            className="home-composer-input"
            rows="4"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (canSend) send()
              }
            }}
            placeholder="输入业务描述（例如：基于上传的信贷制度，构建零贷信审本体，重点抽取年龄+期限≤70岁红线与 DTI/LTV 校验规则），或直接上传/拖拽文档附件到此处…"
            disabled={!!busy}
          />
          <div className="home-composer-foot between wrap">
            <div className="row wrap">
              <button
                type="button"
                className="btn btn-sm home-upload-btn"
                disabled={!!busy || pendingAttachments.length >= 5}
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon name="paperclip" size="xs"/>
                上传文档附件{pendingAttachments.length > 0 ? ` (${pendingAttachments.length}/5)` : ''}
              </button>
              <span className="muted-sm">支持 PDF / Word / Excel / PPT / MD / TXT · 可拖拽</span>
            </div>
            <button type="submit" className="btn btn-brand" disabled={!canSend}>
              <Icon name="spark" size="xs"/>生成本体蓝图
            </button>
          </div>
        </form>

        <div className="home-starter-row">
          <span className="muted-sm">试试一句话：</span>
          {STARTER_CHIPS.map(([label, prompt]) => (
            <button key={label} type="button" className="home-starter-chip" disabled={!!busy}
              onClick={() => send(prompt)}>
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  }

  // Active conversational refinement + live blueprint preview
  return <div className="page-scroll">
    {hiddenFileInput}
    <div className="container">
      <section className="grid-12">
        <section className="card span-7 copilot-chat-card">
          <div className="card-head">
            <h2 className="card-title"><Icon name="spark"/>一句话构建本体 · 文字 + 文档融合</h2>
            <div className="row">
              <Chip tone={agentReady ? 'brand' : 'gray'}>{agentReady ? '引擎在线' : '蓝图模式'}</Chip>
              <button type="button" className="btn btn-sm" disabled={!!busy} onClick={resetSession}>重新开始</button>
            </div>
          </div>
          <div className="card-body form-stack">
            <div className="copilot-log form-stack" role="log" aria-label="本体构建对话记录">
              {messages.map((msg, idx) => <div key={idx} className={`copilot-msg ${msg.role}`}>
                <div className="between">
                  <strong>{msg.role === 'user' ? '业务老师' : '本体构建助手'}</strong>
                  {msg.model && <span className="muted-sm">{msg.model}</span>}
                </div>
                {msg.attachments?.length > 0 && (
                  <div className="msg-attach-row">
                    {msg.attachments.map(a => (
                      <span key={a.id} className="msg-attach-pill">
                        <Icon name="fileText" size="xs"/>
                        {a.filename}
                        <span className="muted-sm">({(a.ext || 'DOC').toUpperCase()}{a.chunkCount ? ` · ${a.chunkCount}切片` : ''})</span>
                      </span>
                    ))}
                  </div>
                )}
                <p>{msg.text}</p>
              </div>)}
            </div>
            {suggestions.length > 0 && <div className="row wrap">
              {suggestions.map((item, idx) => <button key={idx} type="button" className="btn btn-sm" disabled={!!busy}
                onClick={() => send(item)}>💬 {item.length > 34 ? item.slice(0, 34) + '…' : item}</button>)}
            </div>}
            <form
              className={`form-stack tight copilot-followup-box ${dragActive ? 'drag-active' : ''}`}
              onSubmit={e => { e.preventDefault(); send() }}
              onDragOver={e => { e.preventDefault(); setDragActive(true) }}
              onDragLeave={e => { e.preventDefault(); if (!e.currentTarget.contains(e.relatedTarget)) setDragActive(false) }}
              onDrop={onDropFiles}
            >
              {pendingAttachments.length > 0 && (
                <AttachmentStrip
                  items={pendingAttachments}
                  onRemove={removePending}
                  previewId={previewAttId}
                  onTogglePreview={setPreviewAttId}
                  compact
                />
              )}
              <textarea className="textarea" rows="3" value={input} onChange={e => setInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    if (canSend) send()
                  }
                }}
                placeholder="继续用文字精修对象/规则，或点击左下角追加上传制度与业务文档（支持拖拽）…"
                disabled={!!busy}/>
              <div className="between wrap">
                <div className="row wrap">
                  <button
                    type="button"
                    className="btn btn-sm home-upload-btn"
                    disabled={!!busy || pendingAttachments.length >= 5}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Icon name="paperclip" size="xs"/>
                    追加文档{pendingAttachments.length > 0 ? ` (${pendingAttachments.length}/5)` : ''}
                  </button>
                  <span className="muted-sm">Enter 发送 · Shift + Enter 换行</span>
                </div>
                <button type="submit" className="btn btn-brand" disabled={!canSend}>发送精修</button>
              </div>
            </form>
          </div>
        </section>

        <section className="card span-5">
          <div className="card-head">
            <h2 className="card-title"><Icon name="layers"/>实时本体蓝图预览</h2>
            <Chip tone={entities.length ? 'brand' : 'gray'}>{entities.length ? `${entities.length} 对象 · ${relations.length} 关系` : '待生成'}</Chip>
          </div>
          <div className="card-body form-stack">
            {!blueprint ? <div className="muted empty-state">正在解析需求生成本体蓝图…</div> : <>
              <label className="field"><span className="muted-sm">本体名称</span>
                <input className="input" value={projectName} onChange={e => setProjectName(e.target.value)} placeholder="输入本体名称"/></label>

              {bpAttachments.length > 0 && (
                <div className="bp-doc-strip form-stack tight">
                  <div className="between">
                    <span className="muted-sm"><strong>📎 已融合文档附件（{bpAttachments.length} 份 · {bpDocChunks.length} 条溯源切片）</strong></span>
                  </div>
                  <AttachmentStrip
                    items={bpAttachments}
                    previewId={bpPreviewDocId}
                    onTogglePreview={setBpPreviewDocId}
                    compact
                  />
                </div>
              )}

              <div className="seg wrap">
                {[
                  ['entities', `事实对象 (${entities.length})`],
                  ['relations', `关系 (${relations.length})`],
                  ['rules', `事理规则 (${rules.length + axioms.length})`],
                  ['terms', `语义词条 (${terms.length})`],
                  ['biz', `行动 (${intents.length + actions.length})`],
                ].map(([id, label]) => <button key={id} type="button" className={`seg-btn ${previewTab === id ? 'active' : ''}`}
                  onClick={() => setPreviewTab(id)}>{label}</button>)}
              </div>

              <div className="blueprint-scroll form-stack tight">
                {previewTab === 'entities' && entities.map(e => <div key={e.id} className="block form-stack tight">
                  <div className="between wrap">
                    <strong>{e.name} <span className="mono muted-sm">{e.code}</span></strong>
                    <div className="row"><Chip tone="indigo">PK: {e.primaryKey}</Chip>{e.securityLevel && <Chip tone={e.securityLevel === 'L3' ? 'orange' : 'gray'}>{e.securityLevel}</Chip>}</div>
                  </div>
                  <div className="muted-sm">基础属性：{(e.properties || []).join('、')}</div>
                </div>)}

                {previewTab === 'relations' && relations.map(r => {
                  const src = entities.find(x => x.id === r.sourceId)?.name || r.sourceId
                  const tgt = entities.find(x => x.id === r.targetId)?.name || r.targetId
                  const highlight = ['STACKABLE_WITH', 'MUTUALLY_EXCLUSIVE_WITH', 'REQUIRES_CHECK'].includes(r.code)
                  return <div key={r.id} className="block form-stack tight">
                    <div className="between wrap">
                      <strong>{r.name} <span className="mono muted-sm">{r.code}</span></strong>
                      <Chip tone={highlight ? 'orange' : 'blue'}>{r.cardinality}</Chip>
                    </div>
                    <div className="muted-sm">{src} → {tgt}{r.properties?.length ? ` · ${r.properties.join('、')}` : ''}</div>
                  </div>
                })}

                {previewTab === 'terms' && (terms.length ? terms.map(t => <div key={t.term} className="block form-stack tight">
                  <div className="between wrap">
                    <strong>{t.term}</strong>
                    <div className="row">
                      {t.sourceDoc && <Chip tone="indigo">📎 源自文档</Chip>}
                      <Chip tone={t.kind === 'ambiguous' ? 'orange' : 'brand'}>{{ alias: '同义词', related: '近义词', ambiguous: '歧义词', term: '术语' }[t.kind] || t.kind}</Chip>
                    </div>
                  </div>
                  <div className="muted-sm">映射目标：{(t.targets || []).join('、')}</div>
                  {t.context && <div className="muted-sm">{t.context}</div>}
                </div>) : <p className="muted">暂无词条</p>)}

                {previewTab === 'rules' && <>
                  {axioms.map(ax => {
                    const cMeta = getRuleCategoryMeta(ax)
                    const sMeta = getRuleSourceMeta(ax)
                    return <div key={ax.axiomId} className="block form-stack tight">
                      <div className="between wrap">
                        <strong>{ax.name}</strong>
                        <div className="row wrap">
                          <Chip tone={cMeta.tone}>{cMeta.icon} {cMeta.label}</Chip>
                          <Chip tone={sMeta.tone}>{sMeta.icon} {sMeta.short}</Chip>
                          <Chip tone="violet">{ax.engine}</Chip>
                        </div>
                      </div>
                      <div className="mono muted-sm">{ax.expression}</div>
                      <div className="muted-sm">{ax.summary}</div>
                    </div>
                  })}
                  {rules.map(rule => {
                    const cMeta = getRuleCategoryMeta(rule)
                    const sMeta = getRuleSourceMeta(rule)
                    return <div key={rule.id} className="block form-stack tight">
                      <div className="between wrap">
                        <strong>{rule.name}</strong>
                        <div className="row wrap">
                          <Chip tone={cMeta.tone}>{cMeta.icon} {cMeta.label}</Chip>
                          <Chip tone={sMeta.tone}>{sMeta.icon} {rule.sourceDoc ? `需求书 · ${rule.sourceDoc}` : sMeta.short}</Chip>
                          <Chip tone="gray">{rule.id}</Chip>
                        </div>
                      </div>
                      <div className="muted-sm">范围：{rule.scope} · 条件：{rule.condition}</div>
                      <div className="muted-sm">结果：{rule.outcome}</div>
                    </div>
                  })}
                </>}

                {previewTab === 'biz' && <>
                  {intents.length > 0 && <div className="muted-sm"><strong>原子意图（{intents.length}）</strong></div>}
                  {intents.map(i => <div key={i.intentId} className="block form-stack tight">
                    <div className="between wrap"><strong>{i.name}</strong><Chip tone="blue">{i.domain}</Chip></div>
                    <div className="mono muted-sm">{i.intentId} → {(i.boundActions || []).join(', ')}</div>
                  </div>)}
                  {actions.length > 0 && <div className="muted-sm"><strong>分级受控动作（{actions.length}）</strong></div>}
                  {actions.map(c => {
                    const [tone, label] = riskTone[c.riskLevel] || ['gray', c.riskLevel]
                    return <div key={c.actionId} className="block form-stack tight">
                      <div className="between wrap"><strong>{c.displayName}</strong><Chip tone={tone}>{label}</Chip></div>
                      <div className="muted-sm">Pre-Hooks：{(c.harnessPreHooks || []).join(' · ')}</div>
                    </div>
                  })}
                </>}
              </div>

              <label className="row muted-sm">
                <input type="checkbox" checked={syncDict} onChange={e => setSyncDict(e.target.checked)}/>
                同步同义/歧义词至平台「统一语义」
              </label>
              <button type="button" className="btn btn-lg btn-brand" disabled={!!busy} onClick={createProject}>
                <Icon name="rocket" size="sm"/>一键生成本体项目并进入工作台 →
              </button>
            </>}
          </div>
        </section>
      </section>
    </div>
  </div>
}
