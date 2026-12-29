import React, { useState } from 'react'
import icons from './icons.js'
import {
  RULE_CATEGORIES,
  RULE_SOURCES,
  inferRuleCategory,
  getRuleCategoryMeta,
  inferRuleSource,
  getRuleSourceMeta,
} from './rule-meta.js'

function Icon({ name, size = 'sm' }) {
  return <span className={`svg-icon ${size}`} aria-hidden="true">
    <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: icons[name] || '' }}/>
  </span>
}

function Chip({ tone = 'gray', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

const riskBadge = {
  L0_READ_ONLY: ['brand', 'L0 只读 · 自动执行'],
  L1_LOW_WRITE: ['blue', 'L1 低危 · 一键确认'],
  L2_MEDIUM_SECURITY: ['orange', 'L2 中危 · 指纹/短信验签'],
  L3_HIGH_FINANCIAL: ['red', 'L3 高危 · 原生交易页跳转'],
}

export function RulesAxiomsEditor({
  project,
  commonRules = [],
  market = { kbLibraries: [] },
  api = null,
  readOnly,
  busy,
  onSaveRules,
}) {
  const cards = project.draft?.cards || []
  const [axioms, setAxioms] = useState(project.draft?.axioms || [])
  const [rules, setRules] = useState(project.draft?.rules || [])
  const [dirty, setDirty] = useState(false)
  const [catFilter, setCatFilter] = useState('all')
  const [srcFilter, setSrcFilter] = useState('all')
  const [form, setForm] = useState({
    name: '', scope: '', condition: '', outcome: '',
    ruleCategory: 'constraint', ruleSource: 'requirement_doc', sourceDetail: '',
  })
  const [adding, setAdding] = useState(false)
  const [pickingEa, setPickingEa] = useState(false)
  const [pickingKb, setPickingKb] = useState(false)
  const kbLibraries = market?.kbLibraries || []
  const [selectedKbId, setSelectedKbId] = useState(kbLibraries[0]?.id || 'kb-retail-credit-policy')
  const [kbQuery, setKbQuery] = useState('')
  const [kbLoading, setKbLoading] = useState(false)
  const [kbError, setKbError] = useState('')
  const [kbResult, setKbResult] = useState(null)

  const allCombined = [...axioms, ...rules]
  const catCounts = RULE_CATEGORIES.reduce((acc, c) => {
    acc[c.id] = allCombined.filter(item => inferRuleCategory(item) === c.id).length
    return acc
  }, {})
  const srcCounts = RULE_SOURCES.reduce((acc, s) => {
    acc[s.id] = allCombined.filter(item => inferRuleSource(item) === s.id).length
    return acc
  }, {})

  const matchesFilter = item => (
    (catFilter === 'all' || inferRuleCategory(item) === catFilter)
    && (srcFilter === 'all' || inferRuleSource(item) === srcFilter)
  )
  const visibleAxioms = axioms.filter(matchesFilter)
  const visibleRules = rules.filter(matchesFilter)

  function mountCommonRule(cr) {
    if (rules.some(r => r.id === cr.ruleId)) return
    const cat = inferRuleCategory(cr)
    const prefix = cr.ruleKind === 'definitional' ? '[EA 定义性规则]' : (cr.hardConstraint ? '[EA 硬红线]' : '[EA 通用规则]')
    setRules([...rules, {
      id: cr.ruleId,
      name: `${prefix} ${cr.name}`,
      ruleCategory: cat,
      ruleSource: 'ea_standard',
      sourceDetail: `EA 领域通用规则库${cr.eaId ? ' · ' + cr.eaId : ''}`,
      scope: `${cr.domain || '全行通用'}${cr.targetConcept ? ' · ' + cr.targetConcept : ''}`,
      condition: cr.expression,
      outcome: cr.description,
      eaId: cr.eaId || '',
      ruleKind: cr.ruleKind,
      hardConstraint: !!cr.hardConstraint,
      sourceChunkIds: [],
    }])
    setDirty(true)
  }

  async function runKbExtract() {
    if (!api) return
    const chosen = kbLibraries.find(k => k.id === selectedKbId) || kbLibraries[0]
    setKbLoading(true)
    setKbError('')
    try {
      const res = await api(`/projects/${project.id}/extract-kb-rules`, {
        kbId: chosen?.id || selectedKbId,
        kbName: chosen?.name || '',
        query: kbQuery.trim(),
      }, 'POST')
      setKbResult(res)
    } catch (e) {
      setKbError(e.message || '知识库规则抽取失败')
    } finally {
      setKbLoading(false)
    }
  }

  function adoptKbRule(cand) {
    if (rules.some(r => r.id === cand.id || r.name === cand.name)) return
    const { alreadyMounted, ...clean } = cand
    setRules(prev => [...prev, { ...clean, ruleSource: 'knowledge_base' }])
    setDirty(true)
  }

  function adoptAllKbRules() {
    if (!kbResult?.candidates?.length) return
    const existingIds = new Set(rules.map(r => r.id))
    const existingNames = new Set(rules.map(r => r.name))
    const toAdd = kbResult.candidates
      .filter(c => !existingIds.has(c.id) && !existingNames.has(c.name))
      .map(({ alreadyMounted, ...clean }) => ({ ...clean, ruleSource: 'knowledge_base' }))
    if (!toAdd.length) return
    setRules(prev => [...prev, ...toAdd])
    setDirty(true)
  }

  function updateRuleField(id, patch) {
    setRules(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)))
    setDirty(true)
  }

  function updateAxiomField(axiomId, patch) {
    setAxioms(prev => prev.map(a => (a.axiomId === axiomId ? { ...a, ...patch } : a)))
    setDirty(true)
  }

  function addRule(event) {
    event.preventDefault()
    if (!form.name.trim()) return
    const srcMeta = RULE_SOURCES.find(s => s.id === form.ruleSource) || RULE_SOURCES[0]
    const next = [...rules, {
      id: `RULE_${rules.length + 1}_${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
      name: form.name.trim(),
      ruleCategory: form.ruleCategory || 'constraint',
      ruleSource: form.ruleSource || 'requirement_doc',
      sourceDetail: form.sourceDetail.trim() || srcMeta.label,
      hardConstraint: form.ruleCategory === 'constraint',
      scope: form.scope.trim() || '全部适用场景',
      condition: form.condition.trim() || '满足业务前置条件',
      outcome: form.outcome.trim() || '按规则执行',
      sourceChunkIds: [],
    }]
    setRules(next)
    setDirty(true)
    setForm({ name: '', scope: '', condition: '', outcome: '', ruleCategory: 'constraint', ruleSource: 'requirement_doc', sourceDetail: '' })
    setAdding(false)
  }

  function removeRule(id) {
    setRules(rules.filter(r => r.id !== id))
    setDirty(true)
  }

  function save() {
    void onSaveRules({ rules, axioms }).then(() => setDirty(false))
  }

  return <div className="form-stack">
    {/* Rule Taxonomy & Dual-Source Filter Bar */}
    <section className="card">
      <div className="card-body form-stack tight" style={{ padding: '10px 14px' }}>
        <div className="between wrap">
          <div className="row wrap">
            <span className="muted-sm"><strong>规则分类：</strong></span>
            <button type="button" className={`pill-btn ${catFilter === 'all' ? 'active' : ''}`} onClick={() => setCatFilter('all')}>
              全部 ({allCombined.length})
            </button>
            {RULE_CATEGORIES.map(c => (
              <button key={c.id} type="button" title={c.desc}
                className={`pill-btn ${catFilter === c.id ? 'active' : ''}`}
                onClick={() => setCatFilter(c.id)}>
                {c.icon} {c.label} ({catCounts[c.id] || 0})
              </button>
            ))}
          </div>
        </div>
        <div className="between wrap">
          <div className="row wrap">
            <span className="muted-sm"><strong>规则来源：</strong></span>
            <button type="button" className={`pill-btn ${srcFilter === 'all' ? 'active' : ''}`} onClick={() => setSrcFilter('all')}>
              全部来源 ({allCombined.length})
            </button>
            {RULE_SOURCES.map(s => (
              <button key={s.id} type="button" title={s.desc}
                className={`pill-btn ${srcFilter === s.id ? 'active' : ''}`}
                onClick={() => setSrcFilter(s.id)}>
                {s.icon} {s.label} ({srcCounts[s.id] || 0})
              </button>
            ))}
          </div>
          {dirty && <button type="button" className="btn btn-sm btn-brand" disabled={!!busy || readOnly} onClick={save}>保存规则分类与修改</button>}
        </div>
      </div>
    </section>

    {axioms.length > 0 && <section className="card">
      <div className="card-head">
        <h2 className="card-title"><Icon name="shield"/>确定性公理与公式 ({visibleAxioms.length}/{axioms.length})</h2>
        <Chip tone="violet">严禁大模型估算 · 毫秒级确定性求解</Chip>
      </div>
      <div className="card-body form-stack tight">
        {visibleAxioms.length ? visibleAxioms.map(ax => {
          const catMeta = getRuleCategoryMeta(ax)
          const srcMeta = getRuleSourceMeta(ax)
          return <div key={ax.axiomId} className="block form-stack tight">
            <div className="between wrap">
              <div className="row wrap">
                <Chip tone={catMeta.tone}>{catMeta.icon} {catMeta.label}</Chip>
                <Chip tone={srcMeta.tone}>{srcMeta.icon} {ax.sourceDetail || srcMeta.label}</Chip>
                <strong>{ax.name} <span className="mono muted-sm">{ax.axiomId}</span></strong>
              </div>
              <div className="row">
                {!readOnly && <select className="input input-inline-sm" value={inferRuleCategory(ax)}
                  onChange={e => updateAxiomField(ax.axiomId, { ruleCategory: e.target.value })}>
                  {RULE_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>}
                <Chip tone="indigo">{ax.engine}</Chip>
              </div>
            </div>
            <div className="code-pre">{ax.expression}</div>
            <p className="muted-sm">{ax.summary}</p>
          </div>
        }) : <p className="muted-sm">当前筛选条件下无匹配公理。</p>}
      </div>
    </section>}

    <section className="card">
      <div className="card-head">
        <h2 className="card-title">业务规则清单 ({visibleRules.length}/{rules.length})</h2>
        <div className="row wrap">
          {dirty && <button type="button" className="btn btn-sm btn-brand" disabled={!!busy || readOnly} onClick={save}>保存规则修改</button>}
          {!readOnly && api && <button type="button" className="btn btn-sm btn-brand-outline" disabled={!!busy} onClick={() => { setPickingKb(v => !v); setPickingEa(false) }}>
            {pickingKb ? '收起知识库抽取' : '📚 从知识库抽取领域规则'}
          </button>}
          {!readOnly && commonRules.length > 0 && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => { setPickingEa(v => !v); setPickingKb(false) }}>
            {pickingEa ? '收起通用规则库' : `🏛 从 EA 规则库挂载 (${commonRules.length})`}
          </button>}
          {!readOnly && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => setAdding(v => !v)}>
            {adding ? '取消新增' : '＋ 新增业务规则'}
          </button>}
        </div>
      </div>
      <div className="card-body form-stack">
        {/* Knowledge Base Domain Rule Extraction Drawer */}
        {pickingKb && <div className="block form-stack tight kb-extract-box">
          <div className="between wrap">
            <strong>📚 从知识库抽取领域规则（制度/条款 → 分类语义规则）</strong>
            <span className="muted-sm">自动标注规则分类与原文条款出处，采纳后记为「知识库抽取」来源</span>
          </div>
          <div className="grid-2">
            <label className="field"><span className="muted-sm">选择领域知识库</span>
              <select className="input" value={selectedKbId} onChange={e => setSelectedKbId(e.target.value)} disabled={kbLoading}>
                {(kbLibraries.length ? kbLibraries : [
                  { id: 'kb-retail-credit-policy', name: '零售信贷准入与合规风控制度库' },
                  { id: 'kb-retail-card-rules', name: '全行信用卡与权益产品条款知识库' },
                  { id: 'kb-corp-energy-industry', name: '新能源与储能产业链行研及授信指引库' },
                  { id: 'kb-grc-compliance', name: '监管外规与全行内控合规制度库' },
                ]).map(kb => <option key={kb.id} value={kb.id}>{kb.name}（{kb.category || '领域知识库'}）</option>)}
              </select>
            </label>
            <label className="field"><span className="muted-sm">聚焦条款关键词（可选）</span>
              <div className="row">
                <input className="input" value={kbQuery} onChange={e => setKbQuery(e.target.value)}
                  placeholder="例如：年龄、DTI、年费、担保圈、双录…" disabled={kbLoading}/>
                <button type="button" className="btn btn-sm btn-brand" disabled={kbLoading || !!busy} onClick={runKbExtract}>
                  {kbLoading ? '抽取中…' : '抽取领域规则'}
                </button>
              </div>
            </label>
          </div>
          {kbError && <div className="feedback feedback-error">{kbError}</div>}
          {kbResult && <div className="form-stack tight">
            <div className="between wrap">
              <span className="muted-sm">已从 <strong>{kbResult.kbName}</strong> 抽取出 <strong>{kbResult.candidates?.length || 0}</strong> 条候选领域规则：</span>
              {kbResult.candidates?.length > 0 && <button type="button" className="btn btn-sm btn-brand" onClick={adoptAllKbRules}>
                一键全部采纳加入
              </button>}
            </div>
            <div className="ea-picker-list form-stack tight">
              {(kbResult.candidates || []).map(cand => {
                const mounted = rules.some(r => r.id === cand.id || r.name === cand.name)
                const cMeta = getRuleCategoryMeta(cand)
                return <div key={cand.id} className="between wrap block" style={{ background: '#fff' }}>
                  <div className="form-stack tight" style={{ flex: 1 }}>
                    <div className="row wrap">
                      <Chip tone={cMeta.tone}>{cMeta.icon} {cMeta.label}</Chip>
                      <Chip tone="brand">📚 知识库抽取</Chip>
                      {cand.hardConstraint && <Chip tone="red">🔒 硬红线</Chip>}
                      <strong>{cand.name}</strong>
                    </div>
                    <div className="muted-sm">条款依据：{cand.sourceClause} · 范围：{cand.scope}</div>
                    <div className="mono muted-sm">条件：{cand.condition}</div>
                    <div className="muted-sm">结论：{cand.outcome}</div>
                  </div>
                  <button type="button" className="btn btn-sm btn-brand" disabled={mounted || !!busy} onClick={() => adoptKbRule(cand)}>
                    {mounted ? '已采纳' : '＋ 采纳加入'}
                  </button>
                </div>
              })}
              {!(kbResult.candidates?.length) && <div className="muted-sm">未匹配到对应关键词的规则条款，请清空关键词后重新抽取。</div>}
            </div>
          </div>}
        </div>}

        {pickingEa && <div className="block form-stack tight">
          <div className="between wrap">
            <strong>选择行内企业架构（EA）定义性规则 / 通用业务规则一键挂载</strong>
            <span className="muted-sm">硬红线规则下层本体不可削弱</span>
          </div>
          <div className="ea-picker-list form-stack tight">
            {commonRules.map(cr => {
              const mounted = rules.some(r => r.id === cr.ruleId)
              const cMeta = getRuleCategoryMeta(cr)
              return <div key={cr.id} className="between wrap block" style={{ background: '#fff' }}>
                <div className="form-stack tight">
                  <div className="row wrap">
                    <Chip tone={cMeta.tone}>{cMeta.icon} {cMeta.label}</Chip>
                    {cr.hardConstraint && <Chip tone="red">🔒 硬红线</Chip>}
                    <strong>{cr.name}</strong>
                    {cr.eaId && <span className="mono muted-sm">{cr.eaId}</span>}
                  </div>
                  <div className="mono muted-sm">{cr.expression}</div>
                </div>
                <button type="button" className="btn btn-sm btn-brand" disabled={mounted || !!busy} onClick={() => mountCommonRule(cr)}>
                  {mounted ? '已挂载' : '＋ 一键挂载'}
                </button>
              </div>
            })}
          </div>
        </div>}
        {adding && <form className="block form-stack tight" onSubmit={addRule}>
          <div className="grid-2">
            <label className="field"><span className="muted-sm">规则名称</span>
              <input className="input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="例如：大额数码满5000享12期免息" required/></label>
            <label className="field"><span className="muted-sm">适用范围</span>
              <input className="input" value={form.scope} onChange={e => setForm({ ...form, scope: e.target.value })} placeholder="例如：银联白金卡 / 境内数码商户" required/></label>
          </div>
          <div className="grid-3">
            <label className="field"><span className="muted-sm">所属规则分类</span>
              <select className="input" value={form.ruleCategory} onChange={e => setForm({ ...form, ruleCategory: e.target.value })}>
                {RULE_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.icon} {c.label}</option>)}
              </select>
            </label>
            <label className="field"><span className="muted-sm">规则来源</span>
              <select className="input" value={form.ruleSource} onChange={e => setForm({ ...form, ruleSource: e.target.value })}>
                {RULE_SOURCES.map(s => <option key={s.id} value={s.id}>{s.icon} {s.label}</option>)}
              </select>
            </label>
            <label className="field"><span className="muted-sm">来源文档 / 条款依据（可选）</span>
              <input className="input" value={form.sourceDetail} onChange={e => setForm({ ...form, sourceDetail: e.target.value })} placeholder="例如：业务需求书 §3.2 或制度第5条"/>
            </label>
          </div>
          <label className="field"><span className="muted-sm">触发条件</span>
            <input className="input" value={form.condition} onChange={e => setForm({ ...form, condition: e.target.value })} placeholder="例如：单笔消费 >= 5000 元且未参与立减" required/></label>
          <label className="field"><span className="muted-sm">执行结果 / 业务口径</span>
            <input className="input" value={form.outcome} onChange={e => setForm({ ...form, outcome: e.target.value })} placeholder="例如：自动享受 12 期 0 利息分期，与满减活动互斥" required/></label>
          <div className="row"><button type="submit" className="btn btn-sm btn-brand">加入规则清单</button></div>
        </form>}

        {visibleRules.length ? visibleRules.map(rule => {
          const catMeta = getRuleCategoryMeta(rule)
          const srcMeta = getRuleSourceMeta(rule)
          return <div key={rule.id} className="block form-stack tight">
            <div className="between wrap">
              <div className="row wrap">
                <Chip tone={catMeta.tone}>{catMeta.icon} {catMeta.label}</Chip>
                <Chip tone={srcMeta.tone}>{srcMeta.icon} {rule.sourceDetail || srcMeta.label}</Chip>
                <Chip tone="gray">{rule.id}</Chip>
                {rule.hardConstraint && <Chip tone="red">🔒 硬红线</Chip>}
                {rule.eaId && <Chip tone="indigo">{rule.eaId}</Chip>}
                <strong>{rule.name}</strong>
              </div>
              {!readOnly && <div className="row">
                <select className="input input-inline-sm" title="调整规则分类" value={inferRuleCategory(rule)}
                  onChange={e => updateRuleField(rule.id, { ruleCategory: e.target.value })}>
                  {RULE_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
                <select className="input input-inline-sm" title="调整规则来源" value={inferRuleSource(rule)}
                  onChange={e => {
                    const nextSrc = e.target.value
                    const sm = RULE_SOURCES.find(s => s.id === nextSrc)
                    updateRuleField(rule.id, { ruleSource: nextSrc, sourceDetail: sm ? sm.label : nextSrc })
                  }}>
                  {RULE_SOURCES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
                <button type="button" className="btn btn-sm btn-danger-ghost" disabled={!!busy} onClick={() => removeRule(rule.id)}>删除</button>
              </div>}
            </div>
            <div className="muted-sm">适用范围：{rule.scope}{rule.sourceClause ? ` · 条款依据：${rule.sourceClause}` : ''}</div>
            <div className="muted-sm">触发条件：{rule.condition}</div>
            <div>处理结果：{rule.outcome}</div>
          </div>
        }) : <p className="muted">{rules.length ? '当前筛选条件下无匹配规则，可切换上方分类或来源筛选查看。' : '暂无结构化业务规则，可点击右上角「📚 从知识库抽取领域规则」或「＋ 新增业务规则」。'}</p>}
      </div>
    </section>

    {cards.length > 0 && <section className="card">
      <div className="card-head"><h2 className="card-title">问答样本规则与原文 ({cards.length})</h2></div>
      <div className="card-body form-stack tight">
        {cards.map(item => <details className="block" key={`card-${item.id}`}>
          <summary>
            <Chip tone="red">🚧 准入红线</Chip>{' '}
            <Chip tone="brand">📚 知识库抽取</Chip>{' '}
            <Chip tone="blue">{item.anchor}</Chip> <strong>{item.name}</strong>
          </summary>
          <p>{item.standardFee != null ? `标准年费 ${item.standardFee} 元/年` :
            `主卡 ${item.primaryFee == null ? '未列明' : `${item.primaryFee} 元/年`} · 附属卡 ${item.supplementaryFee == null ? '未列明' : `${item.supplementaryFee} 元/年`}`}</p>
          <p>{item.nextYearSwipes == null ? '资料未列次数减免条件' : `刷满 ${item.nextYearSwipes} 次免次年年费`}</p>
        </details>)}
      </div>
    </section>}
  </div>
}

const BINDING_META = {
  MCP_TOOL: { icon: '🔌', label: 'MCP 工具', tone: 'blue' },
  AGENT_SKILL: { icon: '🧩', label: 'Agent Skill', tone: 'violet' },
  KB_RETRIEVE: { icon: '📚', label: '知识库检索', tone: 'brand' },
  CUSTOM_MCP_OR_SKILL: { icon: '⚙️', label: '自定义 MCP/Skill', tone: 'amber' },
}

export function IntentsActionsEditor({
  project,
  standardActions = [],
  market = { mcpTools: [], skills: [], kbLibraries: [] },
  onOpenMarket,
  readOnly,
  busy,
  onSaveBusinessModel,
}) {
  const [intents, setIntents] = useState(project.draft?.intents || [])
  const [contracts, setContracts] = useState(project.draft?.actionContracts || [])
  const templates = project.draft?.scenarioTemplates || []
  const [dirty, setDirty] = useState(false)
  const [addingIntent, setAddingIntent] = useState(false)
  const [addingAction, setAddingAction] = useState(false)
  const [pickingActions, setPickingActions] = useState(false)
  const [editingBindId, setEditingBindId] = useState(null)
  const [intentForm, setIntentForm] = useState({ domain: '权益办理与核销', intentId: '', name: '', slots: '', boundAction: '' })
  const [actionForm, setActionForm] = useState({
    actionId: '', displayName: '', riskLevel: 'L1_LOW_WRITE', hooks: '',
    bindType: 'MCP_TOOL', targetRef: '', targetName: '', paramMapping: 'ecif_cust_id ← Session强注入',
    kbMode: 'HYBRID', kbTopK: 5, kbQueryRewrite: true,
  })

  const installedMcps = (market.mcpTools || []).filter(m => m.installed)
  const installedSkills = (market.skills || []).filter(s => s.installed)
  const kbLibraries = market.kbLibraries || []

  function updateBinding(actionId, patch) {
    setContracts(prev => prev.map(c => {
      if (c.actionId !== actionId) return c
      const current = c.executorBinding || { type: 'MCP_TOOL', targetRef: '', targetName: '', paramMapping: '' }
      return { ...c, executorBinding: { ...current, ...patch } }
    }))
    setDirty(true)
  }

  function addQuickKbAction() {
    const firstKb = kbLibraries[0] || { id: 'kb-retail-card-rules', name: '知识工程条款知识库', defaultMode: 'HYBRID', defaultTopK: 5 }
    const id = `ACT_KB_RETRIEVE_${contracts.length + 1}`
    setContracts([...contracts, {
      actionId: id,
      displayName: `知识工程条款检索 · ${firstKb.name.slice(0, 12)}`,
      riskLevel: 'L0_READ_ONLY',
      requiresUserConfirm: false,
      authMethod: 'AUTO_EXECUTE',
      harnessPreHooks: ['REWRITE_QUERY_BY_UNIFIED_SEMANTICS', 'ATTACH_SOURCE_CHUNK_CITATIONS'],
      sduiCard: 'SDUI_KB_EVIDENCE_CARD',
      executorBinding: {
        type: 'KB_RETRIEVE',
        targetRef: firstKb.id,
        targetName: firstKb.name,
        paramMapping: 'query ← 统一语义改写后问题',
        kbMode: firstKb.defaultMode || 'HYBRID',
        kbTopK: firstKb.defaultTopK || 5,
        kbQueryRewrite: true,
      },
    }])
    setEditingBindId(id)
    setDirty(true)
  }

  function importStandardAction(sa) {
    if (contracts.some(c => c.actionId === sa.actionId)) return
    setContracts([...contracts, {
      actionId: sa.actionId,
      displayName: sa.displayName,
      eaId: sa.eaId || '',
      riskLevel: sa.riskLevel,
      requiresUserConfirm: sa.riskLevel !== 'L0_READ_ONLY',
      authMethod: sa.authMethod || 'IN_CARD_ONE_TAP',
      harnessPreHooks: sa.harnessPreHooks || [],
      sduiCard: 'SDUI_BATCH_ACTION_CHECKLIST',
      executorBinding: sa.executorBinding || {
        type: 'MCP_TOOL',
        targetRef: `mcp://bank-ea-mcp/${sa.actionId.toLowerCase()}`,
        targetName: sa.displayName,
        paramMapping: 'ecif_cust_id ← Session强注入',
      },
    }])
    setDirty(true)
  }

  function addIntent(event) {
    event.preventDefault()
    const id = intentForm.intentId.trim() || `INT_CUSTOM_${intents.length + 1}`
    setIntents([...intents, {
      domain: intentForm.domain,
      intentId: id,
      name: intentForm.name.trim(),
      requiredSlots: intentForm.slots.split(/[,，、]+/).map(s => s.trim()).filter(Boolean),
      boundActions: intentForm.boundAction ? [intentForm.boundAction] : [],
    }])
    setDirty(true)
    setAddingIntent(false)
    setIntentForm({ domain: '权益办理与核销', intentId: '', name: '', slots: '', boundAction: '' })
  }

  function addAction(event) {
    event.preventDefault()
    const id = actionForm.actionId.trim() || `ACT_CUSTOM_${contracts.length + 1}`
    const binding = {
      type: actionForm.bindType,
      targetRef: actionForm.targetRef.trim(),
      targetName: actionForm.targetName.trim() || actionForm.displayName.trim(),
      paramMapping: actionForm.paramMapping.trim(),
      ...(actionForm.bindType === 'KB_RETRIEVE' ? {
        kbMode: actionForm.kbMode,
        kbTopK: Number(actionForm.kbTopK) || 5,
        kbQueryRewrite: Boolean(actionForm.kbQueryRewrite),
      } : {}),
    }
    setContracts([...contracts, {
      actionId: id,
      displayName: actionForm.displayName.trim(),
      riskLevel: actionForm.riskLevel,
      requiresUserConfirm: actionForm.riskLevel !== 'L0_READ_ONLY',
      authMethod: actionForm.riskLevel === 'L2_MEDIUM_SECURITY' ? 'NATIVE_BIOMETRIC_OR_SMS_OTP'
        : (actionForm.riskLevel === 'L3_HIGH_FINANCIAL' ? 'NATIVE_TX_PAGE_HANDOFF' : 'IN_CARD_ONE_TAP'),
      harnessPreHooks: actionForm.hooks.split(/[,，、]+/).map(s => s.trim()).filter(Boolean),
      sduiCard: 'SDUI_BATCH_ACTION_CHECKLIST',
      executorBinding: binding,
    }])
    setDirty(true)
    setAddingAction(false)
    setActionForm({
      actionId: '', displayName: '', riskLevel: 'L1_LOW_WRITE', hooks: '',
      bindType: 'MCP_TOOL', targetRef: '', targetName: '', paramMapping: 'ecif_cust_id ← Session强注入',
      kbMode: 'HYBRID', kbTopK: 5, kbQueryRewrite: true,
    })
  }

  function save() {
    void onSaveBusinessModel({ intents, actionContracts: contracts, scenarioTemplates: templates }).then(() => setDirty(false))
  }

  return <div className="form-stack">
    {dirty && <div className="feedback between" role="status">
      <span>意图树或 Harness 动作契约有未保存修改。</span>
      <button type="button" className="btn btn-sm btn-brand" disabled={!!busy} onClick={save}>保存业务本体修改</button>
    </div>}

    <section className="card">
      <div className="card-head">
        <h2 className="card-title">业务本体 · 三级意图分类树 ({intents.length})</h2>
        {!readOnly && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => setAddingIntent(v => !v)}>
          {addingIntent ? '取消' : '＋ 新增原子意图'}
        </button>}
      </div>
      <div className="card-body form-stack">
        {addingIntent && <form className="block form-stack tight" onSubmit={addIntent}>
          <div className="grid-2">
            <label className="field"><span className="muted-sm">L1 意图域</span>
              <input className="input" value={intentForm.domain} onChange={e => setIntentForm({ ...intentForm, domain: e.target.value })} required/></label>
            <label className="field"><span className="muted-sm">意图编码 (intentId)</span>
              <input className="input mono" value={intentForm.intentId} onChange={e => setIntentForm({ ...intentForm, intentId: e.target.value })} placeholder="例如：INT_BOOK_LOUNGE"/></label>
          </div>
          <div className="grid-2">
            <label className="field"><span className="muted-sm">L2 原子意图名称</span>
              <input className="input" value={intentForm.name} onChange={e => setIntentForm({ ...intentForm, name: e.target.value })} placeholder="例如：预约机场贵宾厅" required/></label>
            <label className="field"><span className="muted-sm">必填槽位（逗号分隔）</span>
              <input className="input mono" value={intentForm.slots} onChange={e => setIntentForm({ ...intentForm, slots: e.target.value })} placeholder="airport_code, flight_date"/></label>
          </div>
          <label className="field"><span className="muted-sm">绑定动作契约</span>
            <select className="select" value={intentForm.boundAction} onChange={e => setIntentForm({ ...intentForm, boundAction: e.target.value })}>
              <option value="">暂不绑定</option>
              {contracts.map(c => <option key={c.actionId} value={c.actionId}>{c.actionId} · {c.displayName}</option>)}
            </select></label>
          <div><button type="submit" className="btn btn-sm btn-brand">加入意图树</button></div>
        </form>}

        <div className="table-scroll">
          <table className="tbl">
            <thead><tr><th>L1 意图域</th><th>原子意图</th><th>编码</th><th>必填槽位</th><th>绑定 Action</th>{!readOnly && <th>操作</th>}</tr></thead>
            <tbody>{intents.length ? intents.map(item => <tr key={item.intentId}>
              <td><Chip tone="blue">{item.domain}</Chip></td>
              <td><strong>{item.name}</strong></td>
              <td className="mono">{item.intentId}</td>
              <td>{(item.requiredSlots || []).length ? item.requiredSlots.map(s => <Chip key={s}>{s}</Chip>) : <span className="muted-sm">无（自动注入）</span>}</td>
              <td className="mono">{(item.boundActions || []).join(', ') || '—'}</td>
              {!readOnly && <td><button type="button" className="btn btn-sm btn-danger-ghost" disabled={!!busy} onClick={() => { setIntents(intents.filter(x => x.intentId !== item.intentId)); setDirty(true) }}>删除</button></td>}
            </tr>) : <tr><td colSpan={6} className="muted empty-state">暂无意图定义，可点击右上角新增原子意图。</td></tr>}</tbody>
          </table>
        </div>
      </div>
    </section>

    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="card-title"><Icon name="shield"/>动作契约、MCP/Skill 执行器与知识库检索绑定 ({contracts.length})</h2>
          <span className="muted-sm">支持从 MCP 工具市场、Skill 技能市场直选，或在场景精修时自定义 MCP/Skill URI 及绑定知识工程知识库检索。</span>
        </div>
        <div className="row wrap">
          {onOpenMarket && <button type="button" className="btn btn-sm" onClick={() => onOpenMarket('mcp')}>🔌 MCP 市场</button>}
          {onOpenMarket && <button type="button" className="btn btn-sm" onClick={() => onOpenMarket('skills')}>🧩 Skill 市场</button>}
          {!readOnly && <button type="button" className="btn btn-sm btn-pano" disabled={!!busy} onClick={addQuickKbAction}>
            ＋ 绑定知识库检索动作
          </button>}
          {!readOnly && standardActions.length > 0 && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => setPickingActions(v => !v)}>
            {pickingActions ? '收起标准动作库' : `标准动作库 (${standardActions.length})`}
          </button>}
          {!readOnly && <button type="button" className="btn btn-sm btn-brand" disabled={!!busy} onClick={() => setAddingAction(v => !v)}>
            {addingAction ? '取消' : '＋ 新增动作契约'}
          </button>}
        </div>
      </div>
      <div className="card-body form-stack">
        {pickingActions && <div className="block form-stack tight">
          <strong>选择行内企业架构（EA）标准动作一键引入</strong>
          <div className="ea-picker-list form-stack tight">
            {standardActions.map(sa => {
              const exists = contracts.some(c => c.actionId === sa.actionId)
              const [tone, label] = riskBadge[sa.riskLevel] || ['gray', sa.riskLevel]
              return <div key={sa.id} className="between wrap block" style={{ background: '#fff' }}>
                <div className="form-stack tight">
                  <div className="row wrap">
                    <Chip tone={tone}>{label}</Chip>
                    <strong>{sa.displayName}</strong>
                    <span className="mono muted-sm">{sa.actionId}</span>
                    {sa.eaId && <Chip tone="indigo">{sa.eaId}</Chip>}
                  </div>
                  <div className="muted-sm">Pre-Hooks: {(sa.harnessPreHooks || []).join(' · ') || '无'}</div>
                </div>
                <button type="button" className="btn btn-sm btn-brand" disabled={exists || !!busy} onClick={() => importStandardAction(sa)}>
                  {exists ? '已引入' : '＋ 一键引入'}
                </button>
              </div>
            })}
          </div>
        </div>}

        {addingAction && <form className="block form-stack tight" style={{ background: '#FAFCFB' }} onSubmit={addAction}>
          <strong>新增动作契约与执行器绑定</strong>
          <div className="grid-3">
            <label className="field"><span className="muted-sm">动作名称 *</span>
              <input className="input" value={actionForm.displayName} onChange={e => setActionForm({ ...actionForm, displayName: e.target.value })} placeholder="例如：预约机场贵宾厅" required/></label>
            <label className="field"><span className="muted-sm">风险级别</span>
              <select className="select" value={actionForm.riskLevel} onChange={e => setActionForm({ ...actionForm, riskLevel: e.target.value })}>
                <option value="L0_READ_ONLY">L0 只读（自动执行）</option>
                <option value="L1_LOW_WRITE">L1 低危（一键确认）</option>
                <option value="L2_MEDIUM_SECURITY">L2 中危（指纹/人脸/短信验签）</option>
                <option value="L3_HIGH_FINANCIAL">L3 高危（跳转原生交易确认页）</option>
              </select></label>
            <label className="field"><span className="muted-sm">执行器绑定类型</span>
              <select className="select" value={actionForm.bindType} onChange={e => setActionForm({ ...actionForm, bindType: e.target.value, targetRef: '', targetName: '' })}>
                <option value="MCP_TOOL">🔌 MCP 工具市场（已接入）</option>
                <option value="AGENT_SKILL">🧩 Skill 技能市场（已引入）</option>
                <option value="CUSTOM_MCP_OR_SKILL">⚙️ 场景自定义 MCP / Skill</option>
                <option value="KB_RETRIEVE">📚 知识工程知识库检索</option>
              </select></label>
          </div>
          {actionForm.bindType === 'MCP_TOOL' && <label className="field"><span className="muted-sm">选择已接入 MCP 工具</span>
            <select className="select" value={actionForm.targetRef} onChange={e => {
              const found = installedMcps.find(m => m.endpoint === e.target.value)
              setActionForm({ ...actionForm, targetRef: e.target.value, targetName: found?.name || '', paramMapping: found?.inputSchema || actionForm.paramMapping })
            }}>
              <option value="">选择 MCP 工具…</option>
              {installedMcps.map(m => <option key={m.id} value={m.endpoint}>{m.name} ({m.endpoint})</option>)}
            </select></label>}
          {actionForm.bindType === 'AGENT_SKILL' && <label className="field"><span className="muted-sm">选择已引入 Agent Skill</span>
            <select className="select" value={actionForm.targetRef} onChange={e => {
              const found = installedSkills.find(s => s.skillUri === e.target.value)
              setActionForm({ ...actionForm, targetRef: e.target.value, targetName: found?.name || '' })
            }}>
              <option value="">选择 Skill…</option>
              {installedSkills.map(s => <option key={s.id} value={s.skillUri}>{s.name} ({s.skillUri})</option>)}
            </select></label>}
          {actionForm.bindType === 'CUSTOM_MCP_OR_SKILL' && <div className="grid-2">
            <label className="field"><span className="muted-sm">自定义 MCP / Skill URI *</span>
              <input className="input mono" value={actionForm.targetRef} onChange={e => setActionForm({ ...actionForm, targetRef: e.target.value })} placeholder="mcp://custom-svc/tool 或 skill://custom-skill"/></label>
            <label className="field"><span className="muted-sm">自定义执行器说明</span>
              <input className="input" value={actionForm.targetName} onChange={e => setActionForm({ ...actionForm, targetName: e.target.value })} placeholder="例如：本场景专属审批工具"/></label>
          </div>}
          {actionForm.bindType === 'KB_RETRIEVE' && <div className="grid-3">
            <label className="field"><span className="muted-sm">选择知识工程知识库</span>
              <select className="select" value={actionForm.targetRef} onChange={e => {
                const kb = kbLibraries.find(k => k.id === e.target.value)
                setActionForm({ ...actionForm, targetRef: e.target.value, targetName: kb?.name || '', kbMode: kb?.defaultMode || 'HYBRID', kbTopK: kb?.defaultTopK || 5 })
              }}>
                <option value="">选择知识库…</option>
                {kbLibraries.map(k => <option key={k.id} value={k.id}>{k.name} ({k.category})</option>)}
              </select></label>
            <label className="field"><span className="muted-sm">检索策略</span>
              <select className="select" value={actionForm.kbMode} onChange={e => setActionForm({ ...actionForm, kbMode: e.target.value })}>
                <option value="HYBRID">混合检索 (Hybrid)</option>
                <option value="HYBRID_GRAPHRAG">混合 + 图谱增强 (GraphRAG)</option>
                <option value="VECTOR">向量语义检索</option>
              </select></label>
            <label className="field"><span className="muted-sm">召回 Top-K</span>
              <input className="input mono" type="number" min="1" max="20" value={actionForm.kbTopK} onChange={e => setActionForm({ ...actionForm, kbTopK: e.target.value })}/></label>
          </div>}
          <div className="grid-2">
            <label className="field"><span className="muted-sm">本体字段 → 工具入参映射</span>
              <input className="input mono" value={actionForm.paramMapping} onChange={e => setActionForm({ ...actionForm, paramMapping: e.target.value })}/></label>
            <label className="field"><span className="muted-sm">Harness Pre-Hooks 守卫（逗号分隔）</span>
              <input className="input mono" value={actionForm.hooks} onChange={e => setActionForm({ ...actionForm, hooks: e.target.value })} placeholder="VERIFY_CARD_OWNERSHIP, CHECK_QUOTA_GT_ZERO"/></label>
          </div>
          <div><button type="submit" className="btn btn-sm btn-brand">加入动作契约</button></div>
        </form>}

        <div className="table-scroll">
          <table className="tbl">
            <thead><tr><th>动作名称与编码</th><th>风险级别</th><th>绑定执行器（MCP / Skill / 知识库）</th><th>Harness 守卫</th>{!readOnly && <th>操作</th>}</tr></thead>
            <tbody>{contracts.length ? contracts.map(c => {
              const [tone, label] = riskBadge[c.riskLevel] || ['gray', c.riskLevel]
              const bind = c.executorBinding || { type: 'MCP_TOOL', targetRef: '', targetName: '未绑定', paramMapping: '' }
              const bm = BINDING_META[bind.type] || BINDING_META.MCP_TOOL
              const isEditing = editingBindId === c.actionId
              return <React.Fragment key={c.actionId}>
                <tr>
                  <td>
                    <strong>{c.displayName}</strong>
                    <div className="mono muted-sm" style={{ fontSize: 11 }}>{c.actionId}</div>
                  </td>
                  <td><Chip tone={tone}>{label}</Chip></td>
                  <td>
                    <div className="form-stack tight" style={{ gap: 3 }}>
                      <div className="row wrap" style={{ gap: 5 }}>
                        <Chip tone={bm.tone}>{bm.icon} {bm.label}</Chip>
                        <strong style={{ fontSize: 12 }}>{bind.targetName || bind.targetRef || '未绑定'}</strong>
                      </div>
                      {bind.targetRef && <div className="mono muted-sm" style={{ fontSize: 11 }}>{bind.targetRef}{bind.type === 'KB_RETRIEVE' ? ` · ${bind.kbMode || 'HYBRID'} · Top${bind.kbTopK || 5}` : ''}</div>}
                      {bind.paramMapping && <div className="muted-sm" style={{ fontSize: 11 }}>映射：{bind.paramMapping}</div>}
                    </div>
                  </td>
                  <td><div className="row wrap">{(c.harnessPreHooks || []).map(h => <Chip key={h}>{h}</Chip>)}</div></td>
                  {!readOnly && <td>
                    <div className="row" style={{ gap: 4 }}>
                      <button type="button" className={`btn btn-sm ${isEditing ? 'btn-brand' : ''}`} disabled={!!busy}
                        onClick={() => setEditingBindId(isEditing ? null : c.actionId)}>
                        {isEditing ? '收起' : '精修绑定'}
                      </button>
                      <button type="button" className="btn btn-sm btn-danger-ghost" disabled={!!busy}
                        onClick={() => { setContracts(contracts.filter(x => x.actionId !== c.actionId)); setDirty(true) }}>删除</button>
                    </div>
                  </td>}
                </tr>
                {isEditing && !readOnly && <tr>
                  <td colSpan={5} style={{ background: '#F8FAFC', padding: 12 }}>
                    <div className="form-stack tight">
                      <div className="between wrap">
                        <strong>场景精修绑定 · {c.displayName}</strong>
                        <span className="muted-sm">可从市场切换 MCP / Skill，或自定义场景专属 URI / 知识工程知识库检索</span>
                      </div>
                      <div className="grid-3">
                        <label className="field"><span className="muted-sm">执行器类型</span>
                          <select className="select" value={bind.type || 'MCP_TOOL'} onChange={e => updateBinding(c.actionId, { type: e.target.value })}>
                            <option value="MCP_TOOL">🔌 MCP 统一工具市场</option>
                            <option value="AGENT_SKILL">🧩 Skill 技能市场</option>
                            <option value="CUSTOM_MCP_OR_SKILL">⚙️ 自定义 MCP / Skill</option>
                            <option value="KB_RETRIEVE">📚 知识工程知识库检索</option>
                          </select></label>

                        {bind.type === 'MCP_TOOL' && <label className="field" style={{ gridColumn: 'span 2' }}><span className="muted-sm">选择已接入 MCP 工具（共 {installedMcps.length} 项）</span>
                          <select className="select" value={bind.targetRef || ''} onChange={e => {
                            const found = installedMcps.find(m => m.endpoint === e.target.value)
                            updateBinding(c.actionId, { targetRef: e.target.value, targetName: found?.name || e.target.value, paramMapping: found?.inputSchema || bind.paramMapping })
                          }}>
                            <option value="">选择 MCP 工具…</option>
                            {installedMcps.map(m => <option key={m.id} value={m.endpoint}>{m.name} — {m.endpoint}</option>)}
                          </select></label>}

                        {bind.type === 'AGENT_SKILL' && <label className="field" style={{ gridColumn: 'span 2' }}><span className="muted-sm">选择已引入 Agent Skill（共 {installedSkills.length} 项）</span>
                          <select className="select" value={bind.targetRef || ''} onChange={e => {
                            const found = installedSkills.find(s => s.skillUri === e.target.value)
                            updateBinding(c.actionId, { targetRef: e.target.value, targetName: found?.name || e.target.value })
                          }}>
                            <option value="">选择 Skill…</option>
                            {installedSkills.map(s => <option key={s.id} value={s.skillUri}>{s.name} — {s.skillUri}</option>)}
                          </select></label>}

                        {bind.type === 'CUSTOM_MCP_OR_SKILL' && <>
                          <label className="field"><span className="muted-sm">自定义 MCP / Skill URI</span>
                            <input className="input mono" value={bind.targetRef || ''} onChange={e => updateBinding(c.actionId, { targetRef: e.target.value })} placeholder="mcp://my-scene/tool 或 skill://my-skill"/></label>
                          <label className="field"><span className="muted-sm">自定义名称</span>
                            <input className="input" value={bind.targetName || ''} onChange={e => updateBinding(c.actionId, { targetName: e.target.value })} placeholder="场景自定义执行器名称"/></label>
                        </>}

                        {bind.type === 'KB_RETRIEVE' && <>
                          <label className="field"><span className="muted-sm">绑定知识工程知识库</span>
                            <select className="select" value={bind.targetRef || ''} onChange={e => {
                              const kb = kbLibraries.find(k => k.id === e.target.value)
                              updateBinding(c.actionId, { targetRef: e.target.value, targetName: kb?.name || e.target.value, kbMode: kb?.defaultMode || 'HYBRID', kbTopK: kb?.defaultTopK || 5 })
                            }}>
                              <option value="">选择知识库…</option>
                              {kbLibraries.map(k => <option key={k.id} value={k.id}>{k.name} ({k.category})</option>)}
                            </select></label>
                          <label className="field"><span className="muted-sm">检索策略 & Top-K</span>
                            <div className="row">
                              <select className="select" value={bind.kbMode || 'HYBRID'} onChange={e => updateBinding(c.actionId, { kbMode: e.target.value })}>
                                <option value="HYBRID">Hybrid 混合</option>
                                <option value="HYBRID_GRAPHRAG">GraphRAG</option>
                                <option value="VECTOR">Vector 向量</option>
                              </select>
                              <input className="input mono" style={{ width: 68 }} type="number" min="1" max="20" value={bind.kbTopK || 5} onChange={e => updateBinding(c.actionId, { kbTopK: Number(e.target.value) || 5 })}/>
                            </div></label>
                        </>}
                      </div>
                      <label className="field"><span className="muted-sm">本体字段 / Session 强注入 → 工具入参映射</span>
                        <input className="input mono" value={bind.paramMapping || ''} onChange={e => updateBinding(c.actionId, { paramMapping: e.target.value })} placeholder="例如：ecif_cust_id ← Session强注入, card_acct_id ← OBJ_CARD_ACCOUNT"/></label>
                    </div>
                  </td>
                </tr>}
              </React.Fragment>
            }) : <tr><td colSpan={5} className="muted empty-state">暂无动作契约。可点击右上角新增、引入标准动作，或一键添加「知识库检索」动作。</td></tr>}</tbody>
          </table>
        </div>
      </div>
    </section>

    {templates.length > 0 && <section className="card">
      <div className="card-head"><h2 className="card-title">场景隐式风控检查模板 (REQUIRES_CHECK)</h2></div>
      <div className="card-body form-stack tight">
        {templates.map(tpl => <div key={tpl.scenarioId} className="form-stack tight">
          <div className="row"><Chip tone="brand">{tpl.scenarioId}</Chip><strong>{tpl.name}</strong></div>
          {(tpl.implicitChecks || []).map(chk => <div key={chk.checkId} className="block form-stack tight">
            <div className="between wrap"><strong>{chk.checkId} · 检查 {chk.targetProperty}</strong><Chip tone="orange">激活 {chk.activateIntent}</Chip></div>
            <div className="mono muted-sm">触发条件：{chk.triggerCondition}</div>
            <div className="muted-sm">{chk.reason}</div>
          </div>)}
        </div>)}
      </div>
    </section>}
  </div>
}

