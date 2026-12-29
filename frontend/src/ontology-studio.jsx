import React, { useEffect, useMemo, useState } from 'react'
import icons from './icons.js'
import { StructureEditor } from './structure.jsx'
import { InstanceGraph } from './instance-graph.jsx'
import { RulesAxiomsEditor, IntentsActionsEditor, ObdaMappingView } from './modeling-extras.jsx'
import { OntologyPanoramaWorkspace } from './ontology-panorama.jsx'

function RequirementFile({ name, text, note }) {
  const dialog = React.useRef(null)
  function download() {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    link.download = /[.]txt$/i.test(name) ? name : name + '.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return <>
    <button type="button" className="file-name requirement-open" onClick={() => dialog.current.showModal()}>
      <Icon name="fileText"/>{name} · 查看文本
    </button>
    <dialog ref={dialog} className="requirement-preview" aria-label={name}>
      <div className="between">
        <strong style={{overflowWrap:'anywhere'}}>{name}</strong>
        <button type="button" className="btn btn-sm" onClick={() => dialog.current.close()}>关闭</button>
      </div>
      {text ? <>
        <p className="muted-sm">{note}</p>
        <pre>{text}</pre>
        <button type="button" className="btn btn-brand" onClick={download}>下载文本</button>
      </> : <p>项目中没有保存可供预览的文本。</p>}
    </dialog>
  </>
}

function RequirementFiles({ project }) {
  const files = project.attachments || []
  const upload = project.uploadedRequirementText
  return <>
    {(upload || !files.length) && project.filename && <RequirementFile name={project.filename}
      text={upload || project.requirement} note={upload ? '上传时保存的需求文本' : '项目保存的需求文本，可能与最初上传的文件不同。'}/>}
    {files.map((file, index) => {
      const text = file.id && project.chunks?.filter(c => c.documentId === file.id)
        .map(c => c.text).filter(t => t && t !== '附件文件：' + file.filename).join('\n\n')
      return <RequirementFile key={file.id || index} name={file.filename} text={text || file.preview}
        note={text ? '以下为系统解析并保存的文本，可能不含全部内容和原始排版。' : '仅保留了部分预览文本。'}/>
    })}
  </>
}

function Icon({ name, size = 'sm' }) {
  return <span className={`svg-icon ${size}`} aria-hidden="true">
    <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: icons[name] || '' }}/>
  </span>
}

