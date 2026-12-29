import React, { useEffect, useRef, useState } from 'react'
import icons from './icons.js'
import { RULE_CATEGORIES, inferRuleCategory, getRuleCategoryMeta } from './rule-meta.js'

export const DICT_SUBS = [
  { id: 'terms', label: '基础业务术语', key: 'terms', createLabel: '新增术语',
    desc: '承接行内企业架构（EA）标准业务术语与口径映射，显式绑定对应基础概念，保障全行词面口径一致。' },
  { id: 'base-concepts', label: '基础概念', key: 'baseConcepts', createLabel: '新增基础概念',
    desc: '承接行内 EA 通用业务概念（参考 FIBO 标准），挂接定义性规则，作为各领域本体的标准对齐骨架。' },
  { id: 'synonyms', label: '同义词 / 歧义词', key: 'synonyms', createLabel: '新增词条',
    desc: '作为 EA 术语的口语黑话与消歧外挂层，聚合全局词库与各领域项目「统一语义」已确认词条。' },
  { id: 'domain-concepts', label: '领域概念', key: 'domainConcepts', createLabel: '新增领域概念',
    desc: '自动汇总各领域本体项目的实体 Schema，支持独立登记并一键晋升为基础概念回流全行标准。' },
  { id: 'standard-actions', label: '标准动作库', key: 'standardActions', createLabel: '新增标准动作',
    desc: '承接行内 EA 动作概念并补齐智能体执行契约（L0~L3 风险分级、鉴权方式与 Harness Pre-Hook 守卫），供本体建模一键引入。' },
  { id: 'common-rules', label: '通用规则库', key: 'commonRules', createLabel: '新增通用规则',
    desc: '承接行内 EA「定义性规则（结构/派生公式）」与「通用业务规则库（合规红线/领域通用口径）」，供本体建模继承与质检校验。' },
]

const synonymKinds = {
  alias: { label: '同义词', tone: 'brand' },
  related: { label: '近义词', tone: 'blue' },
  ambiguous: { label: '歧义词', tone: 'orange' },
}

const riskMeta = {
  L0_READ_ONLY: { label: 'L0 只读', tone: 'brand' },
  L1_LOW_WRITE: { label: 'L1 低危', tone: 'blue' },
  L2_MEDIUM_SECURITY: { label: 'L2 中危', tone: 'orange' },
  L3_HIGH_FINANCIAL: { label: 'L3 高危', tone: 'red' },
}

function Icon({ name, size = 'sm' }) {
  return <span className={`svg-icon ${size}`} aria-hidden="true">
    <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: icons[name] || '' }}/>
  </span>
}