export function ObdaMappingView({ project, readOnly = false, busy = '', onSaveObda }) {
  const initialObda = project.draft?.obda || {}
  const [staticMaps, setStaticMaps] = useState(initialObda.staticGraphMappings || [])
  const [resolvers, setResolvers] = useState(initialObda.federatedVirtualResolvers || [])
  const [neverLlm, setNeverLlm] = useState(initialObda.securityPolicy?.neverExposeToLlm || ['full_card_no', 'id_card_no', 'phone_no', 'cvv2'])
  const [forced, setForced] = useState(initialObda.securityPolicy?.sessionForcedFields || ['ecif_cust_id', 'device_id', 'client_ip'])
  const [dirty, setDirty] = useState(false)
  const [addingTable, setAddingTable] = useState(false)
  const [addingResolver, setAddingResolver] = useState(false)
  const [tableForm, setTableForm] = useState({ objectName: '', objectId: '', sourceTable: '', syncMode: 'CDC_30S' })
  const [resForm, setResForm] = useState({ resolverId: '', properties: '', endpoint: '', timeoutMs: 300, fallback: 'DEGRADE_SAFE' })
  const entities = project.draft?.entities || []

  function addTable(e) {
    e.preventDefault()
    if (!tableForm.sourceTable.trim()) return
    const target = entities.find(x => x.id === tableForm.objectId)
    setStaticMaps([...staticMaps, {
      objectId: tableForm.objectId || `OBJ_${staticMaps.length + 1}`,
      objectName: target?.name || tableForm.objectName || tableForm.objectId,
      sourceTable: tableForm.sourceTable.trim(),
      syncMode: tableForm.syncMode,
    }])
    setDirty(true)
    setAddingTable(false)
    setTableForm({ objectName: '', objectId: '', sourceTable: '', syncMode: 'CDC_30S' })
  }

  function addResolver(e) {
    e.preventDefault()
    if (!resForm.resolverId.trim() || !resForm.endpoint.trim()) return
    setResolvers([...resolvers, {
      resolverId: resForm.resolverId.trim(),
      properties: resForm.properties.trim(),
      endpoint: resForm.endpoint.trim(),
      timeoutMs: Number(resForm.timeoutMs) || 300,
      fallback: resForm.fallback.trim() || 'DEGRADE_SAFE',
    }])
    setDirty(true)
    setAddingResolver(false)
    setResForm({ resolverId: '', properties: '', endpoint: '', timeoutMs: 300, fallback: 'DEGRADE_SAFE' })
  }

  function save() {
    if (!onSaveObda) return
    void onSaveObda({
      staticGraphMappings: staticMaps,
      federatedVirtualResolvers: resolvers,
      securityPolicy: { neverExposeToLlm: neverLlm, sessionForcedFields: forced },
    }).then(() => setDirty(false))
  }

  return <div className="form-stack">
    {dirty && onSaveObda && <div className="feedback between" role="status">
      <span>数据来源与脱敏配置有未保存修改。</span>
      <button type="button" className="btn btn-sm btn-brand" disabled={!!busy || readOnly} onClick={save}>保存数据本体配置</button>
    </div>}

    <section className="card">
      <div className="card-head">
        <h2 className="card-title">静态台账表物化映射（CDC / 增量同步至图谱）</h2>
        <div className="row">
          <Chip tone="blue">毫秒级多跳检索</Chip>
          {!readOnly && onSaveObda && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => setAddingTable(v => !v)}>
            {addingTable ? '取消' : '＋ 新增台账映射'}
          </button>}
        </div>
      </div>
      {addingTable && <form className="card-body block form-stack tight" onSubmit={addTable}>
        <div className="grid-2">
          <label className="field"><span className="muted-sm">绑定实体对象</span>
            <select className="select" value={tableForm.objectId} onChange={e => setTableForm({ ...tableForm, objectId: e.target.value })} required>
              <option value="">选择实体对象</option>
              {entities.map(en => <option key={en.id} value={en.id}>{en.name} ({en.code})</option>)}
            </select></label>
          <label className="field"><span className="muted-sm">物理源表</span>
            <input className="input mono" value={tableForm.sourceTable} onChange={e => setTableForm({ ...tableForm, sourceTable: e.target.value })} placeholder="例如：dwd_card.t_cust_card_index" required/></label>
        </div>
        <div className="between wrap">
          <select className="select" style={{ maxWidth: 220 }} value={tableForm.syncMode} onChange={e => setTableForm({ ...tableForm, syncMode: e.target.value })}>
            <option value="CDC_30S">CDC 准实时 (30s)</option>
            <option value="MQ_INCREMENTAL_5M">MQ 增量 (5min)</option>
            <option value="T+1_DAILY">T+1 日终同步</option>
          </select>
          <button type="submit" className="btn btn-sm btn-brand">加入映射</button>
        </div>
      </form>}
      <div className="table-scroll">
        <table className="tbl">
          <thead><tr><th>本体对象</th><th>对象标识</th><th>物理源表</th><th>同步策略</th>{!readOnly && onSaveObda && <th>操作</th>}</tr></thead>
          <tbody>{staticMaps.length ? staticMaps.map((m, idx) => <tr key={`${m.objectId}-${idx}`}>
            <td><strong>{m.objectName || m.objectId}</strong></td>
            <td className="mono">{m.objectId}</td>
            <td className="mono">{m.sourceTable}</td>
            <td><Chip tone="brand">{m.syncMode}</Chip></td>
            {!readOnly && onSaveObda && <td><button type="button" className="btn btn-sm btn-danger-ghost" disabled={!!busy}
              onClick={() => { setStaticMaps(staticMaps.filter((_, i) => i !== idx)); setDirty(true) }}>删除</button></td>}
          </tr>) : <tr><td colSpan={5} className="muted empty-state">当前本体暂无静态物化表配置。</td></tr>}</tbody>
        </table>
      </div>
    </section>

    <section className="card">
      <div className="card-head">
        <h2 className="card-title">实时虚拟属性接口（联邦直查核心系统）</h2>
        <div className="row">
          <Chip tone="orange">账实一致 · 绝不超卖</Chip>
          {!readOnly && onSaveObda && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => setAddingResolver(v => !v)}>
            {addingResolver ? '取消' : '＋ 新增实时接口'}
          </button>}
        </div>
      </div>
      {addingResolver && <form className="card-body block form-stack tight" onSubmit={addResolver}>
        <div className="grid-2">
          <label className="field"><span className="muted-sm">解析器编码</span>
            <input className="input mono" value={resForm.resolverId} onChange={e => setResForm({ ...resForm, resolverId: e.target.value })} placeholder="例如：RES_CARD_LIMIT_RT" required/></label>
          <label className="field"><span className="muted-sm">绑定实时属性字段</span>
            <input className="input mono" value={resForm.properties} onChange={e => setResForm({ ...resForm, properties: e.target.value })} placeholder="available_limit / overseas_cnp_switch" required/></label>
        </div>
        <div className="grid-2">
          <label className="field"><span className="muted-sm">微服务 / 缓存端点</span>
            <input className="input mono" value={resForm.endpoint} onChange={e => setResForm({ ...resForm, endpoint: e.target.value })} placeholder="grpc://card-core-svc/v1/Status" required/></label>
          <label className="field"><span className="muted-sm">超时 (ms) / 降级策略</span>
            <div className="row"><input className="input mono" type="number" style={{ maxWidth: 90 }} value={resForm.timeoutMs} onChange={e => setResForm({ ...resForm, timeoutMs: e.target.value })}/>
              <input className="input mono" value={resForm.fallback} onChange={e => setResForm({ ...resForm, fallback: e.target.value })}/></div></label>
        </div>
        <div><button type="submit" className="btn btn-sm btn-brand">加入解析器</button></div>
      </form>}
      <div className="table-scroll">
        <table className="tbl">
          <thead><tr><th>解析器 ID</th><th>绑定实时虚拟属性</th><th>联邦微服务 / 缓存端点</th><th>超时</th><th>降级策略</th>{!readOnly && onSaveObda && <th>操作</th>}</tr></thead>
          <tbody>{resolvers.length ? resolvers.map((r, idx) => <tr key={`${r.resolverId}-${idx}`}>
            <td className="mono"><strong>{r.resolverId}</strong></td>
            <td className="mono">{r.properties}</td>
            <td className="mono">{r.endpoint}</td>
            <td><Chip tone="blue">{r.timeoutMs} ms</Chip></td>
            <td className="muted-sm">{r.fallback}</td>
            {!readOnly && onSaveObda && <td><button type="button" className="btn btn-sm btn-danger-ghost" disabled={!!busy}
              onClick={() => { setResolvers(resolvers.filter((_, i) => i !== idx)); setDirty(true) }}>删除</button></td>}
          </tr>) : <tr><td colSpan={6} className="muted empty-state">当前本体暂无实时虚拟属性解析器配置。</td></tr>}</tbody>
        </table>
      </div>
    </section>

    <section className="card">
      <div className="card-head"><h2 className="card-title"><Icon name="shield"/>数据脱敏与 Session 身份强注入策略</h2></div>
      <div className="card-body grid-2">
        <div className="block form-stack tight">
          <strong>严禁进入大模型 Prompt 字段（L3/L4 脱敏）</strong>
          <div className="row wrap">{neverLlm.map(f => <Chip key={f} tone="red">{f}</Chip>)}</div>
          {!readOnly && onSaveObda && <input className="input mono" value={neverLlm.join(', ')} onChange={e => {
            setNeverLlm(e.target.value.split(/[,，、]+/).map(x => x.trim()).filter(Boolean)); setDirty(true)
          }} aria-label="脱敏字段列表"/>}
        </div>
        <div className="block form-stack tight">
          <strong>Session 强制注入字段（禁止采信模型输出）</strong>
          <div className="row wrap">{forced.map(f => <Chip key={f} tone="brand">{f}</Chip>)}</div>
          {!readOnly && onSaveObda && <input className="input mono" value={forced.join(', ')} onChange={e => {
            setForced(e.target.value.split(/[,，、]+/).map(x => x.trim()).filter(Boolean)); setDirty(true)
          }} aria-label="Session 强注入字段列表"/>}
        </div>
      </div>
    </section>
  </div>
}