function Chip({ tone = 'gray', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

const STUDIO_STAGES = [
  { id: 1, title: '需求与场景梳理', sub: '需求描述 · 知识库 · 层级范围' },
  { id: 2, title: '核心概念与规则', sub: '领域本体 · 对象/关系/规则' },
  { id: 3, title: '术语对齐与消歧', sub: '领域语义 · 同义/口语/歧义' },
  { id: 4, title: '业务编排与动作', sub: '业务本体 · 意图/L0~L3守卫', layerKey: 'business' },
  { id: 5, title: '数据来源与脱敏', sub: '数据本体 · 台账/实时接口', layerKey: 'data' },
  { id: 6, title: '本体全貌总览', sub: 'TBox骨架 · ABox实例 · 对照', panorama: true },
  { id: 7, title: '质检复检与调试', sub: 'EA红线 · 专家签批 · 回归' },
  { id: 8, title: '实例验证与发布', sub: '实例图谱 · 发布与绑定' },
]

const RISK_META = {
  L0_READ_ONLY: { short: 'L0 只读', tone: 'brand', color: '#0E7452', bg: '#ECFDF5' },
  L1_LOW_WRITE: { short: 'L1 低危', tone: 'blue', color: '#2563EB', bg: '#EFF6FF' },
  L2_MEDIUM_SECURITY: { short: 'L2 中危', tone: 'orange', color: '#EA580C', bg: '#FFF7ED' },
  L3_HIGH_FINANCIAL: { short: 'L3 高危', tone: 'red', color: '#DC2626', bg: '#FEF2F2' },
}

function toYaml(value, indent = 0) {
  const pad = '  '.repeat(indent)
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  if (typeof value === 'string') {
    if (value === '' || /[:#\n"{}[\],&*!?|>%@`]/.test(value) || value.trim() !== value) {
      return JSON.stringify(value)
    }
    return value
  }
  if (Array.isArray(value)) {
    if (!value.length) return '[]'
    return value.map(item => {
      if (item && typeof item === 'object') {
        const lines = toYaml(item, indent + 1).split('\n')
        return `${pad}- ${lines[0].trimStart()}${lines.length > 1 ? '\n' + lines.slice(1).join('\n') : ''}`
      }
      return `${pad}- ${toYaml(item, indent + 1)}`
    }).join('\n')
  }
  const entries = Object.entries(value)
  if (!entries.length) return '{}'
  return entries.map(([k, v]) => {
    if (v && typeof v === 'object' && (!Array.isArray(v) ? Object.keys(v).length > 0 : v.length > 0)) {
      return `${pad}${k}:\n${toYaml(v, indent + 1)}`
    }
    return `${pad}${k}: ${toYaml(v, indent + 1)}`
  }).join('\n')
}

function computeProgress(project, currentInstance) {
  if (project.stage >= 7) return 100
  if (currentInstance?.state === 'completed') return 92
  if (project.stage === 6) return 82
  if (project.stage === 5) return 72
  if (project.stage === 4) return 62
  if (project.stage === 3) return 50
  if (project.stage === 2) return 38
  if (project.draft?.entities?.length) return 26
  return 13
}

function initialStudioStage(project) {
  if (!project.draft?.entities?.length) return 1
  if (project.stage === 7) return 6
  if (project.stage === 6) return 8
  if (project.stage >= 3) return 7
  if (project.stage === 2) return 3
  return 2
}

export function OntologyStudio({
  project,
  releases,
  dictionary,
  structure,
  dirtyStructure,
  onChangeStructure,
  onResetStructure,
  onSaveStructure,
  docs,
  samples,
  onChangeSamples,
  onLoadDocs,
  onUploadRequirement,
  terms,
  onChangeTerms,
  busy,
  agentReady,
  mode,
  localScenario,
  abstractSchema,
  currentInstance,
  currentGraph,
  instanceError,
  onStartInstances,
  onBindInstances,
  useScenarioInstances,
  onViewInstances,
  onAction,
  onAdvanceAndSemantic,
  onExportSchema,
  onCreateReviewDraft,
  onBack,
  onOpenInfo,
  onOpenDict,
  onGoToApps,
  onDownloadJson,
  renderReviewChat,
  renderAgentPreview,
  renderQualityFinding,
  renderExpertSnapshot,
  renderEditDiff,
  renderDocumentList,
  renderSourceDetails,
  qualityFocus,
  onLocateQuality,
  editingDraft,
  onToggleEditingDraft,
  draftText,
  onChangeDraftText,
  onSaveRawDraft,
  initialStageOverride = null,
  api = null,
  sources = [],
  source = '',
  collections = [],
  collection = '',
  onSelectSource,
  onSelectCollection,
  market = { mcpTools: [], skills: [], kbLibraries: [] },
  onOpenMarket,
}) {
  const [studioStage, setStudioStage] = useState(() => initialStageOverride || initialStudioStage(project))
  const [railHidden, setRailHidden] = useState(false)
  const [treeNode, setTreeNode] = useState('entities') // entities|relations|rules|terms|scenarios|intents|actions|guards|tables|resolvers|security
  const [viewMode, setViewMode] = useState('graph') // graph|edit|yaml
  const [specFormat, setSpecFormat] = useState('yaml')
  const [selectedEl, setSelectedEl] = useState(null) // { kind: 'entity'|'action'|'resolver'|'intent', id }
  const [showRuns, setShowRuns] = useState(false)
  const [showTodos, setShowTodos] = useState(false)
  const [govTab, setGovTab] = useState('quality') // quality|review|debug
  const [copiedSpec, setCopiedSpec] = useState(false)
  const [reqDraft, setReqDraft] = useState(() => project.requirement || project.background || '')

  const binding = project.instanceBinding || (project.sourceId && project.collectionId ? project : null)
  const [mountSource, setMountSource] = useState('')
  const [mountLibrary, setMountLibrary] = useState('')
  const [mountOptions, setMountOptions] = useState([])
  const [mountMessage, setMountMessage] = useState('')
  useEffect(() => {
    setMountSource('')
    setMountLibrary('')
  }, [project.id, project.instanceBinding?.id])
  useEffect(() => {
    let cancelled = false
    setMountOptions([])
    setMountLibrary('')
    setMountMessage('')
    if (!mountSource) return
    setMountMessage('正在读取知识空间…')
    api(`/sources/${mountSource}/collections`).then(rows => {
      if (cancelled) return
      setMountOptions(rows)
      setMountMessage(rows.length ? '' : '该连接没有可读取的文档库')
      if (rows.length === 1) setMountLibrary(rows[0].id)
    }).catch(error => { if (!cancelled) setMountMessage(error.message) })
    return () => { cancelled = true }
  }, [mountSource])

  // Keep stage & requirement editor synced when project changes
  useEffect(() => {
    setStudioStage(initialStageOverride || initialStudioStage(project))
    setSelectedEl(null)
    setReqDraft(project.requirement || project.background || '')
  }, [project.id, initialStageOverride])

  useEffect(() => {
    if (project.requirement && project.requirement !== reqDraft && project.filename) {
      setReqDraft(project.requirement)
    }
  }, [project.requirement, project.filename])

  useEffect(() => {
    if (project.stage === 3) setGovTab('quality')
    else if (project.stage === 4) setGovTab('review')
    else if (project.stage === 5) setGovTab('debug')
  }, [project.stage])

  const entities = structure.entities || []
  const relations = structure.relations || []
  const rules = project.draft?.rules || []
  const cards = project.draft?.cards || []
  const axioms = project.draft?.axioms || []
  const intents = project.draft?.intents || []
  const contracts = project.draft?.actionContracts || []
  const scenarioTemplates = project.draft?.scenarioTemplates || []
  const obda = project.draft?.obda || {}
  const staticMaps = obda.staticGraphMappings || []
  const resolvers = obda.federatedVirtualResolvers || []
  const neverLlm = obda.securityPolicy?.neverExposeToLlm || []
  const forcedFields = obda.securityPolicy?.sessionForcedFields || []
  const displayTerms = project.confirmedTerms?.length ? project.confirmedTerms : (project.terms || project.draft?.seedTerms || [])

  // Flexible layer scope: domain is always enabled; business & data are optional!
  const enabledLayers = useMemo(() => {
    if (project.enabledLayers && typeof project.enabledLayers === 'object') {
      return {
        domain: true,
        business: Boolean(project.enabledLayers.business),
        data: Boolean(project.enabledLayers.data),
      }
    }
    return {
      domain: true,
      business: Boolean(intents.length || contracts.length || scenarioTemplates.length),
      data: Boolean(staticMaps.length || resolvers.length || neverLlm.length),
    }
  }, [project.enabledLayers, intents.length, contracts.length, scenarioTemplates.length, staticMaps.length, resolvers.length, neverLlm.length])

  const visibleStages = useMemo(() => (
    STUDIO_STAGES
      .filter(st => !st.layerKey || enabledLayers[st.layerKey])
      .map((st, idx) => ({ ...st, displayNum: idx + 1, displayTitle: `${idx + 1}. ${st.title}` }))
  ), [enabledLayers])

  function toggleOptionalLayer(key) {
    if (project.stage === 7 || busy) return
    const next = { ...enabledLayers, [key]: !enabledLayers[key] }
    onAction('config', `更新建模层级（${key === 'business' ? '业务本体' : '数据本体'}）`, { enabledLayers: next })
  }

  // Live cross-layer consistency lints (bottom validator bar + todo list)
  const liveAlerts = useMemo(() => {
    const list = []
    if (project.stage < 7 && !entities.length) {
      list.push({ id: 'no-entities', severity: 'warn', stage: 1, node: 'entities',
        text: '尚未生成核心实体对象，请先在「1. 需求与场景梳理」完成构建。' })
    }
    if (project.stage === 2 && !project.confirmedTerms?.length) {
      list.push({ id: 'terms-pending', severity: 'warn', stage: 3, node: 'terms',
        text: '语义候选待确认：请前往「3. 术语对齐与消歧」核对并确认双轨词条。' })
    }
    const pendingIssues = (project.issues || []).filter(i => i.status === 'pending').length
    if (pendingIssues > 0) {
      list.push({ id: 'quality-pending', severity: 'warn', stage: 7, node: 'quality',
        text: `质检清单还有 ${pendingIssues} 条待处理项，请在「7. 质检复检与调试」逐项采纳或忽略。` })
    }
    for (const r of relations) {
      if (r.code === 'MUTUALLY_EXCLUSIVE_WITH' && r.cardinality !== 'N:N') {
        list.push({ id: `mutex-${r.id}`, severity: 'error', stage: 2, node: 'relations',
          text: `EA 定义性规则 EA-DR-005：互斥关系「${r.name}」基数应为 N:N（当前 ${r.cardinality}）。` })
      }
    }
    for (const c of contracts) {
      if ((c.riskLevel === 'L2_MEDIUM_SECURITY' || c.riskLevel === 'L3_HIGH_FINANCIAL') && !(c.harnessPreHooks?.length)) {
        list.push({ id: `guard-${c.actionId}`, severity: 'error', stage: 4, node: 'actions',
          text: `EA 硬红线 EA-BR-002：高风险动作「${c.displayName}」缺少 Harness Pre-Hook 守卫规则。` })
      }
    }
    return list
  }, [project.stage, project.confirmedTerms, project.issues, entities, relations, contracts, resolvers])

  const progressPct = computeProgress(project, currentInstance)
  const isModelingStage = studioStage >= 2 && studioStage <= 5

  // Select stage smoothly and focus its matching tree layer
  function goStage(id) {
    if (dirtyStructure && id !== 2 && !window.confirm('当前有未保存的实体或关系修改，切换将放弃未保存内容，确定继续吗？')) return
    if (dirtyStructure && id !== 2) onResetStructure()
    setStudioStage(id)
    if (id === 2) { setTreeNode('entities'); setViewMode(abstractSchema ? 'graph' : 'edit') }
    if (id === 3) { setTreeNode('terms'); setViewMode('edit') }
    if (id === 4) { setTreeNode('actions'); setViewMode(contracts.length || intents.length ? 'graph' : 'edit') }
    if (id === 5) { setTreeNode('resolvers'); setViewMode(staticMaps.length || resolvers.length ? 'graph' : 'edit') }
  }

  function pickTreeNode(layerStage, node, preferredView) {
    setStudioStage(layerStage)
    setTreeNode(node)
    if (preferredView) setViewMode(preferredView)
    else if (node === 'terms') setViewMode('edit')
  }

  function jumpToNextStage() {
    const idx = visibleStages.findIndex(s => s.id === studioStage)
    if (idx >= 0 && idx < visibleStages.length - 1) {
      goStage(visibleStages[idx + 1].id)
    }
  }

  // Active inspected element (Right Inspector)
  const inspected = useMemo(() => {
    if (selectedEl?.kind === 'action') {
      const act = contracts.find(c => c.actionId === selectedEl.id)
      if (act) return { kind: 'action', item: act }
    }
    if (selectedEl?.kind === 'resolver') {
      const res = resolvers.find(r => r.resolverId === selectedEl.id)
      if (res) return { kind: 'resolver', item: res }
    }
    if (selectedEl?.kind === 'entity') {
      const ent = entities.find(e => e.id === selectedEl.id)
      if (ent) return { kind: 'entity', item: ent }
    }
    if (studioStage === 4 && contracts.length) return { kind: 'action', item: contracts[0] }
    if (studioStage === 5 && resolvers.length) return { kind: 'resolver', item: resolvers[0] }
    if (entities.length) return { kind: 'entity', item: entities[0] }
    return null
  }, [selectedEl, studioStage, entities, contracts, resolvers])

  // Compute cross-layer lineage references for inspected element
  const lineage = useMemo(() => {
    if (!inspected) return { metrics: [], refs: [] }
    if (inspected.kind === 'entity') {
      const e = inspected.item
      const rels = relations.filter(r => r.sourceId === e.id || r.targetId === e.id)
      const matchedRules = rules.filter(r => JSON.stringify(r).includes(e.name) || JSON.stringify(r).includes(e.code)
        || (e.properties || []).some(p => JSON.stringify(r).includes(p)))
      const matchedActions = contracts.filter(c => {
        const hay = `${c.displayName} ${c.actionId} ${(c.harnessPreHooks || []).join(' ')}`.toLowerCase()
        return hay.includes(e.code.toLowerCase()) || (e.code === 'CardAccount' && hay.includes('card'))
          || (e.code === 'Benefit' && (hay.includes('benefit') || hay.includes('insurance')))
          || (e.code === 'Customer' && hay.includes('cust'))
      })
      const matchedTables = staticMaps.filter(m => m.objectId === e.id || m.objectName === e.name)
      const matchedResolvers = resolvers.filter(r => (e.virtualProperties || []).some(vp => (r.properties || '').includes(vp)))

      const refs = [
        ...rels.slice(0, 3).map(r => ({ badge: '领域关系', label: `${r.name} (${r.code})`, stage: 2, node: 'relations', view: 'edit' })),
        ...matchedRules.slice(0, 2).map(r => ({ badge: '业务规则', label: `${r.id} · ${r.name}`, stage: 2, node: 'rules', view: 'edit' })),
        ...matchedActions.slice(0, 3).map(c => ({ badge: '业务动作', label: `${c.actionId} · ${c.displayName}`, stage: 4, node: 'actions', view: 'edit', select: { kind: 'action', id: c.actionId } })),
        ...matchedTables.map(m => ({ badge: '静态表', label: m.sourceTable, stage: 5, node: 'tables', view: 'edit' })),
        ...matchedResolvers.map(r => ({ badge: '实时接口', label: r.resolverId, stage: 5, node: 'resolvers', view: 'edit', select: { kind: 'resolver', id: r.resolverId } })),
      ]
      return {
        layerTag: '领域层 · 实体对象',
        title: e.code,
        subtitle: e.name,
        extraTag: e.securityLevel ? `${e.securityLevel} 密级` : `PK: ${e.primaryKey}`,
        metrics: [
          ['属性', (e.properties || []).length],
          ['关系 / 规则', rels.length + matchedRules.length],
          ['动作 / 映射', matchedActions.length + matchedTables.length + matchedResolvers.length],
        ],
        refs,
      }
    }
    if (inspected.kind === 'action') {
      const c = inspected.item
      const linkedIntents = intents.filter(i => (i.boundActions || []).includes(c.actionId))
      const rm = RISK_META[c.riskLevel] || { short: c.riskLevel }
      return {
        layerTag: '业务层 · 动作契约',
        title: c.actionId,
        subtitle: c.displayName,
        extraTag: rm.short,
        metrics: [
          ['风险分级', rm.short.slice(0, 2)],
          ['守卫钩子', (c.harnessPreHooks || []).length],
          ['上游意图', linkedIntents.length],
          ['需确认', c.requiresUserConfirm ? '是' : '否'],
        ],
        refs: [
          ...linkedIntents.map(i => ({ badge: '绑定意图', label: `${i.intentId} · ${i.name}`, stage: 4, node: 'intents', view: 'edit' })),
          ...(c.harnessPreHooks || []).slice(0, 4).map(h => ({ badge: 'Harness', label: h, stage: 4, node: 'guards', view: 'edit' })),
        ],
      }
    }
    const r = inspected.item
    return {
      layerTag: '数据层 · 实时联邦接口',
      title: r.resolverId,
      subtitle: r.endpoint,
      extraTag: `${r.timeoutMs} ms`,
      metrics: [
        ['超时阈值', `${r.timeoutMs}ms`],
        ['虚拟字段', (r.properties || '').split('/').filter(Boolean).length],
        ['脱敏字段', neverLlm.length],
        ['强注入项', forcedFields.length],
      ],
      refs: (r.properties || '').split('/').map(p => p.trim()).filter(Boolean).map(p => ({
        badge: '虚拟属性', label: p, stage: 2, node: 'entities', view: 'graph',
      })),
    }
  }, [inspected, relations, rules, contracts, staticMaps, resolvers, intents, neverLlm, forcedFields])

  // Spec payload for YAML / JSON view
  const specObject = useMemo(() => {
    if (studioStage === 2 || studioStage === 3) {
      return {
        layer: 'ONT-DOM (领域本体)',
        project: project.name,
        revision: project.revision,
        entities: entities.map(({ propertyText, ...rest }) => rest),
        relations: relations.map(({ propertyText, ...rest }) => rest),
        rules,
        axioms,
        terms: displayTerms,
      }
    }
    if (studioStage === 4) {
      return {
        layer: 'ONT-BIZ (业务本体)',
        intents,
        actionContracts: contracts,
        scenarioTemplates,
      }
    }
    return {
      layer: 'ONT-DAT (数据本体 OBDA)',
      staticGraphMappings: staticMaps,
      federatedVirtualResolvers: resolvers,
      securityPolicy: obda.securityPolicy || { neverExposeToLlm: neverLlm, sessionForcedFields: forcedFields },
    }
  }, [studioStage, project, entities, relations, rules, axioms, displayTerms, intents, contracts, scenarioTemplates, staticMaps, resolvers, obda, neverLlm, forcedFields])

  const specText = useMemo(() => (
    specFormat === 'yaml' ? toYaml(specObject) : JSON.stringify(specObject, null, 2)
  ), [specFormat, specObject])

  function copySpec() {
    navigator.clipboard?.writeText(specText)
    setCopiedSpec(true)
    window.setTimeout(() => setCopiedSpec(false), 1800)
  }

  function stageDone(id) {
    if (project.stage >= 7) return true
    if (id === 1) return Boolean(project.draft?.entities?.length)
    if (id === 2) return project.stage >= 2
    if (id === 3) return project.stage >= 3
    if (id === 4) return project.stage >= 3 && (contracts.length > 0 || !localScenario)
    if (id === 5) return project.stage >= 3 && (resolvers.length > 0 || staticMaps.length > 0 || !localScenario)
    if (id === 6) return Boolean(entities.length) && project.stage >= 3
    if (id === 7) return project.stage >= 6
    if (id === 8) return project.stage >= 7
    return false
  }

  const stageMeta = visibleStages.find(s => s.id === studioStage) || visibleStages[0]
  const topAlert = liveAlerts[0]
  const layerBadgeText = enabledLayers.business && enabledLayers.data
    ? '三层本体'
    : (enabledLayers.business ? '领域 + 业务本体' : (enabledLayers.data ? '领域 + 数据本体' : '纯领域本体'))

  return <div className="studio-shell">
    {/* Studio Top Bar */}
    <header className="studio-topbar">
      <div className="row wrap">
        <button type="button" className="btn btn-sm btn-ghost" disabled={!!busy} onClick={onBack} title="返回本体列表">
          <Icon name="back"/>返回列表
        </button>
        <div className="studio-title-group">
          <div className="row wrap">
            <strong className="studio-title">{project.name}</strong>
            <Chip tone="blue">{layerBadgeText}</Chip>
            {(project.domains || []).slice(0, 3).map(d => <Chip key={d} tone="violet">{d}</Chip>)}
            {(project.domains || []).length > 3 && <Chip tone="gray">+{project.domains.length - 3}</Chip>}
            <Chip tone={project.stage === 7 ? 'brand' : 'amber'}>
              {project.stage === 7 ? '已发布 100%' : `进行中 ${progressPct}%`}
            </Chip>
          </div>
          <span className="muted-sm mono">
            工作流实例 WF-{project.id.slice(0, 8).toUpperCase()} · 修订 {project.revision} · 检查点自动保存
          </span>
        </div>
      </div>
      <div className="row wrap">
        {entities.length > 0 && <button type="button"
          className={`btn btn-sm ${studioStage === 6 ? 'btn-brand' : 'btn-pano'}`}
          disabled={!!busy}
          onClick={() => goStage(6)}
          title="一图查看最终构建的三层本体全貌">
          🗺 本体全貌
        </button>}
        {abstractSchema && <button type="button" className="btn btn-sm" disabled={!!busy || dirtyStructure} onClick={() => onExportSchema(false)}>
          <Icon name="download" size="xs"/>导出 Schema
        </button>}
        <button type="button" className="btn btn-sm" disabled={!!busy} onClick={onOpenInfo}>基础信息</button>
        {studioStage < 8
          ? <button type="button" className="btn btn-sm btn-brand" disabled={!!busy} onClick={jumpToNextStage}>下一步 →</button>
          : project.stage === 7 && <button type="button" className="btn btn-sm btn-brand" onClick={() => onGoToApps(project.releaseId)}>去应用中心绑定 →</button>}
      </div>
    </header>

    {busy && <div className="feedback" role="status">{busy}…</div>}
    {dirtyStructure && <div className="feedback between" role="status">
      <span>核心对象或业务关系有未保存修改。</span>
      <div className="row">
        <button type="button" className="btn btn-sm" disabled={!!busy} onClick={onResetStructure}>撤销修改</button>
        <button type="button" className="btn btn-sm btn-brand" disabled={!!busy} onClick={onSaveStructure}>保存修改</button>
      </div>
    </div>}

    {/* Studio Main Multi-Column Body */}
    <div className="studio-body">
      {/* Column 1: Vertical 8-Stage Workflow Rail (collapsible) */}
      {!railHidden && <aside className="studio-rail" aria-label="工作流阶段">
        <div className="studio-rail-head between">
          <span>工作流阶段</span>
          <button type="button" className="rail-collapse-btn" onClick={() => setRailHidden(true)} title="隐藏左侧工作流阶段栏">‹ 隐藏</button>
        </div>
        <div className="studio-rail-steps">
          {visibleStages.map(st => {
            const active = studioStage === st.id
            const done = stageDone(st.id)
            return <button key={st.id} type="button"
              className={`rail-step ${active ? 'active' : ''} ${done ? 'done' : ''} ${st.panorama ? 'is-panorama' : ''}`}
              disabled={!!busy}
              onClick={() => goStage(st.id)}>
              <span className="rail-dot" aria-hidden="true">{st.panorama ? '🗺' : (done ? '✓' : st.displayNum)}</span>
              <span className="rail-text">
                <strong>{st.displayTitle}</strong>
                <small>{st.sub}</small>
              </span>
            </button>
          })}
        </div>
        <div className="studio-rail-foot">
          <div className="between muted-sm"><span>总进度</span><strong>{progressPct}%</strong></div>
          <div className="prog-track"><div className="prog-fill" style={{ width: `${progressPct}%`, background: 'var(--brand)' }}/></div>
          <button type="button" className="rail-todo-btn between" onClick={() => setShowTodos(v => !v)}>
            <span>📋 待办任务</span>
            <Chip tone={liveAlerts.length ? 'orange' : 'brand'}>{liveAlerts.length}</Chip>
          </button>
        </div>
      </aside>}

      {/* Column 3 + 4 Wrapper (with bottom validator bar) */}
      <div className="studio-center-wrap">
        <div className="studio-workspace-row">
          {/* Column 3: Main Canvas / Editor */}
          <div className="studio-main">
            {studioStage !== 6 && <div className="studio-stage-head between wrap">
              <div className="row wrap">
                {railHidden && <button type="button" className="btn btn-sm" onClick={() => setRailHidden(false)} title="展开左侧工作流阶段栏">◨ 阶段栏</button>}
                <div>
                  <h2 className="studio-stage-title">{stageMeta.displayTitle || stageMeta.title}</h2>
                  <span className="muted-sm">{stageMeta.sub}</span>
                </div>
              </div>
              <div className="row wrap">
                {isModelingStage && studioStage !== 3 && <div className="seg">
                  <button type="button" className={`seg-btn ${viewMode === 'graph' ? 'active' : ''}`} onClick={() => setViewMode('graph')}>模型图</button>
                  <button type="button" className={`seg-btn ${viewMode === 'edit' ? 'active' : ''}`} onClick={() => setViewMode('edit')}>结构化编辑</button>
                  <button type="button" className={`seg-btn ${viewMode === 'yaml' ? 'active' : ''}`} onClick={() => setViewMode('yaml')}>YAML</button>
                </div>}
                <button type="button" className={`btn btn-sm ${showRuns ? 'btn-brand' : ''}`} onClick={() => setShowRuns(v => !v)}>运行记录</button>
              </div>
            </div>}

            {showTodos && <div className="studio-drawer block form-stack tight">
              <div className="between"><strong>当前待办任务（{liveAlerts.length}）</strong>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowTodos(false)}>关闭</button></div>
              {liveAlerts.length ? liveAlerts.map(a => <div key={a.id} className="between wrap block" style={{ background: '#fff' }}>
                <span className="muted-sm">{a.severity === 'error' ? '⛔' : '⚠️'} {a.text}</span>
                <button type="button" className="btn btn-sm" onClick={() => { setShowTodos(false); goStage(a.stage) }}>前往处理 →</button>
              </div>) : <span className="muted-sm">✅ 当前无待处理事项。</span>}
            </div>}

            {showRuns && <div className="studio-drawer block form-stack tight">
              <div className="between"><strong>引擎执行与构建记录</strong>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowRuns(false)}>收起</button></div>
              {renderAgentPreview('generate')}
              {renderAgentPreview('semantic')}
              {renderAgentPreview('check')}
            </div>}

            <div className={`studio-canvas-scroll ${studioStage === 6 ? 'is-panorama-stage' : ''}`}>
              {/* STAGE 1: 需求与场景梳理（支持纯需求自动生成 + 按需层级勾选 + 可选知识库挂载） */}
              {studioStage === 1 && <div className="grid-12">
                <section className="card span-6">
                  <div className="card-head">
                    <h3 className="card-title">① 业务需求描述与建模层级配置</h3>
                    <Chip tone="blue">{layerBadgeText}</Chip>
                  </div>
                  <div className="card-body form-stack">
                    {project.domains?.length > 0 && <div className="row wrap">
                      <span className="muted-sm">所属领域：</span>
                      {project.domains.map(d => <Chip key={d} tone="violet">{d}</Chip>)}
                    </div>}

                    {/* Flexible Layer Scope Selector */}
                    <div className="form-stack tight">
                      <div className="between">
                        <strong className="muted-sm">按需选择本次构建的本体层级（无需强绑业务/数据层）</strong>
                      </div>
                      <div className="layer-scope-grid">
                        <label className="layer-scope-card checked locked">
                          <input type="checkbox" checked readOnly disabled/>
                          <div>
                            <strong>领域本体（必选）</strong>
                            <small className="muted-sm">核心对象 / 关系 / 规则 / 词典</small>
                          </div>
                        </label>
                        <label className={`layer-scope-card ${enabledLayers.business ? 'checked' : ''}`}>
                          <input type="checkbox" checked={enabledLayers.business} disabled={project.stage === 7 || !!busy}
                            onChange={() => toggleOptionalLayer('business')}/>
                          <div>
                            <strong>业务本体（可选）</strong>
                            <small className="muted-sm">场景 / 意图 / L0~L3 动作守卫</small>
                          </div>
                        </label>
                        <label className={`layer-scope-card ${enabledLayers.data ? 'checked' : ''}`}>
                          <input type="checkbox" checked={enabledLayers.data} disabled={project.stage === 7 || !!busy}
                            onChange={() => toggleOptionalLayer('data')}/>
                          <div>
                            <strong>数据本体（可选）</strong>
                            <small className="muted-sm">台账表 / 实时接口 / 安全脱敏</small>
                          </div>
                        </label>
                      </div>
                    </div>

                    {/* Editable Business Requirement Description + Optional TXT Upload */}
                    <div className="form-stack tight">
                      <div className="between wrap">
                        <strong className="muted-sm">业务需求描述（直接输入，支持自动推演本体草稿）</strong>
                        {project.stage < 7 && <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                          <input className="visually-hidden" type="file" accept=".txt,text/plain" onChange={onUploadRequirement} disabled={!!busy || dirtyStructure}/>
                          <Icon name="upload" size="xs"/>上传 TXT 需求书
                        </label>}
                      </div>
                      <textarea aria-label="业务需求描述" className="textarea" rows="6"
                        readOnly={project.stage === 7}
                        value={reqDraft}
                        onChange={e => setReqDraft(e.target.value)}
                        placeholder="用自然语言描述您的业务场景、核心对象、关键规则与合规红线，例如：面向财富与私行客户，根据风险承受能力测评匹配 R1~R5 理财产品，严禁越级销售并校验双录合规..."/>
                      <RequirementFiles project={project}/>
                    </div>

                    {project.stage < 7 && <div className="row wrap">
                      <button type="button" className="btn btn-lg btn-brand"
                        disabled={!reqDraft.trim() || !!busy || dirtyStructure}
                        onClick={() => onAction('auto-draft', '正在根据业务需求自动生成本体建模草稿', {
                          requirement: reqDraft.trim(),
                          enabledLayers,
                          sourceId: source || '',
                          collectionId: collection || '',
                          documents: samples,
                        })}>
                        <Icon name="spark"/>{entities.length ? '按最新需求重新生成草稿' : '根据需求描述自动生成本体草稿'}
                      </button>
                      {entities.length > 0 && <>
                        <button type="button" className="btn btn-sm" onClick={() => goStage(2)}>进入核心概念精修 →</button>
                        <button type="button" className="btn btn-sm btn-pano" onClick={() => goStage(6)}>🗺 预览本体全貌</button>
                      </>}
                    </div>}
                  </div>
                </section>

                <div className="span-6 form-stack">
                  {/* Optional Knowledge Base Mounting Card */}
                  <section className="card">
                    <div className="card-head">
                      <h3 className="card-title">② 挂载参考知识库（WeKnora · 可选增强）</h3>
                      <Chip tone={collection ? 'brand' : 'gray'}>{collection ? '已挂载知识空间' : '可选 · 未挂载'}</Chip>
                    </div>
                    <div className="card-body form-stack tight">
                      <p className="muted-sm">不挂载知识库也可纯按左侧业务需求与 EA 标准库生成草稿；挂载后将从选中制度/产品文档中抽取依据切片（<code>sourceChunkIds</code>），并贯通后续术语消歧、专家溯源与实例图谱抽取。</p>
                      {project.stage < 7 && <>
                        <div className="grid-2">
                          <label className="field">
                            <span className="muted-sm">知识库连接</span>
                            <select className="select" value={source} disabled={!!busy}
                              onChange={e => onSelectSource && onSelectSource(e.target.value)}>
                              <option value="">暂不挂载知识库</option>
                              {sources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                            </select>
                          </label>
                          <label className="field">
                            <span className="muted-sm">知识空间</span>
                            <select className="select" value={collection} disabled={!source || !!busy}
                              onChange={e => onSelectCollection && onSelectCollection(e.target.value)}>
                              <option value="">选择知识空间</option>
                              {collections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                            </select>
                          </label>
                        </div>
                        {collection && <>
                          <div className="between wrap">
                            <span className="muted-sm">勾选参考文档（已选 {samples.length} 篇）</span>
                            <div className="row">
                              <button type="button" className="btn btn-sm" disabled={!!busy || !docs.some(d => d.status === 'completed')}
                                onClick={() => onChangeSamples(docs.filter(d => d.status === 'completed').map(d => d.id))}>全选已解析</button>
                              <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => onLoadDocs(source, collection)}>刷新文档</button>
                            </div>
                          </div>
                          {renderDocumentList()}
                          {agentReady && project.filename && samples.length > 0 && <div className="between wrap" style={{ paddingTop: 4 }}>
                            <span className="muted-sm">或使用纯知识库全切片深度抽取模式：</span>
                            <button type="button" className="btn btn-sm" disabled={!!busy || dirtyStructure}
                              onClick={() => onAction('generate', '读取全部切片并运行候选本体生成智能体', { documents: samples })}>
                              纯文档切片深度抽取
                            </button>
                          </div>}
                        </>}
                      </>}
                    </div>
                  </section>

                  {/* Dynamic Generated Assets Overview */}
                  <section className="card">
                    <div className="card-head">
                      <h3 className="card-title">③ 已生成本体资产概览</h3>
                      <Chip tone={entities.length ? 'brand' : 'gray'}>{entities.length ? '已生成草稿' : '待生成'}</Chip>
                    </div>
                    <div className="card-body form-stack tight">
                      <div className={enabledLayers.business && enabledLayers.data ? 'grid-3' : (enabledLayers.business || enabledLayers.data ? 'grid-2' : 'form-stack')}>
                        <div className="block form-stack tight"><span className="muted-sm">领域层 (ONT-DOM)</span><strong>{entities.length} 对象 · {relations.length} 关系</strong><span className="muted-sm">{rules.length + cards.length + axioms.length} 规则公理 · {displayTerms.length} 词条</span></div>
                        {enabledLayers.business && <div className="block form-stack tight"><span className="muted-sm">业务层 (ONT-BIZ)</span><strong>{intents.length} 意图 · {contracts.length} 动作</strong><span className="muted-sm">L0~L3 分级守卫</span></div>}
                        {enabledLayers.data && <div className="block form-stack tight"><span className="muted-sm">数据层 (ONT-DAT)</span><strong>{staticMaps.length} 台账 · {resolvers.length} 接口</strong><span className="muted-sm">{neverLlm.length} 敏感脱敏</span></div>}
                      </div>
                      {entities.length > 0 && <div><div className="muted-sm">已识别核心对象</div><div className="row wrap">{entities.map(e => <Chip key={e.id} tone="blue">{e.name}</Chip>)}</div></div>}
                      {enabledLayers.business && contracts.length > 0 && <div><div className="muted-sm">可绑定动作契约</div><div className="row wrap">{contracts.map(c => <Chip key={c.actionId} tone="brand">{c.displayName}</Chip>)}</div></div>}
                      {project.chunks?.length > 0 && <div className="muted-sm">📎 已关联知识库依据切片：{project.chunks.length} 条</div>}
                      {project.legacyStructure && <div><button type="button" className="btn btn-sm" onClick={() => onDownloadJson(project.legacyStructure, `${project.name}-旧结构`)}>下载旧结构</button></div>}
                    </div>
                  </section>
                </div>
              </div>}

              {/* STAGES 2, 4, 5: YAML / JSON VIEW */}
              {isModelingStage && studioStage !== 3 && viewMode === 'yaml' && <section className="card">
                <div className="card-head">
                  <div className="row">
                    <h3 className="card-title">{specObject.layer} · 声明式规范</h3>
                    <div className="seg">
                      <button type="button" className={`seg-btn ${specFormat === 'yaml' ? 'active' : ''}`} onClick={() => setSpecFormat('yaml')}>YAML</button>
                      <button type="button" className={`seg-btn ${specFormat === 'json' ? 'active' : ''}`} onClick={() => setSpecFormat('json')}>JSON</button>
                    </div>
                  </div>
                  <div className="row">
                    <button type="button" className="btn btn-sm" onClick={copySpec}>{copiedSpec ? '✓ 已复制' : '复制规范'}</button>
                    <button type="button" className="btn btn-sm" onClick={() => onDownloadJson(specObject, `${project.name}-${specObject.layer}`)}>下载 JSON</button>
                  </div>
                </div>
                <div className="card-body"><pre className="code-pre studio-yaml">{specText}</pre></div>
              </section>}

              {/* STAGE 2: DOMAIN LAYER GRAPH OR STRUCTURED EDIT */}
              {studioStage === 2 && viewMode === 'graph' && <DomainModelCanvas
                entities={entities}
                relations={relations}
                selectedId={inspected?.kind === 'entity' ? inspected.item.id : null}
                onSelect={id => setSelectedEl({ kind: 'entity', id })}
              />}
              {studioStage === 2 && viewMode === 'edit' && <>
                <div className="seg" role="group" aria-label="编辑内容">
                  {[['entities', '对象'], ['relations', '关系'], ['rules', '规则']].map(([key, label]) =>
                    <button type="button" key={key} className={treeNode === key ? 'active' : ''}
                      onClick={() => setTreeNode(key)}>{label}</button>)}
                </div>
                {(treeNode === 'entities' || treeNode === 'relations') && <StructureEditor
                  tab={treeNode}
                  structure={structure}
                  readOnly={project.stage === 7 || !!busy}
                  onChange={onChangeStructure}
                  legacy={project.draft?.unmappedRelations}
                  chunks={project.chunks}
                  highlightId={qualityFocus?.section === treeNode ? qualityFocus.rowId : null}
                />}
                {treeNode === 'rules' && <RulesAxiomsEditor
                  key={`${project.id}-${project.revision}-rules`}
                  project={project}
                  commonRules={dictionary.commonRules || []}
                  market={market}
                  api={api}
                  readOnly={project.stage === 7 || !!busy}
                  busy={busy}
                  onSaveRules={payload => onAction('rules', '保存业务规则与公理', payload)}
                />}
              </>}

              {/* STAGE 3: 术语对齐与消歧 */}
              {studioStage === 3 && <section className="card">
                <div className="card-head">
                  <h3 className="card-title">双轨语义对齐与歧义消歧</h3>
                  <div className="row wrap">
                    <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => onOpenDict('synonyms')}>查看统一语义</button>
                    {project.stage <= 2 && <button type="button" className="btn btn-sm btn-brand"
                      disabled={(!agentReady && !localScenario) || !!busy || !entities.length}
                      onClick={onAdvanceAndSemantic}>
                      <Icon name="spark" size="xs"/>{localScenario ? '载入双轨词典候选' : '提取语义候选'}
                    </button>}
                  </div>
                </div>
                <div className="card-body form-stack">
                  {project.stage === 2 && project.returnedReview && <div className="block feedback-error">
                    <strong>修订 {project.returnedReview.revision} 已退回 · {project.returnedReview.reviewer}</strong>
                    <p>{project.returnedReview.note}</p>
                  </div>}
                  <p className="muted-sm">将客户口语黑话（如“去日本”“贵宾厅”“副卡”）和歧义简称（如“白金卡”“限额”）对齐到领域标准概念；确认后自动沉淀至平台「统一语义」。</p>
                  <div className="table-scroll">
                    <table className="tbl">
                      <thead><tr><th>业务术语 / 简称</th><th>类型</th><th>标准概念或消歧目标</th><th>来源 / 上下文</th><th>状态 / 操作</th></tr></thead>
                      <tbody>{(project.terms || project.confirmedTerms || []).length ? (project.terms || project.confirmedTerms).map(term => <tr key={term.term}>
                        <td><strong>{term.term}</strong></td>
                        <td><Chip tone={term.kind === 'ambiguous' ? 'orange' : 'brand'}>{{ alias: '同义词', related: '近义词', ambiguous: '歧义词', term: '标准术语' }[term.kind] || term.kind}</Chip></td>
                        <td>{(term.targets || []).join('、')}</td>
                        <td>{term.context}{renderSourceDetails(term.sourceChunkIds)}</td>
                        <td>{project.stage === 2 ? <label className="row"><input type="checkbox" checked={terms.includes(term.term)} onChange={e =>
                          onChangeTerms(e.target.checked ? [...terms, term.term] : terms.filter(x => x !== term.term))}/>{term.kind === 'ambiguous' ? '确认消歧' : '采用别名'}</label>
                          : <Chip tone="brand">{project.confirmedTerms?.some(x => x.term === term.term) ? '已确认采用' : '待确认'}</Chip>}</td>
                      </tr>) : <tr><td colSpan={5} className="muted empty-state">点击右上角「{localScenario ? '载入双轨词典候选' : '提取语义候选'}」开始术语对齐。</td></tr>}</tbody>
                    </table>
                  </div>
                  {project.terms && project.stage === 2 && <div className="row wrap">
                    <button type="button" className="btn btn-brand" disabled={!!busy} onClick={() => onAction('confirm-terms', '确认语义词条', { accepted: terms })}>
                      确认所选词条并解锁质检 →
                    </button>
                  </div>}
                </div>
              </section>}

              {/* STAGE 4: BUSINESS LAYER GRAPH OR STRUCTURED EDIT */}
              {studioStage === 4 && viewMode === 'graph' && <BusinessOrchestrationCanvas
                scenarioTemplates={scenarioTemplates}
                intents={intents}
                contracts={contracts}
                selectedId={inspected?.kind === 'action' ? inspected.item.actionId : null}
                onSelectAction={id => setSelectedEl({ kind: 'action', id })}
              />}
              {studioStage === 4 && viewMode === 'edit' && <IntentsActionsEditor
                key={`${project.id}-${project.revision}-intents`}
                project={project}
                standardActions={dictionary.standardActions || []}
                market={market}
                onOpenMarket={onOpenMarket}
                readOnly={project.stage === 7 || !!busy}
                busy={busy}
                onSaveBusinessModel={payload => onAction('business-model', '保存意图树与动作契约', payload)}
              />}

              {/* STAGE 5: DATA LAYER GRAPH OR STRUCTURED EDIT */}
              {studioStage === 5 && viewMode === 'graph' && <DataObdaCanvas
                staticMaps={staticMaps}
                resolvers={resolvers}
                entities={entities}
                neverLlm={neverLlm}
                selectedId={inspected?.kind === 'resolver' ? inspected.item.resolverId : null}
                onSelectResolver={id => setSelectedEl({ kind: 'resolver', id })}
                onSelectEntity={id => setSelectedEl({ kind: 'entity', id })}
              />}
              {studioStage === 5 && viewMode === 'edit' && <ObdaMappingView
                key={`${project.id}-${project.revision}-obda`}
                project={project}
                readOnly={project.stage === 7 || !!busy}
                busy={busy}
                onSaveObda={payload => onAction('obda', '保存数据本体 OBDA 映射', payload)}
              />}

              {/* STAGE 6: 本体全貌总览 */}
              {studioStage === 6 && (entities.length > 0 ? <OntologyPanoramaWorkspace
                project={project}
                entities={entities}
                relations={relations}
                rules={rules}
                cards={cards}
                axioms={axioms}
                displayTerms={displayTerms}
                scenarioTemplates={scenarioTemplates}
                intents={intents}
                contracts={contracts}
                staticMaps={staticMaps}
                resolvers={resolvers}
                neverLlm={neverLlm}
                forcedFields={forcedFields}
                localScenario={localScenario}
                currentInstance={currentInstance}
                currentGraph={currentGraph}
                enabledLayers={enabledLayers}
                railHidden={railHidden}
                onToggleRail={() => setRailHidden(v => !v)}
                onJumpEdit={target => {
                  if (target.select) setSelectedEl(target.select)
                  pickTreeNode(target.stage, target.node, target.view)
                }}
                onGoStage={goStage}
                onGoToApps={onGoToApps}
                onDownloadJson={onDownloadJson}
              /> : <section className="card">
                <div className="card-head"><h3 className="card-title">本体全貌总览</h3><Chip tone="gray">待构建</Chip></div>
                <div className="card-body form-stack">
                  <p className="muted">当前尚未建立核心概念对象，完成前几步建模后，这里将自动汇总呈现完整的三层本体全貌图。</p>
                  <div className="row wrap">
                    <button type="button" className="btn btn-sm btn-brand" onClick={() => goStage(1)}>前往 1. 需求与场景梳理</button>
                    <button type="button" className="btn btn-sm" onClick={() => goStage(2)}>直接前往 2. 核心概念与规则</button>
                  </div>
                </div>
              </section>)}

              {/* STAGE 7: 质检复检与调试 */}
              {studioStage === 7 && <div className="form-stack">
                {project.stage < 3 && <div className="feedback between">
                  <span>请先在「3. 术语对齐与消歧」确认语义词条，即可解锁 EA 红线质检与专家复检。</span>
                  <button type="button" className="btn btn-sm btn-brand" onClick={() => goStage(3)}>前往 3. 术语对齐 →</button>
                </div>}
                {project.stage >= 3 && project.stage < 7 && project.schemaVersion && renderReviewChat()}
                <div className="seg">
                  <button type="button" className={`seg-btn ${govTab === 'quality' ? 'active' : ''}`} onClick={() => setGovTab('quality')}>
                    ① EA 红线与跨层质检 ({project.issues?.length || 0})
                  </button>
                  <button type="button" className={`seg-btn ${govTab === 'review' ? 'active' : ''}`} onClick={() => setGovTab('review')}>
                    ② 专家复检签批 {project.stage >= 5 ? '✓' : ''}
                  </button>
                  <button type="button" className={`seg-btn ${govTab === 'debug' ? 'active' : ''}`} onClick={() => setGovTab('debug')}>
                    ③ 沙箱回归调试 {project.stage >= 6 ? '✓' : ''}
                  </button>
                </div>

                {govTab === 'quality' && <section className="card">
                  <div className="card-head">
                    <h3 className="card-title">EA 定义性规则与跨层质检 ({project.issues?.length || 0})</h3>
                    {project.stage === 3 && !project.qualityReview && <button type="button" className="btn btn-sm btn-brand"
                      disabled={(!agentReady && !localScenario) || !!busy}
                      onClick={() => onAction('check', '运行跨层质检与 EA 红线校验')}>运行质检</button>}
                  </div>
                  <div className="card-body form-stack">
                    {project.issues?.length ? project.issues.map((item, i) => renderQualityFinding(item, i))
                      : <p className="muted">{project.stage > 3 ? '当前修订已通过质检。' : '点击右上角「运行质检」核查三层本体与 EA 红线。'}</p>}
                    {project.stage === 3 && project.qualityReview && <div className="between wrap">
                      <span className="muted-sm">{(project.issues || []).filter(i => i.status === 'pending').length ? '请处理完全部待处理项' : '全部质检项已处理'}</span>
                      <button type="button" className="btn btn-sm btn-brand"
                        disabled={!!busy || (project.issues || []).some(i => i.status === 'pending')}
                        onClick={() => onAction('submit-quality', '提交专家复检')}>提交专家复检 →</button>
                    </div>}
                    {project.stage > 3 && <div><button type="button" className="btn btn-sm btn-brand" onClick={() => setGovTab('review')}>查看专家复检 →</button></div>}
                  </div>
                </section>}

                {govTab === 'review' && <form onSubmit={e => {
                  e.preventDefault()
                  const fields = Object.fromEntries(new FormData(e.currentTarget))
                  void onAction('review', '提交审核', { ...fields, approved: e.nativeEvent.submitter.value === 'approve' })
                }}>
                  <section className="card">
                    <div className="card-head">
                      <h3 className="card-title">专家复检 · 修订 {project.revision}</h3>
                      <div className="row wrap">
                        <button type="button" className="btn btn-sm" onClick={() => goStage(6)}>🗺 对照本体全貌</button>
                        <Chip tone={project.stage >= 5 ? 'brand' : 'gray'}>{project.stage >= 5 ? '已批准' : (project.stage === 4 ? '待签批' : '未送审')}</Chip>
                      </div>
                    </div>
                    <div className="card-body form-stack">
                      {renderExpertSnapshot()}
                      {project.expertChanges?.length > 0 && <details className="block"><summary>对话修订记录（{project.expertChanges.length}）</summary>
                        {project.expertChanges.map(entry => <div key={entry.revision} className="form-stack tight block">
                          <strong>修订 {entry.previousRevision} → {entry.revision}</strong>{renderEditDiff(entry.changes)}
                        </div>)}
                      </details>}
                      {project.stage === 4 ? <>
                        <label className="field"><span className="muted-sm">审核人</span><input name="reviewer" className="input" defaultValue="业务专家" required/></label>
                        <label className="field"><span className="muted-sm">审核意见</span><textarea name="note" className="textarea" defaultValue="已核对三层本体结构、EA 红线及动作风险分级，同意进入调试。" required/></label>
                        <div className="row"><button type="submit" value="reject" className="btn" disabled={!!busy}>退回修改</button>
                          <button type="submit" value="approve" className="btn btn-brand" disabled={!!busy}>批准并进入调试</button></div>
                      </> : project.reviewer && <p className="muted">审核人：{project.reviewer} · {project.reviewNote}</p>}
                    </div>
                  </section>
                </form>}

                {govTab === 'debug' && <div className="grid-12">
                  <section className="card span-5">
                    <div className="card-head"><h3 className="card-title">回归测试用例集</h3></div>
                    <div className="card-body form-stack">
                      <div className="check-card checked"><Icon name="check"/>{intents.length
                        ? '三层本体端到端回归（复合意图拆解、确定性求解、隐式检查与红线拦截）'
                        : '当前产品规则与原文回读回归'}</div>
                      {project.stage === 5 && <button type="button" className="btn btn-lg btn-brand"
                        disabled={(!agentReady && !localScenario) || !!busy}
                        onClick={() => onAction('debug', '运行本体回归调试')}>
                        <Icon name="play"/>运行回归调试
                      </button>}
                      {project.stage >= 6 && <button type="button" className="btn btn-brand" onClick={() => goStage(8)}>调试已通过，前往实例验证与发布 →</button>}
                    </div>
                  </section>
                  <section className="card span-7">
                    <div className="card-head">
                      <h3 className="card-title">验证结果</h3>
                      <Chip tone={project.tests ? 'brand' : 'gray'}>{project.tests ? `${project.tests.filter(t => t.passed).length} / ${project.tests.length} 通过` : '待运行'}</Chip>
                    </div>
                    <div className="card-body form-stack">
                      {project.tests ? project.tests.map(item => <div className="test-item" key={item.question}>
                        <div className="row"><Chip tone={item.passed ? 'brand' : 'orange'}>{item.passed ? '通过' : '待修复'}</Chip><strong>{item.question}</strong></div>
                        <div className="quote-box">{item.answer}</div>
                      </div>) : <p className="muted empty-state">批准复检后点击「运行回归调试」验证效果。</p>}
                    </div>
                  </section>
                </div>}

                {project.draft && project.stage < 7 && <section className="card">
                  <div className="card-head">
                    <h3 className="card-title">原始草稿 JSON（高级）</h3>
                    <button type="button" className="btn btn-sm" disabled={!!busy} onClick={onToggleEditingDraft}>{editingDraft ? '收起' : '展开编辑'}</button>
                  </div>
                  {editingDraft && <div className="card-body form-stack">
                    <textarea id="draft-editor" aria-label="草稿 JSON" className="textarea mono" rows="10" value={draftText} onChange={e => onChangeDraftText(e.target.value)}/>
                    <div><button type="button" className="btn btn-brand" disabled={!!busy} onClick={onSaveRawDraft}>保存新修订并重新走审</button></div>
                  </div>}
                </section>}
              </div>}

              {/* STAGE 8: 实例验证与发布 */}
              {studioStage === 8 && <div className="form-stack">
                {project.stage < 6 && <div className="feedback between">
                  <span>请先完成「7. 质检复检与调试」并全部通过，再执行实例化与发布。</span>
                  <button type="button" className="btn btn-sm btn-brand" onClick={() => goStage(7)}>返回 7. 质检复检与调试</button>
                </div>}
                <section className="card">
                  <div className="card-head">
                    <h3 className="card-title">① 实例图谱挂载与验证</h3>
                    {currentInstance?.state === 'completed' && <Chip tone="brand">已完成</Chip>}
                  </div>
                  <div className="card-body form-stack">
                    <div className="row wrap">
                      <Chip tone="blue">修订 {project.revision}</Chip>
                      {binding ? <>
                        <strong>WeKnora · {binding.collectionName}</strong>
                        <span className="muted-sm">{sources.find(item => item.id === binding.sourceId)?.name}</span>
                        {project.instanceBinding && <Chip tone="brand">已挂载 · 验证时 {binding.documentCount} 篇文档</Chip>}
                      </> : <span className="muted-sm">未挂载 WeKnora{useScenarioInstances ? ' · 使用场景实例' : ''}</span>}
                    </div>
                    {project.stage < 7 && <>
                      <div className="grid-2">
                        <label className="field"><span className="muted-sm">WeKnora 连接</span>
                          <select className="select" value={mountSource} disabled={!!busy || currentInstance?.state === 'running'}
                            onChange={e => setMountSource(e.target.value)}>
                            <option value="">{binding ? '保留当前挂载' : '选择已有连接'}</option>
                            {sources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                          </select>
                        </label>
                        <label className="field"><span className="muted-sm">实例知识空间</span>
                          <select className="select" value={mountLibrary} disabled={!!busy || !mountOptions.length}
                            onChange={e => setMountLibrary(e.target.value)}>
                            <option value="">选择知识空间</option>
                            {mountOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                          </select>
                        </label>
                      </div>
                      {!sources.length && <p className="muted-sm">请先在「数据源配置」中新增 WeKnora 连接。</p>}
                      {mountMessage && <p className="muted-sm">{mountMessage}</p>}
                      <div className="row wrap">
                        <button type="button" className="btn btn-brand" disabled={!!busy || !mountLibrary || currentInstance?.state === 'running'}
                          onClick={() => onBindInstances(mountSource, mountLibrary)}>验证并挂载</button>
                        <span className="muted-sm">仅用于实例化，保留建模参考库。重新挂载后需重新生成图谱。</span>
                      </div>
                    </>}
                    {project.stage === 7 && <p className="muted-sm">已发布版本只读，需在草稿中挂载知识库。</p>}
                    {binding && <p className="muted-sm">启动全库实例化后，将按文档切片顺序调用 MCP 抽取并融合图谱。</p>}
                    {currentInstance?.error && <p className="feedback-error">{currentInstance.error}</p>}
                    {instanceError && <p className="feedback-error">{instanceError}</p>}
                    {currentInstance && currentInstance.state !== 'idle' && <div className="form-stack tight">
                      <div>{currentInstance.processedDocuments} / {currentInstance.totalDocuments} 篇文档 · {currentInstance.processedSlices} / {currentInstance.totalSlices} 切片 · {currentInstance.vertices} 实例 · {currentInstance.edges} 关系</div>
                      <progress className="instance-progress" value={currentInstance.processedSlices} max={currentInstance.totalSlices || 1}/>
                    </div>}
                    <div className="row wrap">
                      {project.stage === 6 && (binding || useScenarioInstances) && (!currentInstance || currentInstance.state === 'idle' || currentInstance.state === 'failed') && <button type="button" className="btn btn-brand"
                        disabled={!!mountSource || (!agentReady && !useScenarioInstances) || !!busy} onClick={onStartInstances}>
                        {useScenarioInstances ? '生成场景实例图谱' : '启动全库实例化'}
                      </button>}
                      {currentInstance?.state === 'completed' && <>
                        {!currentGraph && <button type="button" className="btn btn-brand" disabled={!!busy} onClick={() => onViewInstances(false)}>查看实例图谱</button>}
                        <button type="button" className="btn" disabled={!!busy} onClick={() => onViewInstances(true)}>下载实例 JSON</button>
                      </>}
                    </div>
                  </div>
                </section>
                {currentGraph && <InstanceGraph key={`${project.id}-${project.revision}`} data={currentGraph.graphData}/>}

                <section className="card">
                  <div className="card-head">
                    <h3 className="card-title">② 最终交付 · 本体全貌确认（{layerBadgeText}）</h3>
                    <button type="button" className="btn btn-sm btn-pano" onClick={() => goStage(6)}>🗺 展开完整可视化全貌 →</button>
                  </div>
                  <div className="card-body form-stack tight">
                    <div className={enabledLayers.business && enabledLayers.data ? 'grid-3' : (enabledLayers.business || enabledLayers.data ? 'grid-2' : 'form-stack')}>
                      <div className="block form-stack tight">
                        <span className="muted-sm">领域层 (ONT-DOM)</span>
                        <strong>{entities.length} 对象 · {relations.length} 关系 · {rules.length + cards.length + axioms.length} 规则</strong>
                      </div>
                      {enabledLayers.business && <div className="block form-stack tight">
                        <span className="muted-sm">业务层 (ONT-BIZ)</span>
                        <strong>{scenarioTemplates.length} 场景 · {intents.length} 意图 · {contracts.length} 动作</strong>
                      </div>}
                      {enabledLayers.data && <div className="block form-stack tight">
                        <span className="muted-sm">数据层 (ONT-DAT)</span>
                        <strong>{staticMaps.length} 台账 · {resolvers.length} 实时接口 · {neverLlm.length} 脱敏</strong>
                      </div>}
                    </div>
                  </div>
                </section>

                <section className="card">
                  <div className="card-head">
                    <h3 className="card-title">③ 版本冻结与发布</h3>
                    <Chip tone={project.stage === 7 ? 'brand' : 'gray'}>{project.stage === 7 ? '已发布' : '待发布'}</Chip>
                  </div>
                  <div className="card-body form-stack">
                    <div className="grid-2">
                      <label className="field"><span className="muted-sm">本体项目标识</span><input className="input mono" readOnly value={project.id}/></label>
                      <label className="field"><span className="muted-sm">发布版本号</span><input className="input mono" readOnly value={releases.find(r => r.id === project.releaseId)?.label || `v1.0 · 修订 ${project.revision}`}/></label>
                    </div>
                    <div className="row wrap">
                      {project.stage === 6 ? <button type="button" className="btn btn-brand" disabled={!!busy || !!mountSource || currentInstance?.state !== 'completed'}
                        onClick={() => onAction('publish', '冻结并发布本体版本')}>
                        <Icon name="rocket"/>正式发布本体
                      </button> : project.stage === 7 ? <>
                        <button type="button" className="btn btn-brand" onClick={() => onGoToApps(project.releaseId)}>去应用中心绑定智能体 →</button>
                        {abstractSchema && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => onExportSchema(true)}>下载发布版 Schema</button>}
                        {abstractSchema && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={onCreateReviewDraft}>创建下一版修订</button>}
                      </> : <span className="muted-sm">完成回归调试与实例化后可点击发布。</span>}
                    </div>
                  </div>
                </section>
              </div>}
            </div>
          </div>

          {/* Column 4: Right Inspector & Cross-Layer Lineage (visible in stages 2~5) */}
          {isModelingStage && <aside className="studio-inspector" aria-label="当前元素详情与跨层血缘">
            <div className="inspector-head">
              <span className="muted-sm">当前元素</span>
              {lineage.layerTag && <Chip tone="brand">{lineage.layerTag}</Chip>}
            </div>
            {inspected ? <div className="inspector-body form-stack">
              <div>
                <div className="inspector-code mono">{lineage.title}</div>
                <div className="inspector-sub">{lineage.subtitle}</div>
                {lineage.extraTag && <div style={{ marginTop: 6 }}><Chip tone="blue">{lineage.extraTag}</Chip></div>}
              </div>

              <div className="inspector-metrics">
                {lineage.metrics.map(([label, val]) => <div key={label} className="metric-tile">
                  <span className="muted-sm">{label}</span>
                  <strong>{val}</strong>
                </div>)}
              </div>

              <div className="form-stack tight">
                <span className="muted-sm">被引用 / 跨层血缘（点击直达）</span>
                {lineage.refs.length ? lineage.refs.map((ref, idx) => <button key={idx} type="button" className="lineage-link"
                  onClick={() => {
                    if (ref.select) setSelectedEl(ref.select)
                    pickTreeNode(ref.stage, ref.node, ref.view)
                  }}>
                  <Chip>{ref.badge}</Chip>
                  <span>{ref.label}</span>
                </button>) : <p className="muted-sm">暂无跨层引用记录。</p>}
              </div>
            </div> : <div className="inspector-body muted-sm">点击左侧树或模型图中的任意节点查看属性指标与跨层血缘。</div>}
          </aside>}
        </div>

        {/* Bottom Persistent Live Validation Bar (in stages 2~5) */}
        {isModelingStage && <footer className={`studio-validator ${topAlert ? (topAlert.severity === 'error' ? 'is-error' : 'is-warn') : 'is-ok'}`}>
          <div className="row wrap">
            <span>{topAlert ? (topAlert.severity === 'error' ? '⛔ 校验阻断：' : '⚠️ 实时校验：') + topAlert.text
              : '✓ 跨层校验通过：三层本体模型、EA 定义性规则与动作守卫保持一致。'}</span>
          </div>
          <div className="row">
            {topAlert && <button type="button" className="btn btn-sm" onClick={() => goStage(topAlert.stage)}>定位问题</button>}
            <button type="button" className="btn btn-sm btn-ghost validator-ai-btn"
              onClick={() => { goStage(7); setGovTab('quality') }}>
              <Icon name="spark" size="xs"/>AI 修复建议
            </button>
          </div>
        </footer>}
      </div>
    </div>
  </div>
}

/* ---- Interactive Model Graphs for Layer 1 (Domain), Layer 2 (Business), Layer 3 (Data) ---- */

function DomainModelCanvas({ entities, relations, selectedId, onSelect }) {
  const cols = entities.length <= 4 ? 2 : 3
  const nodes = new Map(entities.map((e, i) => [
    e.id, { ...e, x: 42 + (i % cols) * 245, y: 42 + Math.floor(i / cols) * 128 },
  ]))
  const width = Math.max(560, 42 + cols * 245)
  const height = Math.max(320, 80 + Math.ceil(entities.length / cols) * 128)

  return <div className="model-canvas-box">
    <div className="model-legend row wrap">
      <span><i className="legend-dot" style={{ background: '#64748B' }}/>业务关系</span>
      <span><i className="legend-dot" style={{ background: '#0E7452' }}/>可叠加 (STACKABLE)</span>
      <span><i className="legend-dot" style={{ background: '#DC2626' }}/>互斥冲突 (MUTEX)</span>
      <span><i className="legend-dot" style={{ background: '#EA580C' }}/>隐式检查 (REQUIRES_CHECK)</span>
    </div>
    {entities.length ? <svg className="model-svg" viewBox={`0 0 ${width} ${height}`} role="group" aria-label="领域本体模型图">
      <defs>
        <marker id="arr-default" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="#94A3B8"/></marker>
        <marker id="arr-stack" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="#0E7452"/></marker>
        <marker id="arr-mutex" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="#DC2626"/></marker>
        <marker id="arr-check" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="#EA580C"/></marker>
      </defs>
      {relations.map(r => {
        const from = nodes.get(r.sourceId), to = nodes.get(r.targetId)
        if (!from || !to) return null
        const active = selectedId && (r.sourceId === selectedId || r.targetId === selectedId)
        const stroke = r.code === 'STACKABLE_WITH' ? '#0E7452'
          : r.code === 'MUTUALLY_EXCLUSIVE_WITH' ? '#DC2626'
          : r.code === 'REQUIRES_CHECK' ? '#EA580C' : (active ? '#0E7452' : '#94A3B8')
        const marker = r.code === 'STACKABLE_WITH' ? 'url(#arr-stack)'
          : r.code === 'MUTUALLY_EXCLUSIVE_WITH' ? 'url(#arr-mutex)'
          : r.code === 'REQUIRES_CHECK' ? 'url(#arr-check)' : 'url(#arr-default)'
        const dashed = r.code === 'STACKABLE_WITH' || r.code === 'MUTUALLY_EXCLUSIVE_WITH'
        const sx = from.x + 92, sy = from.y + 34, tx = to.x + 92, ty = to.y + 34
        const d = from.id === to.id
          ? `M ${from.x + 172} ${from.y + 12} c 42 -42, -32 -52, -48 -12`
          : `M ${sx} ${sy} Q ${(sx + tx) / 2} ${(sy + ty) / 2 - 26}, ${tx} ${ty}`
        return <g key={r.id} opacity={selectedId && !active ? 0.25 : 0.9}>
          <path d={d} fill="none" stroke={stroke} strokeWidth={active ? 2 : 1.3} strokeDasharray={dashed ? '5 4' : undefined} markerEnd={marker}>
            <title>{r.name} ({r.code} · {r.cardinality})</title>
          </path>
        </g>
      })}
      {[...nodes.values()].map(n => {
        const isSel = n.id === selectedId
        return <g key={n.id} transform={`translate(${n.x}, ${n.y})`} className="svg-node" role="button" tabIndex={0}
          onClick={() => onSelect(n.id)} onKeyDown={e => { if (e.key === 'Enter') onSelect(n.id) }}>
          <rect width="184" height="68" rx="9" fill={isSel ? '#ECFDF5' : '#FFFFFF'}
            stroke={isSel ? '#0E7452' : '#CBD5E1'} strokeWidth={isSel ? 2 : 1.2}/>
          <text x="12" y="25" fontSize="13" fontWeight="700" fill="#111827">{n.code.slice(0, 20)}</text>
          <text x="12" y="44" fontSize="11.5" fill="#475569">{n.name.slice(0, 13)}</text>
          <text x="12" y="59" fontSize="10" fill="#64748B">
            {(n.properties || []).length} 属性
          </text>
        </g>
      })}
    </svg> : <p className="muted empty-state">暂无核心对象，请切换到「结构化编辑」新增实体。</p>}
  </div>
}

function BusinessOrchestrationCanvas({ scenarioTemplates, intents, contracts, selectedId, onSelectAction }) {
  const rows = Math.max(scenarioTemplates.length, intents.length, contracts.length, 1)
  const height = Math.max(300, 64 + rows * 66)
  const scnPos = new Map(scenarioTemplates.map((s, i) => [s.scenarioId, { x: 24, y: 46 + i * 86, item: s }]))
  const intPos = new Map(intents.map((it, i) => [it.intentId, { x: 248, y: 40 + i * 62, item: it }]))
  const actPos = new Map(contracts.map((c, i) => [c.actionId, { x: 515, y: 40 + i * 66, item: c }]))

  return <div className="model-canvas-box">
    <div className="model-legend row wrap">
      <span>左：业务场景与隐式检查</span><span>→ 中：原子意图树</span><span>→ 右：Harness 动作契约（L0~L3 风险分级）</span>
    </div>
    {(intents.length || contracts.length) ? <svg className="model-svg" viewBox={`0 0 760 ${height}`} role="group" aria-label="业务本体编排图">
      <defs><marker id="biz-arr" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="#64748B"/></marker></defs>
      {intents.map(it => {
        const ip = intPos.get(it.intentId)
        return (it.boundActions || []).map(aid => {
          const ap = actPos.get(aid)
          if (!ip || !ap) return null
          const active = selectedId === aid
          return <path key={`${it.intentId}-${aid}`}
            d={`M ${ip.x + 204} ${ip.y + 24} C ${ip.x + 235} ${ip.y + 24}, ${ap.x - 32} ${ap.y + 26}, ${ap.x} ${ap.y + 26}`}
            fill="none" stroke={active ? '#0E7452' : '#94A3B8'} strokeWidth={active ? 2 : 1.2} markerEnd="url(#biz-arr)"/>
        })
      })}
      {[...scnPos.values()].map(({ x, y, item }) => <g key={item.scenarioId} transform={`translate(${x},${y})`}>
        <rect width="184" height="62" rx="8" fill="#FFFBEB" stroke="#F59E0B" strokeWidth="1.3"/>
        <text x="10" y="24" fontSize="12" fontWeight="700" fill="#92400E">{item.name.slice(0, 14)}</text>
        <text x="10" y="44" fontSize="10.5" fill="#B45309">{(item.implicitChecks || []).length} 项隐式风控检查</text>
      </g>)}
      {[...intPos.values()].map(({ x, y, item }) => <g key={item.intentId} transform={`translate(${x},${y})`}>
        <rect width="204" height="48" rx="8" fill="#EFF6FF" stroke="#93C5FD" strokeWidth="1.2"/>
        <text x="10" y="21" fontSize="11.5" fontWeight="700" fill="#1E3A8A">{item.name.slice(0, 15)}</text>
        <text x="10" y="38" fontSize="10" fill="#3B82F6">{item.domain} · {item.intentId}</text>
      </g>)}
      {[...actPos.values()].map(({ x, y, item }) => {
        const rm = RISK_META[item.riskLevel] || { short: 'L0', color: '#475569', bg: '#F8FAFC' }
        const sel = selectedId === item.actionId
        return <g key={item.actionId} transform={`translate(${x},${y})`} className="svg-node" role="button" tabIndex={0}
          onClick={() => onSelectAction(item.actionId)}>
          <rect width="222" height="52" rx="8" fill={sel ? rm.bg : '#FFFFFF'} stroke={sel ? rm.color : '#CBD5E1'} strokeWidth={sel ? 2 : 1.2}/>
          <text x="10" y="21" fontSize="11.5" fontWeight="700" fill="#111827">{item.displayName.slice(0, 15)}</text>
          <text x="10" y="39" fontSize="10" fill={rm.color}>{rm.short} · {(item.harnessPreHooks || []).length} 个守卫</text>
        </g>
      })}
    </svg> : <p className="muted empty-state">当前本体尚未配置意图与动作，请切换至「结构化编辑」或从 EA 标准动作库一键引入。</p>}
  </div>
}

function DataObdaCanvas({ staticMaps, resolvers, entities, neverLlm, selectedId, onSelectResolver, onSelectEntity }) {
  const leftCount = staticMaps.length + resolvers.length
  const height = Math.max(300, 64 + Math.max(leftCount, entities.length, 2) * 62)

  return <div className="model-canvas-box">
    <div className="model-legend row wrap">
      <span>左：物理台账表 & 实时微服务接口</span><span>→ 中：OBDA 联邦与脱敏网关</span><span>→ 右：本体核心对象</span>
    </div>
    {(leftCount > 0 || entities.length > 0) ? <svg className="model-svg" viewBox={`0 0 760 ${height}`} role="group" aria-label="数据本体 OBDA 流向图">
      <defs><marker id="dat-arr" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="#64748B"/></marker></defs>
      {/* Center OBDA Gateway */}
      <rect x="295" y="46" width="166" height={Math.max(150, height - 96)} rx="12" fill="#F5F3FF" stroke="#A78BFA" strokeDasharray="5 4" strokeWidth="1.5"/>
      <text x="378" y="82" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="#5B21B6">OBDA 联邦脱敏网关</text>
      <text x="378" y="106" textAnchor="middle" fontSize="10.5" fill="#6D28D9">热图谱物化 + 实时直查</text>
      <text x="378" y="128" textAnchor="middle" fontSize="10" fill="#DC2626">脱敏字段：{neverLlm.length} 项</text>
      <text x="378" y="148" textAnchor="middle" fontSize="10" fill="#0E7452">Session 强注入客户号</text>

      {staticMaps.map((m, i) => {
        const y = 40 + i * 56
        return <g key={`st-${i}`}>
          <path d={`M 234 ${y + 22} L 295 ${y + 22}`} stroke="#2563EB" strokeWidth="1.2" markerEnd="url(#dat-arr)"/>
          <g transform={`translate(20, ${y})`}>
            <rect width="214" height="44" rx="8" fill="#EFF6FF" stroke="#93C5FD"/>
            <text x="10" y="19" fontSize="11" fontWeight="700" fill="#1E40AF">{m.sourceTable.slice(0, 26)}</text>
            <text x="10" y="34" fontSize="9.5" fill="#3B82F6">静态台账 · {m.syncMode}</text>
          </g>
        </g>
      })}

      {resolvers.map((r, i) => {
        const y = 40 + (staticMaps.length + i) * 58
        const sel = selectedId === r.resolverId
        return <g key={`rs-${r.resolverId}`}>
          <path d={`M 234 ${y + 24} L 295 ${y + 24}`} stroke={sel ? '#EA580C' : '#F59E0B'} strokeWidth={sel ? 2 : 1.2} markerEnd="url(#dat-arr)"/>
          <g transform={`translate(20, ${y})`} className="svg-node" role="button" tabIndex={0} onClick={() => onSelectResolver(r.resolverId)}>
            <rect width="214" height="48" rx="8" fill={sel ? '#FFF7ED' : '#FFFFFF'} stroke={sel ? '#EA580C' : '#FCD34D'} strokeWidth={sel ? 2 : 1.2}/>
            <text x="10" y="19" fontSize="11" fontWeight="700" fill="#9A3412">⚡ {r.resolverId}</text>
            <text x="10" y="36" fontSize="9.5" fill="#B45309">{r.timeoutMs}ms · {(r.properties || '').slice(0, 22)}</text>
          </g>
        </g>
      })}

      {entities.slice(0, 8).map((e, i) => {
        const y = 40 + i * 56
        return <g key={`en-${e.id}`}>
          <path d={`M 461 ${y + 22} L 520 ${y + 22}`} stroke="#0E7452" strokeWidth="1.2" markerEnd="url(#dat-arr)"/>
          <g transform={`translate(520, ${y})`} className="svg-node" role="button" tabIndex={0} onClick={() => onSelectEntity(e.id)}>
            <rect width="216" height="44" rx="8" fill="#FFFFFF" stroke="#A7F3D0"/>
            <text x="10" y="19" fontSize="11.5" fontWeight="700" fill="#111827">{e.name} ({e.code.slice(0, 14)})</text>
            <text x="10" y="34" fontSize="9.5" fill="#0E7452">{(e.properties || []).length} 属性</text>
          </g>
        </g>
      })}
    </svg> : <p className="muted empty-state">暂无数据本体映射，请切换至「结构化编辑」配置台账表与实时接口。</p>}
  </div>
}