function Chip({ tone = 'gray', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('zh-CN')
}

function DictModal({ title, busy, onClose, children }) {
  const dialog = useRef(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog className="modal-box" aria-labelledby="dict-modal-title" ref={dialog}
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <div className="modal-head">
      <strong id="dict-modal-title">{title}</strong>
      <button type="button" className="btn btn-sm btn-ghost" aria-label="关闭" disabled={busy} onClick={onClose}><Icon name="close"/></button>
    </div>
    {children}
  </dialog>
}

export function SemanticDictionary({
  sub,
  dictionary,
  busy,
  onCreate,
  onUpdate,
  onDelete,
  onPromote,
  onAdopt,
  onOpenProject,
  onExport,
  createSignal,
}) {
  const [query, setQuery] = useState('')
  const [filterA, setFilterA] = useState('全部')
  const [filterB, setFilterB] = useState('全部')
  const [editor, setEditor] = useState(null)
  const [modalError, setModalError] = useState('')

  useEffect(() => {
    setQuery('')
    setFilterA('全部')
    setFilterB('全部')
  }, [sub])

  useEffect(() => {
    if (createSignal > 0) {
      setModalError('')
      setEditor({ mode: 'create', sub, item: null })
    }
  }, [createSignal, sub])

  const meta = DICT_SUBS.find(item => item.id === sub) || DICT_SUBS[0]
  const rawList = dictionary?.[meta.key] || []
  const baseConcepts = dictionary?.baseConcepts || []
  const baseConceptNames = baseConcepts.map(item => item.name)
  const q = query.trim().toLowerCase()

  const tagsA = sub === 'terms'
    ? ['全部', ...new Set(rawList.map(item => item.tag).filter(Boolean))]
    : sub === 'base-concepts'
      ? ['全部', ...new Set(rawList.map(item => item.category).filter(Boolean))]
      : sub === 'synonyms'
        ? ['全部', 'alias', 'related', 'ambiguous']
        : sub === 'domain-concepts'
          ? ['全部', 'project', 'manual']
          : sub === 'standard-actions'
            ? ['全部', 'L0_READ_ONLY', 'L1_LOW_WRITE', 'L2_MEDIUM_SECURITY', 'L3_HIGH_FINANCIAL']
            : ['全部', ...RULE_CATEGORIES.map(c => c.id)]

  const tagsB = sub === 'synonyms'
    ? ['全部', 'global', 'project']
    : sub === 'domain-concepts'
      ? ['全部', '已发布', '构建中', '标准草案', '待晋升', '已晋升']
      : sub === 'standard-actions'
        ? ['全部', ...new Set(rawList.map(item => item.domain).filter(Boolean))]
        : sub === 'common-rules'
          ? ['全部', 'hard', 'soft']
          : []

  const filtered = rawList.filter(item => {
    if (sub === 'terms' && filterA !== '全部' && item.tag !== filterA) return false
    if (sub === 'base-concepts' && filterA !== '全部' && item.category !== filterA) return false
    if (sub === 'synonyms') {
      if (filterA !== '全部' && item.kind !== filterA) return false
      if (filterB !== '全部' && item.source !== filterB) return false
    }
    if (sub === 'domain-concepts') {
      if (filterA !== '全部' && item.source !== filterA) return false
      if (filterB !== '全部' && item.status !== filterB) return false
    }
    if (sub === 'standard-actions') {
      if (filterA !== '全部' && item.riskLevel !== filterA) return false
      if (filterB !== '全部' && item.domain !== filterB) return false
    }
    if (sub === 'common-rules') {
      if (filterA !== '全部' && inferRuleCategory(item) !== filterA) return false
      if (filterB === 'hard' && !item.hardConstraint) return false
      if (filterB === 'soft' && item.hardConstraint) return false
    }
    if (!q) return true
    const hay = [
      item.id, item.eaId, item.name, item.term, item.code, item.target, item.definition, item.context,
      item.tag, item.category, item.standardRef, item.parentConcept, item.projectName, item.conceptCode,
      item.conceptName, item.actionId, item.displayName, item.domain, item.targetConcept, item.ruleId,
      item.expression, item.description,
      ...(item.targets || []), ...(item.properties || []), ...(item.harnessPreHooks || []),
    ].filter(Boolean).join(' ').toLowerCase()
    return hay.includes(q)
  })

  function openEdit(item) {
    setModalError('')
    setEditor({ mode: 'edit', sub, item })
  }

  async function submitEditor(event) {
    event.preventDefault()
    setModalError('')
    const formData = new FormData(event.currentTarget)
    const data = Object.fromEntries(formData)
    const payload = { ...data }
    if (editor.sub === 'base-concepts' || editor.sub === 'domain-concepts') {
      payload.properties = (data.properties || '').split(/[,，、;\n]+/).map(v => v.trim()).filter(Boolean)
    }
    if (editor.sub === 'synonyms') {
      payload.targets = (data.targets || '').split(/[,，、;\n]+/).map(v => v.trim()).filter(Boolean)
    }
    if (editor.sub === 'standard-actions') {
      payload.harnessPreHooks = (data.harnessPreHooks || '').split(/[,，、;\n]+/).map(v => v.trim()).filter(Boolean)
    }
    if (editor.sub === 'common-rules') {
      payload.hardConstraint = formData.get('hardConstraint') === 'on'
    }
    try {
      if (editor.mode === 'create') {
        await onCreate(editor.sub, payload)
      } else {
        await onUpdate(editor.sub, editor.item.id, { ...payload, version: editor.item.version })
      }
      setEditor(null)
    } catch (err) {
      setModalError(err.message || '保存失败')
    }
  }

  function confirmDelete(item) {
    const label = item.name || item.displayName || item.term || item.id
    if (!window.confirm(`确定删除「${label}」吗？此操作无法撤销。`)) return
    void onDelete(sub, item.id)
  }

  const labelFilterA = value => {
    if (sub === 'synonyms') return { 全部: '全部类型', alias: '同义词', related: '近义词', ambiguous: '歧义词' }[value] || value
    if (sub === 'domain-concepts') return { 全部: '全部来源', project: '领域项目同步', manual: '独立维护' }[value] || value
    if (sub === 'standard-actions') return value === '全部' ? '全部风险级别' : (riskMeta[value]?.label || value)
    if (sub === 'common-rules') {
      if (value === '全部') return '全部规则分类'
      const cm = RULE_CATEGORIES.find(c => c.id === value)
      return cm ? `${cm.icon} ${cm.label}` : value
    }
    return value
  }
  const labelFilterB = value => {
    if (sub === 'synonyms') return { 全部: '全部来源', global: '全局词库', project: '领域项目确认' }[value] || value
    if (sub === 'standard-actions') return value === '全部' ? '全部领域' : value
    if (sub === 'common-rules') return { 全部: '全部约束级别', hard: '🔒 硬红线不可覆写', soft: '可特化规则' }[value] || value
    return value === '全部' ? '全部状态' : value
  }

  return <div className="page-scroll">
    <div className="container">
      <section className="card dict-banner">
        <div className="card-body between wrap">
          <div className="form-stack tight">
            <div className="row wrap">
              <strong>{meta.label}</strong>
              <Chip tone="brand">共 {rawList.length} 条</Chip>
              {sub === 'synonyms' && <Chip tone="blue">全局 {rawList.filter(x => x.source === 'global').length} · 项目 {rawList.filter(x => x.source === 'project').length}</Chip>}
              {sub === 'domain-concepts' && <Chip tone="blue">项目同步 {rawList.filter(x => x.source === 'project').length} · 独立维护 {rawList.filter(x => x.source === 'manual').length}</Chip>}
              {sub === 'common-rules' && <Chip tone="violet">定义性规则 {rawList.filter(x => x.ruleKind === 'definitional').length} · 业务规则 {rawList.filter(x => x.ruleKind === 'business').length}</Chip>}
            </div>
            <p className="muted-sm">{meta.desc}</p>
          </div>
          <div className="row wrap">
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={onExport}><Icon name="download" size="xs"/>导出标准资产 JSON</button>
            <button type="button" className="btn btn-sm btn-brand" disabled={!!busy} onClick={() => { setModalError(''); setEditor({ mode: 'create', sub, item: null }) }}>
              <Icon name="plus" size="xs"/>{meta.createLabel}
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="dict-toolbar between wrap">
          <div className="row wrap">
            <div className="dict-search">
              <Icon name="search" size="xs"/>
              <input type="text" value={query} onChange={event => setQuery(event.target.value)}
                placeholder="搜索名称、EA 标识、编码、表达式、释义或项目..." aria-label="搜索标准资产"/>
            </div>
            <div className="row wrap">
              {tagsA.map(tag => <button type="button" key={tag} className={`btn btn-sm ${filterA === tag ? 'btn-brand' : ''}`}
                onClick={() => setFilterA(tag)}>{labelFilterA(tag)}</button>)}
            </div>
            {tagsB.length > 0 && <div className="row wrap">
              {tagsB.map(tag => <button type="button" key={tag} className={`btn btn-sm ${filterB === tag ? 'btn-brand' : ''}`}
                onClick={() => setFilterB(tag)}>{labelFilterB(tag)}</button>)}
            </div>}
          </div>
          <span className="muted-sm">当前显示 {filtered.length} / {rawList.length} 条</span>
        </div>

        <div className="table-scroll">
          {sub === 'terms' && <table className="tbl">
            <thead><tr><th>术语名称 / EA 标识</th><th>关联基础概念</th><th>匹配方式</th><th>标准映射 / 口径目标</th><th>业务释义</th><th>标签</th><th>操作</th></tr></thead>
            <tbody>{filtered.length ? filtered.map(item => <tr key={item.id}>
              <td><strong>{item.name}</strong><div className="row wrap"><span className="mono muted-sm">{item.id}</span>{item.eaId && <Chip tone="indigo">{item.eaId}</Chip>}</div></td>
              <td>{item.conceptCode ? <Chip tone="brand">{item.conceptName || item.conceptCode}</Chip> : <span className="muted-sm">未绑定</span>}</td>
              <td><Chip tone={item.matchType === '正则' ? 'violet' : 'blue'}>{item.matchType || '文本'}</Chip></td>
              <td className="mono dict-target">{item.target}</td>
              <td className="dict-desc">{item.definition}</td>
              <td><Chip>{item.tag || '通用标准'}</Chip></td>
              <td><div className="row">
                <button type="button" className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => openEdit(item)} title="编辑"><Icon name="edit" size="xs"/></button>
                <button type="button" className="btn btn-sm btn-danger-ghost" disabled={!!busy} onClick={() => confirmDelete(item)} title="删除"><Icon name="trash" size="xs"/></button>
              </div></td>
            </tr>) : <tr><td colSpan={7} className="muted empty-state">暂无匹配的基础业务术语</td></tr>}</tbody>
          </table>}

          {sub === 'base-concepts' && <table className="tbl">
            <thead><tr><th>基础概念 / EA 标识</th><th>英文标识</th><th>来源 / 标准</th><th>分类</th><th>核心属性字段</th><th>定义性规则 / 引用</th><th>操作</th></tr></thead>
            <tbody>{filtered.length ? filtered.map(item => <tr key={item.id}>
              <td><strong>{item.name}</strong><div className="row wrap"><span className="mono muted-sm">{item.id}</span>{item.eaId && <Chip tone="indigo">{item.eaId}</Chip>}</div></td>
              <td className="mono">{item.code}</td>
              <td><div className="row wrap">
                <Chip tone={item.origin === 'EA_STANDARD' ? 'brand' : 'gray'}>{item.origin === 'EA_STANDARD' ? 'EA 主源' : (item.origin || '平台维护')}</Chip>
                {item.standardRef && <Chip tone="indigo">{item.standardRef}</Chip>}
              </div></td>
              <td><Chip tone="blue">{item.category || '通用基类'}</Chip></td>
              <td><div className="row wrap">{(item.properties || []).map(prop => <Chip key={prop}>{prop}</Chip>)}</div><div className="muted-sm">{item.definition}</div></td>
              <td><div className="row wrap">
                <Chip tone={item.definitionalRuleCount > 0 ? 'violet' : 'gray'}>定义规则 {item.definitionalRuleCount || 0}</Chip>
                <Chip tone={item.refCount > 0 ? 'brand' : 'gray'}>领域引用 {item.refCount || 0}</Chip>
              </div></td>
              <td><div className="row">
                <button type="button" className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => openEdit(item)} title="编辑"><Icon name="edit" size="xs"/></button>
                <button type="button" className="btn btn-sm btn-danger-ghost" disabled={!!busy} onClick={() => confirmDelete(item)} title="删除"><Icon name="trash" size="xs"/></button>
              </div></td>
            </tr>) : <tr><td colSpan={7} className="muted empty-state">暂无匹配的基础概念</td></tr>}</tbody>
          </table>}

          {sub === 'synonyms' && <table className="tbl">
            <thead><tr><th>词项 / 简称</th><th>语义类型</th><th>标准概念或消歧候选目标</th><th>来源</th><th>业务说明 / 消歧场景</th><th>操作</th></tr></thead>
            <tbody>{filtered.length ? filtered.map(item => {
              const kindMeta = synonymKinds[item.kind] || { label: item.kind, tone: 'gray' }
              return <tr key={item.id}>
                <td><strong>{item.term}</strong>{item.source === 'global' && <> <span className="mono muted-sm">{item.id}</span></>}</td>
                <td><Chip tone={kindMeta.tone}>{kindMeta.label}</Chip></td>
                <td><div className="row wrap">{(item.targets || []).map(target => <Chip key={target} tone={item.kind === 'ambiguous' ? 'amber' : 'brand'}>{target}</Chip>)}</div></td>
                <td>{item.source === 'global'
                  ? <Chip tone="gray">全局词库 · {item.tag || '通用'}</Chip>
                  : <button type="button" className="dict-link" disabled={!!busy} onClick={() => onOpenProject(item.projectId)}>
                      {item.projectName} · 修订 {item.revision}
                    </button>}</td>
                <td className="dict-desc">{item.context || '—'}</td>
                <td>{item.source === 'global'
                  ? <div className="row">
                      <button type="button" className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => openEdit(item)} title="编辑"><Icon name="edit" size="xs"/></button>
                      <button type="button" className="btn btn-sm btn-danger-ghost" disabled={!!busy} onClick={() => confirmDelete(item)} title="删除"><Icon name="trash" size="xs"/></button>
                    </div>
                  : item.adopted
                    ? <Chip tone="brand">已沉淀至全局</Chip>
                    : <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => onAdopt(item)}>沉淀至全局</button>}</td>
              </tr>
            }) : <tr><td colSpan={6} className="muted empty-state">暂无匹配的同义词或歧义词</td></tr>}</tbody>
          </table>}

          {sub === 'domain-concepts' && <table className="tbl">
            <thead><tr><th>领域概念</th><th>英文标识</th><th>归属基础概念</th><th>主键与属性字段</th><th>来源</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>{filtered.length ? filtered.map(item => <tr key={item.id}>
              <td><strong>{item.name}</strong>{item.source === 'manual' && <> <span className="mono muted-sm">{item.id}</span></>}</td>
              <td className="mono">{item.code}</td>
              <td>{item.parentConcept ? <Chip tone="blue">{item.parentConcept}</Chip> : <span className="muted-sm">未关联</span>}</td>
              <td><div className="row wrap">
                {item.primaryKey && <Chip tone="indigo">PK: {item.primaryKey}</Chip>}
                {(item.properties || []).filter(p => p !== item.primaryKey).map(prop => <Chip key={prop}>{prop}</Chip>)}
              </div></td>
              <td>{item.source === 'project'
                ? <button type="button" className="dict-link" disabled={!!busy} onClick={() => onOpenProject(item.projectId)}>
                    {item.projectName} · 修订 {item.revision}
                  </button>
                : <Chip tone="gray">独立维护</Chip>}</td>
              <td><Chip tone={{ 已发布: 'brand', 已晋升: 'violet', 构建中: 'amber', 待晋升: 'orange' }[item.status] || 'gray'}>{item.status}</Chip></td>
              <td><div className="row wrap">
                {!item.promoted && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => onPromote(item)} title="晋升为全行基础概念">
                  <Icon name="arrowUp" size="xs"/>晋升基础概念
                </button>}
                {item.source === 'manual' && <>
                  <button type="button" className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => openEdit(item)} title="编辑"><Icon name="edit" size="xs"/></button>
                  <button type="button" className="btn btn-sm btn-danger-ghost" disabled={!!busy} onClick={() => confirmDelete(item)} title="删除"><Icon name="trash" size="xs"/></button>
                </>}
              </div></td>
            </tr>) : <tr><td colSpan={7} className="muted empty-state">暂无匹配的领域概念。可在「本体建模」生成 Schema 或点击右上角新增。</td></tr>}</tbody>
          </table>}

          {sub === 'standard-actions' && <table className="tbl">
            <thead><tr><th>动作名称 / EA 标识</th><th>动作编码</th><th>业务领域 / 目标概念</th><th>风险等级与鉴权</th><th>Harness Pre-Hook 守卫</th><th>业务说明</th><th>操作</th></tr></thead>
            <tbody>{filtered.length ? filtered.map(item => {
              const rm = riskMeta[item.riskLevel] || { label: item.riskLevel, tone: 'gray' }
              return <tr key={item.id}>
                <td><strong>{item.displayName}</strong><div className="row wrap">{item.eaId && <Chip tone="indigo">{item.eaId}</Chip>}<Chip tone={item.origin === 'EA_STANDARD' ? 'brand' : 'gray'}>{item.origin === 'EA_STANDARD' ? 'EA 动作概念' : item.origin}</Chip></div></td>
                <td className="mono">{item.actionId}</td>
                <td><div className="row wrap"><Chip tone="blue">{item.domain}</Chip>{item.targetConcept && <Chip>{item.targetConcept}</Chip>}</div></td>
                <td><Chip tone={rm.tone}>{rm.label}</Chip><div className="mono muted-sm">{item.authMethod}</div></td>
                <td><div className="row wrap">{(item.harnessPreHooks || []).map(h => <Chip key={h}>{h}</Chip>)}</div></td>
                <td className="dict-desc">{item.description || '—'}</td>
                <td><div className="row">
                  <button type="button" className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => openEdit(item)} title="编辑"><Icon name="edit" size="xs"/></button>
                  <button type="button" className="btn btn-sm btn-danger-ghost" disabled={!!busy} onClick={() => confirmDelete(item)} title="删除"><Icon name="trash" size="xs"/></button>
                </div></td>
              </tr>
            }) : <tr><td colSpan={7} className="muted empty-state">暂无匹配的标准动作概念</td></tr>}</tbody>
          </table>}

          {sub === 'common-rules' && <table className="tbl">
            <thead><tr><th>规则名称 / EA 标识</th><th>规则分类与约束</th><th>领域 / 关联概念</th><th>确定性规则表达式</th><th>规则说明</th><th>操作</th></tr></thead>
            <tbody>{filtered.length ? filtered.map(item => {
              const cMeta = getRuleCategoryMeta(item)
              return <tr key={item.id}>
                <td><strong>{item.name}</strong><div className="row wrap"><span className="mono muted-sm">{item.ruleId}</span>{item.eaId && <Chip tone="indigo">{item.eaId}</Chip>}</div></td>
                <td><div className="row wrap">
                  <Chip tone={cMeta.tone}>{cMeta.icon} {cMeta.label}</Chip>
                  <Chip tone={item.hardConstraint ? 'red' : 'gray'}>{item.hardConstraint ? '🔒 硬红线' : '可特化'}</Chip>
                </div></td>
                <td><div className="row wrap"><Chip>{item.domain}</Chip>{item.targetConcept && <Chip tone="brand">{item.targetConcept}</Chip>}</div></td>
                <td className="mono dict-target">{item.expression}</td>
                <td className="dict-desc">{item.description}</td>
                <td><div className="row">
                  <button type="button" className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => openEdit(item)} title="编辑"><Icon name="edit" size="xs"/></button>
                  <button type="button" className="btn btn-sm btn-danger-ghost" disabled={!!busy} onClick={() => confirmDelete(item)} title="删除"><Icon name="trash" size="xs"/></button>
                </div></td>
              </tr>
            }) : <tr><td colSpan={6} className="muted empty-state">暂无匹配的通用规则</td></tr>}</tbody>
          </table>}
        </div>
      </section>
    </div>

    {editor && <DictModal title={`${editor.mode === 'create' ? '新增' : '编辑'}${meta.label}`} busy={!!busy} onClose={() => setEditor(null)}>
      <form onSubmit={submitEditor}>
        <div className="modal-body">
          {editor.sub === 'terms' && <>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">术语名称</span>
                <input className="input" name="name" defaultValue={editor.item?.name || ''} placeholder="例如：标准年费" required/></label>
              <label className="field"><span className="muted-sm">EA 术语标识（可选）</span>
                <input className="input mono" name="eaId" defaultValue={editor.item?.eaId || ''} placeholder="例如：EA-TERM-011"/></label>
            </div>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">关联基础概念（EA 概念绑定）</span>
                <select className="select" name="conceptCode" defaultValue={editor.item?.conceptCode || ''}>
                  <option value="">暂不绑定</option>
                  {baseConcepts.map(bc => <option key={bc.code} value={bc.code}>{bc.name} ({bc.code})</option>)}
                </select></label>
              <label className="field"><span className="muted-sm">匹配方式</span>
                <select className="select" name="matchType" defaultValue={editor.item?.matchType || '文本'}>
                  <option value="文本">文本</option><option value="正则">正则</option>
                </select></label>
            </div>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">标准映射 / 口径目标</span>
                <input className="input mono" name="target" defaultValue={editor.item?.target || ''} placeholder="例如：FeeItem.standardFee" required/></label>
              <label className="field"><span className="muted-sm">分类标签</span>
                <input className="input" name="tag" defaultValue={editor.item?.tag || '费用口径'} placeholder="例如：费用口径、风控指标"/></label>
            </div>
            <label className="field"><span className="muted-sm">业务释义</span>
              <textarea className="textarea" name="definition" rows="3" defaultValue={editor.item?.definition || ''} placeholder="填写标准的业务定义与口径说明" required/></label>
          </>}

          {editor.sub === 'base-concepts' && <>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">基础概念名称</span>
                <input className="input" name="name" defaultValue={editor.item?.name || ''} placeholder="例如：银行产品" required/></label>
              <label className="field"><span className="muted-sm">英文标识（Code）</span>
                <input className="input mono" name="code" defaultValue={editor.item?.code || ''} placeholder="例如：BankProduct" required/></label>
            </div>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">EA 概念标识（可选）</span>
                <input className="input mono" name="eaId" defaultValue={editor.item?.eaId || ''} placeholder="例如：EA-CON-007"/></label>
              <label className="field"><span className="muted-sm">概念分类</span>
                <input className="input" name="category" defaultValue={editor.item?.category || '产品基类'} placeholder="例如：产品基类、参与人"/></label>
            </div>
            <label className="field"><span className="muted-sm">行业参考标准（可选）</span>
              <input className="input mono" name="standardRef" defaultValue={editor.item?.standardRef || ''} placeholder="例如：fibo:FinancialProduct"/></label>
            <label className="field"><span className="muted-sm">核心属性字段（逗号分隔）</span>
              <input className="input mono" name="properties" defaultValue={(editor.item?.properties || []).join(', ')} placeholder="productId, productName, status"/></label>
            <label className="field"><span className="muted-sm">概念定义</span>
              <textarea className="textarea" name="definition" rows="3" defaultValue={editor.item?.definition || ''} placeholder="说明该基础概念的抽象语义与复用范围" required/></label>
          </>}

          {editor.sub === 'synonyms' && <>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">词项 / 简称 / 俗称</span>
                <input className="input" name="term" defaultValue={editor.item?.term || ''} placeholder="例如：副卡、白金卡" required/></label>
              <label className="field"><span className="muted-sm">语义类型</span>
                <select className="select" name="kind" defaultValue={editor.item?.kind || 'alias'}>
                  <option value="alias">同义词（自动归一化）</option>
                  <option value="related">近义词（检索扩展）</option>
                  <option value="ambiguous">歧义词（需追问消歧）</option>
                </select></label>
            </div>
            <label className="field"><span className="muted-sm">标准概念或消歧候选目标（逗号分隔；歧义词至少 2 项）</span>
              <input className="input" name="targets" defaultValue={(editor.item?.targets || []).join('、')} placeholder="例如：标准白金精英版、标准白金高端版" required/></label>
            <label className="field"><span className="muted-sm">分类标签</span>
              <input className="input" name="tag" defaultValue={editor.item?.tag || '业务通用'} placeholder="例如：信用卡、卡种消歧"/></label>
            <label className="field"><span className="muted-sm">业务说明 / 消歧场景</span>
              <textarea className="textarea" name="context" rows="3" defaultValue={editor.item?.context || ''} placeholder="说明该词项的业务上下文与消歧依据"/></label>
          </>}

          {editor.sub === 'domain-concepts' && <>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">领域概念名称</span>
                <input className="input" name="name" defaultValue={editor.item?.name || ''} placeholder="例如：信用卡产品" required/></label>
              <label className="field"><span className="muted-sm">英文标识（Code）</span>
                <input className="input mono" name="code" defaultValue={editor.item?.code || ''} placeholder="例如：CreditCardProduct" required/></label>
            </div>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">归属基础概念</span>
                <select className="select" name="parentConcept" defaultValue={editor.item?.parentConcept || ''}>
                  <option value="">暂不关联</option>
                  {baseConceptNames.map(name => <option key={name} value={name}>{name}</option>)}
                </select></label>
              <label className="field"><span className="muted-sm">状态</span>
                <select className="select" name="status" defaultValue={editor.item?.status || '标准草案'}>
                  <option value="标准草案">标准草案</option>
                  <option value="待晋升">待晋升</option>
                  <option value="已发布">已发布</option>
                </select></label>
            </div>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">主键字段</span>
                <input className="input mono" name="primaryKey" defaultValue={editor.item?.primaryKey || 'id'}/></label>
              <label className="field"><span className="muted-sm">属性字段（逗号分隔）</span>
                <input className="input mono" name="properties" defaultValue={(editor.item?.properties || []).join(', ')} placeholder="productId, cardTier, primaryFee"/></label>
            </div>
            <label className="field"><span className="muted-sm">领域说明</span>
              <textarea className="textarea" name="definition" rows="3" defaultValue={editor.item?.definition || ''} placeholder="说明该领域概念适用的业务条线及属性含义"/></label>
          </>}

          {editor.sub === 'standard-actions' && <>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">动作名称</span>
                <input className="input" name="displayName" defaultValue={editor.item?.displayName || ''} placeholder="例如：修改银行卡境外交易通道开关" required/></label>
              <label className="field"><span className="muted-sm">动作编码（actionId）</span>
                <input className="input mono" name="actionId" defaultValue={editor.item?.actionId || ''} placeholder="例如：ACT_SET_OVERSEAS_SWITCH" required/></label>
            </div>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">EA 动作标识（可选）</span>
                <input className="input mono" name="eaId" defaultValue={editor.item?.eaId || ''} placeholder="例如：EA-ACT-009"/></label>
              <label className="field"><span className="muted-sm">业务领域</span>
                <input className="input" name="domain" defaultValue={editor.item?.domain || '全行通用'} placeholder="例如：手机银行 / 权益、零售信贷"/></label>
            </div>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">作用基础概念</span>
                <select className="select" name="targetConcept" defaultValue={editor.item?.targetConcept || '银行产品'}>
                  {baseConceptNames.map(name => <option key={name} value={name}>{name}</option>)}
                </select></label>
              <label className="field"><span className="muted-sm">风险等级（L0~L3）</span>
                <select className="select" name="riskLevel" defaultValue={editor.item?.riskLevel || 'L1_LOW_WRITE'}>
                  <option value="L0_READ_ONLY">L0 只读（自动执行）</option>
                  <option value="L1_LOW_WRITE">L1 低危（一键确认）</option>
                  <option value="L2_MEDIUM_SECURITY">L2 中危（生物识别/短信验签）</option>
                  <option value="L3_HIGH_FINANCIAL">L3 高危（跳转原生交易页）</option>
                </select></label>
            </div>
            <label className="field"><span className="muted-sm">Harness Pre-Hook 守卫规则（逗号分隔）</span>
              <input className="input mono" name="harnessPreHooks" defaultValue={(editor.item?.harnessPreHooks || []).join(', ')} placeholder="VERIFY_CARD_OWNERSHIP, GENERATE_IDEMPOTENCY_KEY"/></label>
            <label className="field"><span className="muted-sm">动作业务说明</span>
              <textarea className="textarea" name="description" rows="2" defaultValue={editor.item?.description || ''} placeholder="描述该标准动作的业务语义、前置条件与安全边界"/></label>
          </>}

          {editor.sub === 'common-rules' && <>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">规则名称</span>
                <input className="input" name="name" defaultValue={editor.item?.name || ''} placeholder="例如：零售贷款年龄+期限≤70岁红线" required/></label>
              <label className="field"><span className="muted-sm">EA 规则标识（可选）</span>
                <input className="input mono" name="eaId" defaultValue={editor.item?.eaId || ''} placeholder="例如：EA-BR-007"/></label>
            </div>
            <div className="grid-3">
              <label className="field"><span className="muted-sm">所属规则分类</span>
                <select className="select" name="ruleCategory" defaultValue={editor.item ? inferRuleCategory(editor.item) : 'constraint'}>
                  {RULE_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.icon} {c.label}</option>)}
                </select></label>
              <label className="field"><span className="muted-sm">EA 规则口径</span>
                <select className="select" name="ruleKind" defaultValue={editor.item?.ruleKind || 'business'}>
                  <option value="definitional">定义性规则（结构约束 / 派生公式）</option>
                  <option value="business">通用业务规则（准入 / 额度 / 合规红线）</option>
                </select></label>
              <label className="field"><span className="muted-sm">适用领域</span>
                <input className="input" name="domain" defaultValue={editor.item?.domain || '全行通用'} placeholder="例如：全行通用、零售信贷、对公授信"/></label>
            </div>
            <div className="grid-2">
              <label className="field"><span className="muted-sm">规则编码（ruleId）</span>
                <input className="input mono" name="ruleId" defaultValue={editor.item?.ruleId || ''} placeholder="留空自动生成"/></label>
              <label className="field"><span className="muted-sm">关联基础概念</span>
                <select className="select" name="targetConcept" defaultValue={editor.item?.targetConcept || ''}>
                  <option value="">全行通用</option>
                  {baseConceptNames.map(name => <option key={name} value={name}>{name}</option>)}
                </select></label>
            </div>
            <label className="field"><span className="muted-sm">确定性表达式 / 判定逻辑</span>
              <input className="input mono" name="expression" defaultValue={editor.item?.expression || ''} placeholder="例如：customer.age + loan.term_years <= 70" required/></label>
            <label className="field"><span className="muted-sm">规则释义与治理说明</span>
              <textarea className="textarea" name="description" rows="2" defaultValue={editor.item?.description || ''} placeholder="说明该规则的业务口径与拦截/派生语义" required/></label>
            <label className="row muted-sm">
              <input type="checkbox" name="hardConstraint" defaultChecked={editor.item ? editor.item.hardConstraint !== false : true}/>
              标记为「全行硬红线（下层领域本体严禁覆写，质检自动阻断）」
            </label>
          </>}

          {modalError && <p className="feedback-error" role="alert">{modalError}</p>}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" disabled={!!busy} onClick={() => setEditor(null)}>取消</button>
          <button type="submit" className="btn btn-brand" disabled={!!busy}>保存</button>
        </div>
      </form>
    </DictModal>}
  </div>
}