export function MobileBankDebugView({ app, scenarioType = 'mbank-intent-benefits', answer, traceIndex, onTrace, onPickPrompt, onExecute, busy }) {
  const [selectedActions, setSelectedActions] = useState({})
  const [biometricOk, setBiometricOk] = useState(false)
  const [execResult, setExecResult] = useState(null)

  const quickPrompts = scenarioType === 'retail-credit-risk' ? [
    ['⛔ 55岁申请20年消费贷(红线拦截)', '客户张三55岁，月收入32000，申请20年期住宅抵押消费贷，能批吗？'],
    ['✅ 38岁申请15年抵押贷(合规通过)', '客户李四38岁，申请15年期抵押消费贷，押品评估200万贷120万，是否达标？'],
    ['⛔ 45岁申请12年纯信用贷(期限超限)', '客户王五45岁，申请12年期纯信用消费贷，能批吗？'],
  ] : scenarioType === 'corp-supply-chain' ? [
    ['⚡ 储能产业链2跳担保穿透与拓客', '排查储能核心企业华能储能的2跳担保圈风险传导，并推荐链属供应链金融拓客方案'],
    ['🏦 查询优质链属企业反向保理额度', '查看储能上游优质电芯供应商的反向保理预授信推荐'],
  ] : [
    ['🇯🇵 日本出境一句话多意图', '下周去日本玩，带哪张卡划算，把能领的权益领了，再看贵宾厅剩几次'],
    ['📱 买5000元手机最省钱', '买5000块苹果手机怎么付最省钱？'],
    ['⏰ 查临期与剩余权益', '帮我看看有哪些快过期的权益'],
    ['💱 出境顺便换10万日元', '下周去日本玩，带哪张卡划算，顺便换10万日元'],
  ]

  const sdui = answer?.sduiCard
  const actionItems = sdui?.actionItems || []

  // Sync default selections whenever a new answer arrives
  React.useEffect(() => {
    const init = {}
    for (const item of actionItems) {
      if (item.allowed && item.checked) init[item.actionId] = true
    }
    setSelectedActions(init)
    setBiometricOk(false)
    setExecResult(null)
  }, [answer?.id, answer?.answer])

  const checkedIds = actionItems.filter(i => i.allowed && selectedActions[i.actionId]).map(i => i.actionId)
  const hasL2 = actionItems.some(i => selectedActions[i.actionId] && i.riskLevel === 'L2_MEDIUM_SECURITY')

  const nodes = [
    ['双轨词典归一', 'Semantic Dict', answer?.matchedTerms?.length ? JSON.stringify(answer.matchedTerms, null, 2) : null],
    ['受限意图拆解', 'ONT-BIZ', answer?.explicitIntents?.length ? JSON.stringify(answer.explicitIntents, null, 2) : null],
    ['子图隐式扩展', 'OBDA + Graph', (answer?.implicitIntents?.length || answer?.prunedChecks?.length)
      ? JSON.stringify({ activatedImplicit: answer.implicitIntents, prunedChecks: answer.prunedChecks }, null, 2) : null],
    ['冲突图最优求解', 'Axiom R1~R3', answer?.solver ? JSON.stringify(answer.solver, null, 2) : null],
    ['Harness 编排', 'L0~L3 守卫', sdui ? JSON.stringify({ title: sdui.title, actions: actionItems, lastExecution: execResult }, null, 2) : null],
  ]
  const [traceTitle, , traceBody] = nodes[traceIndex] || nodes[0]

  async function runExecute() {
    if (!checkedIds.length) return
    const res = await onExecute(checkedIds, biometricOk)
    if (res) setExecResult(res)
  }

  return <div className="form-stack">
    <div className="row wrap">
      <span className="muted-sm">快捷测试句：</span>
      {quickPrompts.map(([label, text]) => <button key={label} type="button" className="btn btn-sm" disabled={!!busy} onClick={() => onPickPrompt(text)}>{label}</button>)}
    </div>

    <div className="dag-rail">
      {nodes.map(([label, engine, detail], i) => <button type="button" key={label} onClick={() => onTrace(i)}
        className={`dag-card ${traceIndex === i ? 'selected' : ''} ${detail ? 'st-ok' : 'st-idle'}`}>
        <strong>{i + 1}. {label}</strong><span className="muted-sm">{engine}</span>
      </button>)}
    </div>

    <div className="grid-12">
      <section className="card span-7">
        <div className="card-head">
          <h2 className="card-title">手机银行回复与 SDUI 动态办理卡片</h2>
          {answer?.executionMode && <Chip tone="brand">{answer.executionMode}</Chip>}
        </div>
        <div className="card-body form-stack">
          {!answer ? <p className="muted">选择上方快捷测试句或输入自然语言，点击「调试」体验「手机银行一句话办事」。</p> : <>
            <div className="answer-prose">{answer.answer}</div>
            {answer.options?.length > 0 && <div className="row wrap">
              {answer.options.map(opt => <button key={opt} type="button" className="btn btn-sm btn-brand" onClick={() => onPickPrompt(opt)}>{opt}</button>)}
            </div>}

            {sdui && <div className="sdui-card form-stack">
              <div className="between wrap">
                <strong>📱 {sdui.title}</strong>
                <Chip tone="blue">{sdui.customerSummary}</Chip>
              </div>

              {sdui.plans?.length > 0 && <div className="form-stack tight">
                {sdui.plans.map(plan => <div key={plan.rank} className={`sdui-plan ${plan.recommended ? 'best' : ''}`}>
                  <div className="between wrap">
                    <strong>{plan.recommended ? '🏆 推荐方案 · ' : '备选方案 · '}{plan.card}</strong>
                    <Chip tone={plan.recommended ? 'brand' : 'gray'}>{plan.stackRelation}</Chip>
                  </div>
                  <div className="sdui-formula">{plan.formula}</div>
                  <div className="muted-sm">{plan.extra}</div>
                </div>)}
                {answer.solver?.mutexNotes?.map((note, idx) => <div key={idx} className="muted-sm">🔒 {note}</div>)}
              </div>}

              {actionItems.length > 0 && <div className="form-stack tight">
                <strong>一键多选办理清单（受 Harness 四级风险守卫）</strong>
                {actionItems.map(item => {
                  const [tone, label] = riskBadge[item.riskLevel] || ['gray', item.riskLevel]
                  return <label key={item.actionId} className={`check-card ${selectedActions[item.actionId] ? 'checked' : ''} ${!item.allowed ? 'blocked' : ''}`}>
                    <input type="checkbox" disabled={!item.allowed || !!busy}
                      checked={!!selectedActions[item.actionId]}
                      onChange={e => setSelectedActions({ ...selectedActions, [item.actionId]: e.target.checked })}/>
                    <span className="form-stack tight" style={{ flex: 1 }}>
                      <span className="between wrap">
                        <strong>{item.title}</strong>
                        <Chip tone={item.allowed ? tone : 'red'}>{item.allowed ? label : '应用未授权 · Harness 拦截'}</Chip>
                      </span>
                      <small className="muted-sm">Pre-Hooks: {(item.preHooks || []).join(' · ')}</small>
                    </span>
                  </label>
                })}

                {hasL2 && <label className="sdui-bio row">
                  <input type="checkbox" checked={biometricOk} onChange={e => setBiometricOk(e.target.checked)}/>
                  <span>已完成手机银行原生指纹 / 人脸或短信验签（L2 境外通道开关必需）</span>
                </label>}

                <div className="between wrap">
                  <span className="muted-sm">已选 {checkedIds.length} 项待办理动作</span>
                  <button type="button" className="btn btn-brand" disabled={!!busy || !app || !checkedIds.length} onClick={runExecute}>
                    一键确认办理 ({checkedIds.length})
                  </button>
                </div>
              </div>}

              {execResult && <div className="sdui-receipt form-stack tight">
                <div className="between wrap">
                  <strong>✅ Harness 守卫执行回执</strong>
                  <span className="mono muted-sm">审计 Trace: {execResult.traceId}</span>
                </div>
                {execResult.receipts?.map(r => <div key={r.actionId} className="between wrap muted-sm">
                  <span>{r.status === 'succeeded' ? '✅' : r.status === 'handoff' ? '🔗' : '⛔'} <strong>{r.displayName}</strong> · {r.message}</span>
                  {r.serialNo && <span className="mono">{r.serialNo}</span>}
                </div>)}
              </div>}
            </div>}
          </>}
        </div>
      </section>

      <section className="card span-5">
        <div className="card-head"><h2 className="card-title">执行报文 · {traceTitle}</h2></div>
        <div className="card-body">
          <pre className="code-pre">{traceBody || '点击左侧「调试」并切换上方 5 个执行节点，查看每步结构化推理报文。'}</pre>
        </div>
      </section>
    </div>
  </div>
}
