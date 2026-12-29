import React, { useEffect, useMemo, useRef, useState } from 'react'
import { getRuleCategoryMeta, getRuleSourceMeta } from './rule-meta.js'
import { buildAboxData, AboxPanoramaCanvas, DualTboxAboxView } from './tbox-abox-views.jsx'

const RISK_META = {
  L0_READ_ONLY: { tag: 'L0', short: 'L0 只读', color: '#0E7452', bg: '#ECFDF5', border: '#A7F3D0' },
  L1_LOW_WRITE: { tag: 'L1', short: 'L1 低危', color: '#2563EB', bg: '#EFF6FF', border: '#BFDBFE' },
  L2_MEDIUM_SECURITY: { tag: 'L2', short: 'L2 中危', color: '#EA580C', bg: '#FFF7ED', border: '#FED7AA' },
  L3_HIGH_FINANCIAL: { tag: 'L3', short: 'L3 高危', color: '#DC2626', bg: '#FEF2F2', border: '#FECACA' },
}

const COGNITIVE_META = {
  fact: {
    label: '事实层',
    question: '有什么',
    archHint: '对应 领域本体（对象/关系）+ 数据本体（台账/实时查验/脱敏）',
    tone: 'brand',
    color: '#0E7452',
  },
  logic: {
    label: '事理层',
    question: '为什么',
    archHint: '对应 领域本体（业务规则、EA 红线公理与语义词典）',
    tone: 'amber',
    color: '#D97706',
  },
  action: {
    label: '行动层',
    question: '怎么做',
    archHint: '对应 业务本体（业务场景、意图分类与 L0~L3 动作守卫）',
    tone: 'blue',
    color: '#2563EB',
  },
}

function Chip({ tone = 'gray', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

function truncate(text, max) {
  const s = String(text || '')
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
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

function matchEntityToAction(entity, action, linkedIntents) {
  const code = (entity.code || '').toLowerCase()
  const name = (entity.name || '').toLowerCase()
  const props = [...(entity.properties || []), ...(entity.virtualProperties || []), entity.primaryKey || '']
    .map(p => String(p).toLowerCase())
    .filter(Boolean)

  const actionHay = `${action.actionId || ''} ${action.displayName || ''} ${(action.harnessPreHooks || []).join(' ')} ${action.sduiCardType || ''}`.toLowerCase()
  const intentSlots = linkedIntents.flatMap(it => it.slots || []).map(s => String(s).toLowerCase())

  if (code && actionHay.includes(code)) return true
  if (name && name.length >= 2 && actionHay.includes(name)) return true
  if (code === 'cardaccount' && (actionHay.includes('card') || actionHay.includes('overseas') || actionHay.includes('limit') || actionHay.includes('fx'))) return true
  if (code === 'benefit' && (actionHay.includes('benefit') || actionHay.includes('insurance') || actionHay.includes('enroll') || actionHay.includes('quota'))) return true
  if (code === 'lifescenario' && (actionHay.includes('overseas') || actionHay.includes('benefit') || actionHay.includes('optimal'))) return true
  if (code === 'customer' && (actionHay.includes('cust') || actionHay.includes('session'))) return true
  if (code === 'customertier' && (actionHay.includes('benefit') || actionHay.includes('optimal'))) return true
  if (code === 'ruleconstraint' && (actionHay.includes('solver') || actionHay.includes('deterministic') || actionHay.includes('check'))) return true
  if (code === 'retailborrower' && (actionHay.includes('cust') || actionHay.includes('credit') || actionHay.includes('session'))) return true
  if (code === 'loanapplication' && (actionHay.includes('loan') || actionHay.includes('credit') || actionHay.includes('approval') || actionHay.includes('supplement'))) return true
  if (code === 'collateralasset' && (actionHay.includes('collateral') || actionHay.includes('credit') || actionHay.includes('eligibility'))) return true
  if (code === 'creditreport' && (actionHay.includes('credit') || actionHay.includes('redline'))) return true
  if (code === 'incomeproof' && (actionHay.includes('supplement') || actionHay.includes('credit') || actionHay.includes('memo'))) return true
  if (code === 'riskrule' && (actionHay.includes('redline') || actionHay.includes('clause') || actionHay.includes('approval'))) return true
  if ((code === 'coreenterprise' || code === 'chainenterprise' || code === 'enterprise') && (actionHay.includes('corp') || actionHay.includes('enterprise') || actionHay.includes('supply') || actionHay.includes('visit') || actionHay.includes('guarantee') || actionHay.includes('scf'))) return true
  if (code === 'tradecontract' && (actionHay.includes('scf') || actionHay.includes('ar_') || actionHay.includes('prelimit'))) return true
  if (code === 'guaranteerisk' && (actionHay.includes('guarantee') || actionHay.includes('2hop') || actionHay.includes('risk'))) return true
  if (code === 'creditfacility' && (actionHay.includes('scf') || actionHay.includes('prelimit') || actionHay.includes('preapproval'))) return true
  if (code === 'prospectopportunity' && (actionHay.includes('visit') || actionHay.includes('crm') || actionHay.includes('rm_'))) return true

  for (const slot of intentSlots) {
    const cleanSlot = slot.split('=')[0].trim()
    if (cleanSlot.length >= 4 && props.some(p => p === cleanSlot || p.includes(cleanSlot) || cleanSlot.includes(p))) {
      return true
    }
  }
  return false
}

function matchEntityToRule(entity, ruleObj) {
  const hay = JSON.stringify(ruleObj || {}).toLowerCase()
  const code = (entity.code || '').toLowerCase()
  const name = (entity.name || '').toLowerCase()
  if (code && hay.includes(code)) return true
  if (name && name.length >= 2 && hay.includes(name)) return true
  if (code === 'cardaccount' && (hay.includes('visa') || hay.includes('银联') || hay.includes('卡') || hay.includes('overseas'))) return true
  if (code === 'benefit' && (hay.includes('权益') || hay.includes('返现') || hay.includes('险') || hay.includes('benefit'))) return true
  if (code === 'rewardtask' && (hay.includes('任务') || hay.includes('达标') || hay.includes('task'))) return true
  if (code === 'retailborrower' && (hay.includes('年龄') || hay.includes('借款人') || hay.includes('dti') || hay.includes('多头'))) return true
  if (code === 'loanapplication' && (hay.includes('期限') || hay.includes('消费贷') || hay.includes('抵押') || hay.includes('loan'))) return true
  if (code === 'collateralasset' && (hay.includes('ltv') || hay.includes('抵押') || hay.includes('押品') || hay.includes('appraised'))) return true
  if (code === 'creditreport' && (hay.includes('逾期') || hay.includes('连三累六') || hay.includes('征信') || hay.includes('query_cnt'))) return true
  if (code === 'incomeproof' && (hay.includes('流水') || hay.includes('收入') || hay.includes('coverage'))) return true
  if (code === 'coreenterprise' && (hay.includes('核心企业') || hay.includes('aa+') || hay.includes('core.'))) return true
  if (code === 'chainenterprise' && (hay.includes('链属') || hay.includes('担保圈') || hay.includes('ent.'))) return true
  if (code === 'tradecontract' && (hay.includes('应收账款') || hay.includes('确权') || hay.includes('confirmed_ar'))) return true
  if (code === 'guaranteerisk' && (hay.includes('担保') || hay.includes('2 跳') || hay.includes('guarantees'))) return true
  if (code === 'creditfacility' && (hay.includes('反向保理') || hay.includes('预授信') || hay.includes('pre_approved'))) return true
  if (code === 'prospectopportunity' && (hay.includes('拓客') || hay.includes('撞单') || hay.includes('crm'))) return true
  return (entity.properties || []).some(p => p.length >= 5 && hay.includes(p.toLowerCase()))
    || (entity.virtualProperties || []).some(p => p.length >= 5 && hay.includes(p.toLowerCase()))
}

function matchEntityToTerm(entity, term) {
  const hay = `${term.term || ''} ${(term.targets || []).join(' ')} ${term.context || ''}`.toLowerCase()
  const id = (entity.id || '').toLowerCase()
  const code = (entity.code || '').toLowerCase()
  const name = (entity.name || '').toLowerCase()
  return (id && hay.includes(id)) || (code && hay.includes(code)) || (name && name.length >= 2 && hay.includes(name))
}

function matchEntityToResolver(entity, resolver) {
  const propText = `${resolver.properties || ''} ${resolver.resolverId || ''} ${resolver.endpoint || ''}`.toLowerCase()
  if ((entity.virtualProperties || []).some(vp => vp && propText.includes(vp.toLowerCase()))) return true
  const code = (entity.code || '').toLowerCase()
  if (code === 'cardaccount' && propText.includes('card')) return true
  if (code === 'benefit' && (propText.includes('benefit') || propText.includes('quota'))) return true
  if ((code === 'customer' || code === 'retailborrower') && (propText.includes('cust') || propText.includes('aum') || propText.includes('income'))) return true
  if (code === 'creditreport' && propText.includes('pboc')) return true
  if (code === 'collateralasset' && propText.includes('collateral')) return true
  if (code === 'coreenterprise' && propText.includes('core_ar')) return true
  if (code === 'chainenterprise' && propText.includes('corp_risk')) return true
  if (code === 'tradecontract' && propText.includes('core_ar')) return true
  if (code === 'guaranteerisk' && propText.includes('corp_risk')) return true
  if (code === 'prospectopportunity' && propText.includes('crm_oppty')) return true
  return false
}

function matchEntityToTable(entity, tbl) {
  if (tbl.objectId && tbl.objectId === entity.id) return true
  if (tbl.objectName && tbl.objectName === entity.name) return true
  const hay = `${tbl.sourceTable || ''} ${tbl.objectName || ''}`.toLowerCase()
  return (entity.code && hay.includes(entity.code.toLowerCase()))
}

export function OntologyPanoramaWorkspace({
  project,
  entities,
  relations,
  rules,
  cards,
  axioms,
  displayTerms,
  scenarioTemplates,
  intents,
  contracts,
  staticMaps,
  resolvers,
  neverLlm,
  forcedFields,
  localScenario,
  currentInstance,
  currentGraph = null,
  enabledLayers = { domain: true, business: true, data: true },
  railHidden = false,
  onToggleRail,
  onJumpEdit,
  onGoStage,
  onGoToApps,
  onDownloadJson,
}) {
  const [subView, setSubView] = useState('canvas') // canvas (TBox) | abox | dual | spec
  const [specScope, setSpecScope] = useState('tbox') // tbox | abox
  const [specFormat, setSpecFormat] = useState('yaml')
  const [copiedSpec, setCopiedSpec] = useState(false)
  const [showBands, setShowBands] = useState({
    fact: true,
    logic: true,
    action: Boolean(enabledLayers.business),
  })
  const [zoom, setZoom] = useState(1)
  const [focusKey, setFocusKey] = useState(null)
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const svgRef = useRef(null)

  useEffect(() => {
    setShowBands({
      fact: true,
      logic: true,
      action: Boolean(enabledLayers.business),
    })
    setFocusKey(null)
  }, [enabledLayers.business, project.id])

  const abox = useMemo(
    () => buildAboxData(project, currentGraph, entities, relations),
    [project, currentGraph, entities, relations]
  )

  const allRules = useMemo(() => {
    const out = []
    for (const r of rules) {
      const cMeta = getRuleCategoryMeta(r)
      const sMeta = getRuleSourceMeta(r)
      out.push({
        key: `rul:${r.id}`,
        id: r.id,
        kind: `${cMeta.icon} ${cMeta.label} · ${sMeta.short}`,
        categoryMeta: cMeta,
        sourceMeta: sMeta,
        hard: Boolean(r.hardConstraint || r.eaSourceId || (r.id || '').startsWith('EA_') || cMeta.id === 'constraint'),
        title: r.name || r.id,
        formula: r.condition || '',
        desc: r.outcome || r.condition || r.scope || '',
        raw: r,
      })
    }
    for (const a of axioms) {
      const cMeta = getRuleCategoryMeta(a)
      const sMeta = getRuleSourceMeta(a)
      out.push({
        key: `rul:${a.axiomId}`,
        id: a.axiomId,
        kind: `${cMeta.icon} ${cMeta.label} (${a.engine || 'CEL'}) · ${sMeta.short}`,
        categoryMeta: cMeta,
        sourceMeta: sMeta,
        hard: true,
        title: a.name || a.axiomId,
        formula: a.expression || '',
        desc: a.summary || a.expression || '',
        raw: a,
      })
    }
    for (const c of cards) {
      out.push({
        key: `rul:${c.id}`,
        id: c.id,
        kind: '🚧 准入红线 · 知识库抽取',
        hard: false,
        title: c.name || c.id,
        formula: c.condition || '',
        desc: c.summary || c.condition || '',
        raw: c,
      })
    }
    return out
  }, [rules, cards, axioms])

  // Pre-bind data sources (static tables & real-time resolvers) directly onto each Fact entity!
  const entityDataTags = useMemo(() => {
    const map = new Map()
    for (const e of entities) {
      const matchedRes = enabledLayers.data ? resolvers.filter(r => matchEntityToResolver(e, r)) : []
      const matchedTbl = enabledLayers.data ? staticMaps.filter(m => matchEntityToTable(e, m)) : []
      const isSensitive = e.securityLevel === 'L3' || e.securityLevel === 'L4'
        || (e.properties || []).some(p => neverLlm.includes(p))
      map.set(e.id, { resolvers: matchedRes, tables: matchedTbl, isSensitive })
    }
    return map
  }, [entities, resolvers, staticMaps, neverLlm, enabledLayers.data])

  // Build cognitive 3-band layout: ① 事实层 -> ② 事理层 -> ③ 行动层
  const graph = useMemo(() => {
    const W = 1040
    const nodeMap = new Map()
    const links = [] // { id, from, to, kind: 'fact-rel'|'act-flow'|'trace', color, dashed, label }

    const register = (key, data) => nodeMap.set(key, { key, ...data })
    let cursorY = 14

    // ================= BAND 1: ① 事实层（有什么） =================
    let factBand = null
    if (showBands.fact) {
      const bandTop = cursorY
      const innerTop = bandTop + 44
      const entCount = entities.length
      const cols = entCount <= 3 ? Math.max(1, entCount) : (entCount <= 6 ? 3 : 4)
      const entW = cols === 4 ? 228 : (cols === 3 ? 304 : 316)
      const entH = enabledLayers.data ? 86 : 74
      const gapX = cols === 4 ? 18 : 26
      const gapY = 26
      const rowTotalW = cols * entW + (cols - 1) * gapX
      const startX = Math.max(36, Math.round((W - rowTotalW) / 2))

      entities.forEach((e, i) => {
        const col = i % cols
        const row = Math.floor(i / cols)
        const x = startX + col * (entW + gapX)
        const y = innerTop + row * (entH + gapY)
        const dTag = entityDataTags.get(e.id) || { resolvers: [], tables: [], isSensitive: false }
        register(`ent:${e.id}`, {
          band: 'fact',
          archTag: dTag.resolvers.length || dTag.tables.length ? '领域本体(对象) + 数据本体(实时查验)' : '领域本体(核心对象)',
          nodeType: 'entity',
          x, y, w: entW, h: entH,
          title: e.name,
          code: e.code,
          dataTag: dTag,
          item: e,
          editTarget: { stage: 2, node: 'entities', view: 'edit', select: { kind: 'entity', id: e.id } },
        })
      })

      const entRows = Math.ceil(Math.max(1, entCount) / cols)
      let bottomY = innerTop + entRows * (entH + gapY) - 10

      // Compact inline Data & Security footer strip inside Fact Band (only when Data layer is enabled)
      let dataStripY = null
      const hasData = enabledLayers.data && (staticMaps.length > 0 || resolvers.length > 0 || neverLlm.length > 0)
      if (hasData) {
        dataStripY = bottomY + 6
        let pillX = 36
        resolvers.slice(0, 3).forEach(r => {
          const pw = 212
          register(`res:${r.resolverId}`, {
            band: 'fact',
            archTag: '数据本体 · 实时联邦接口 (OBDA)',
            nodeType: 'resolver',
            x: pillX, y: dataStripY + 6, w: pw, h: 30,
            title: `⚡ ${r.resolverId} (${r.timeoutMs}ms)`,
            code: r.endpoint,
            item: r,
            editTarget: { stage: 5, node: 'resolvers', view: 'edit', select: { kind: 'resolver', id: r.resolverId } },
          })
          pillX += pw + 10
        })
        if (neverLlm.length > 0 || forcedFields.length > 0) {
          const sw = Math.max(240, W - 36 - pillX)
          register('sec:shield', {
            band: 'fact',
            archTag: '数据本体 · 安全脱敏与身份注入',
            nodeType: 'security',
            x: pillX, y: dataStripY + 6, w: sw, h: 30,
            title: `🛡️ 脱敏 ${neverLlm.length} 项 · Session 强注入 ${forcedFields.length} 项`,
            code: 'OBDA_SECURITY_POLICY',
            item: { neverLlm, forcedFields },
            editTarget: { stage: 5, node: 'security', view: 'edit' },
          })
        }
        bottomY = dataStripY + 44
      }

      const bandBottom = bottomY + 10
      factBand = { top: bandTop, height: bandBottom - bandTop, dataStripY, hasData }
      cursorY = bandBottom + 18
    }

    // ================= BAND 2: ② 事理层（为什么） =================
    let logicBand = null
    if (showBands.logic) {
      const bandTop = cursorY
      const innerTop = bandTop + 44

      // Left column: Rules & Axioms (x=36, w=564; 2 sub-columns of 276px)
      const visRules = allRules.slice(0, 8)
      const ruleW = 276, ruleH = 44, rGapX = 12, rGapY = 8
      visRules.forEach((r, i) => {
        const col = i % 2, row = Math.floor(i / 2)
        register(r.key, {
          band: 'logic',
          archTag: `领域本体 · ${r.kind}`,
          nodeType: 'rule',
          x: 36 + col * (ruleW + rGapX),
          y: innerTop + 22 + row * (ruleH + rGapY),
          w: ruleW, h: ruleH,
          title: r.title,
          sub: r.formula || r.desc,
          code: r.id,
          hard: r.hard,
          item: r,
          editTarget: { stage: 2, node: 'rules', view: 'edit' },
        })
      })
      const ruleRows = Math.ceil(Math.max(1, visRules.length) / 2)
      const rulesBottom = innerTop + 22 + ruleRows * (ruleH + rGapY)

      // Right column: Semantic Dictionary Terms (x=622, w=382; 1 clean list or 2 cols)
      const visTerms = displayTerms.slice(0, 8)
      const termCols = visTerms.length > 4 ? 2 : 1
      const termW = termCols === 2 ? 186 : 382
      const termH = 38, tGapX = 10, tGapY = 8
      visTerms.forEach((t, i) => {
        const col = i % termCols, row = Math.floor(i / termCols)
        register(`trm:${t.term}`, {
          band: 'logic',
          archTag: '领域本体 · 双轨语义词典',
          nodeType: 'term',
          x: 622 + col * (termW + tGapX),
          y: innerTop + 22 + row * (termH + tGapY),
          w: termW, h: termH,
          title: t.term,
          sub: (t.targets || []).join(' / '),
          code: t.kind,
          item: t,
          editTarget: { stage: 3, node: 'terms', view: 'edit' },
        })
      })
      const termRows = Math.ceil(Math.max(1, visTerms.length) / termCols)
      const termsBottom = innerTop + 22 + termRows * (termH + tGapY)

      const bandBottom = Math.max(rulesBottom, termsBottom, innerTop + 88) + 10
      logicBand = {
        top: bandTop,
        height: bandBottom - bandTop,
        innerTop,
        extraRules: Math.max(0, allRules.length - visRules.length),
        extraTerms: Math.max(0, displayTerms.length - visTerms.length),
      }
      cursorY = bandBottom + 18
    }

    // ================= BAND 3: ③ 行动层（怎么做） =================
    let actionBand = null
    if (showBands.action && enabledLayers.business) {
      const bandTop = cursorY
      const innerTop = bandTop + 44
      const hasBiz = scenarioTemplates.length > 0 || intents.length > 0 || contracts.length > 0

      if (hasBiz) {
        const scnH = 60, scnGap = 10
        scenarioTemplates.forEach((s, i) => {
          register(`scn:${s.scenarioId}`, {
            band: 'action',
            archTag: '业务本体 · 业务场景与隐式检查',
            nodeType: 'scenario',
            x: 36, y: innerTop + i * (scnH + scnGap), w: 226, h: scnH,
            title: s.name,
            sub: `${(s.implicitChecks || []).length} 项隐式风控检查`,
            code: s.scenarioId,
            item: s,
            editTarget: { stage: 4, node: 'scenarios', view: 'edit' },
          })
        })
        const scnBottom = innerTop + Math.max(1, scenarioTemplates.length) * (scnH + scnGap)

        const intCols = intents.length > 4 ? 2 : 1
        const intW = intCols === 2 ? 172 : 284
        const intH = 44, intGapX = 10, intGapY = 8
        const intStartX = scenarioTemplates.length ? 290 : 36
        intents.forEach((it, i) => {
          const col = i % intCols, row = Math.floor(i / intCols)
          register(`int:${it.intentId}`, {
            band: 'action',
            archTag: '业务本体 · 原子意图',
            nodeType: 'intent',
            x: intStartX + col * (intW + intGapX),
            y: innerTop + row * (intH + intGapY),
            w: intW, h: intH,
            title: it.name,
            sub: it.domain || it.intentId,
            code: it.intentId,
            item: it,
            editTarget: { stage: 4, node: 'intents', view: 'edit' },
          })
        })
        const intBottom = innerTop + Math.ceil(Math.max(1, intents.length) / intCols) * (intH + intGapY)

        const actCols = contracts.length > 4 ? 2 : 1
        const actW = actCols === 2 ? 168 : 326
        const actH = 48, actGapX = 10, actGapY = 8
        const actStartX = 670
        contracts.forEach((c, i) => {
          const col = i % actCols, row = Math.floor(i / actCols)
          const rm = RISK_META[c.riskLevel] || RISK_META.L0_READ_ONLY
          register(`act:${c.actionId}`, {
            band: 'action',
            archTag: `业务本体 · ${rm.short} 动作契约`,
            nodeType: 'action',
            x: actStartX + col * (actW + actGapX),
            y: innerTop + row * (actH + actGapY),
            w: actW, h: actH,
            title: c.displayName,
            sub: `${rm.short} · ${(c.harnessPreHooks || []).length} 个前置守卫`,
            code: c.actionId,
            risk: rm,
            item: c,
            editTarget: { stage: 4, node: 'actions', view: 'edit', select: { kind: 'action', id: c.actionId } },
          })
        })
        const actBottom = innerTop + Math.ceil(Math.max(1, contracts.length) / actCols) * (actH + actGapY)

        const bandBottom = Math.max(scnBottom, intBottom, actBottom) + 10
        actionBand = { top: bandTop, height: bandBottom - bandTop }
        cursorY = bandBottom + 14
      } else {
        actionBand = { top: bandTop, height: 92, empty: true }
        cursorY = bandTop + 106
      }
    }

    // ================= LINKS (Intra-Band Clean + On-Demand Trace) =================

    // 1. Fact-band entity relations (always visible, clean)
    relations.forEach(r => {
      const fk = `ent:${r.sourceId}`, tk = `ent:${r.targetId}`
      if (!nodeMap.has(fk) || !nodeMap.has(tk)) return
      const color = r.code === 'STACKABLE_WITH' ? '#0E7452'
        : r.code === 'MUTUALLY_EXCLUSIVE_WITH' ? '#DC2626'
        : r.code === 'REQUIRES_CHECK' ? '#EA580C' : '#64748B'
      const dashed = r.code === 'STACKABLE_WITH' || r.code === 'MUTUALLY_EXCLUSIVE_WITH'
      links.push({ id: `rel:${r.id}`, from: fk, to: tk, kind: 'fact-rel', color, dashed, label: `${r.name} (${r.code} · ${r.cardinality})`, raw: r })
    })

    // 2. Action-band internal flow: Scenario -> Intent -> Action (always visible, clean)
    scenarioTemplates.forEach(s => {
      const sk = `scn:${s.scenarioId}`
      if (!nodeMap.has(sk)) return
      const linked = new Set((s.implicitChecks || []).map(ch => ch.activateIntent).filter(Boolean))
      intents.forEach(it => {
        if (linked.has(it.intentId) || (it.slots || []).some(sl => String(sl).includes('scenario'))) {
          if (nodeMap.has(`int:${it.intentId}`)) {
            links.push({ id: `${sk}->int:${it.intentId}`, from: sk, to: `int:${it.intentId}`, kind: 'act-flow', color: '#D97706', label: '触发意图' })
          }
        }
      })
    })
    intents.forEach(it => {
      const ik = `int:${it.intentId}`
      if (!nodeMap.has(ik)) return
      ;(it.boundActions || []).forEach(aid => {
        const ak = `act:${aid}`
        if (nodeMap.has(ak)) {
          links.push({ id: `${ik}->${ak}`, from: ik, to: ak, kind: 'act-flow', color: '#3B82F6', label: '绑定动作' })
        }
      })
    })

    // 3. Cross-layer cognitive trace links (ONLY drawn when user focuses a node -> zero clutter!)
    allRules.forEach(r => {
      if (!nodeMap.has(r.key)) return
      entities.forEach(e => {
        const ek = `ent:${e.id}`
        if (nodeMap.has(ek) && matchEntityToRule(e, r.raw)) {
          links.push({ id: `tr:${ek}-${r.key}`, from: ek, to: r.key, kind: 'trace', color: '#D97706', label: `事理约束 ${e.name}` })
        }
      })
    })
    displayTerms.forEach(t => {
      const tk = `trm:${t.term}`
      if (!nodeMap.has(tk)) return
      entities.forEach(e => {
        const ek = `ent:${e.id}`
        if (nodeMap.has(ek) && matchEntityToTerm(e, t)) {
          links.push({ id: `tr:${ek}-${tk}`, from: ek, to: tk, kind: 'trace', color: '#EA580C', label: `语义映射 ${e.name}` })
        }
      })
    })
    contracts.forEach(c => {
      const ak = `act:${c.actionId}`
      if (!nodeMap.has(ak)) return
      const linkedIntents = intents.filter(it => (it.boundActions || []).includes(c.actionId))
      entities.forEach(e => {
        const ek = `ent:${e.id}`
        if (nodeMap.has(ek) && matchEntityToAction(e, c, linkedIntents)) {
          links.push({ id: `tr:${ek}-${ak}`, from: ek, to: ak, kind: 'trace', color: '#2563EB', label: `行动操作 ${e.name}` })
        }
      })
    })
    resolvers.forEach(r => {
      const rk = `res:${r.resolverId}`
      if (!nodeMap.has(rk)) return
      entities.forEach(e => {
        const ek = `ent:${e.id}`
        if (nodeMap.has(ek) && matchEntityToResolver(e, r)) {
          links.push({ id: `tr:${rk}-${ek}`, from: rk, to: ek, kind: 'trace', color: '#EA580C', dashed: true, label: `实时查验 ${e.name}` })
        }
      })
    })
    if (nodeMap.has('sec:shield')) {
      entities.forEach(e => {
        const ek = `ent:${e.id}`
        if (nodeMap.has(ek) && entityDataTags.get(e.id)?.isSensitive) {
          links.push({ id: `tr:sec-${ek}`, from: 'sec:shield', to: ek, kind: 'trace', color: '#DC2626', dashed: true, label: `脱敏保护 ${e.name}` })
        }
      })
    }

    return {
      width: W,
      height: Math.max(340, cursorY),
      factBand,
      logicBand,
      actionBand,
      nodeMap,
      nodes: [...nodeMap.values()],
      links,
    }
  }, [showBands, enabledLayers, entities, relations, allRules, displayTerms, scenarioTemplates, intents, contracts, staticMaps, resolvers, neverLlm, forcedFields, entityDataTags])

  // Compute 2-hop cognitive chain (事实 <-> 事理 <-> 行动) on focus
  const trace = useMemo(() => {
    if (!focusKey || !graph.nodeMap.has(focusKey)) {
      return { activeNodes: null, activeLinks: null, grouped: null }
    }
    const adj = new Map()
    for (const l of graph.links) {
      if (!adj.has(l.from)) adj.set(l.from, [])
      if (!adj.has(l.to)) adj.set(l.to, [])
      adj.get(l.from).push({ other: l.to, link: l })
      adj.get(l.to).push({ other: l.from, link: l })
    }
    const activeNodes = new Set([focusKey])
    const activeLinks = new Set()
    const focusNode = graph.nodeMap.get(focusKey)

    const hop1 = adj.get(focusKey) || []
    for (const { other, link } of hop1) {
      activeNodes.add(other)
      activeLinks.add(link.id)
    }
    for (const { other } of hop1) {
      const midNode = graph.nodeMap.get(other)
      if (!midNode) continue
      for (const { other: third, link } of (adj.get(other) || [])) {
        const thirdNode = graph.nodeMap.get(third)
        if (!thirdNode) continue
        if (thirdNode.band !== focusNode.band || (focusNode.band === 'action' && thirdNode.band === 'action')) {
          activeNodes.add(third)
          activeLinks.add(link.id)
        }
      }
    }

    const grouped = { fact: [], logic: [], action: [] }
    for (const k of activeNodes) {
      if (k === focusKey) continue
      const n = graph.nodeMap.get(k)
      if (n && grouped[n.band]) grouped[n.band].push(n)
    }
    return { activeNodes, activeLinks, grouped }
  }, [focusKey, graph])

  const focusedNode = focusKey ? graph.nodeMap.get(focusKey) : null

  const fullSpec = useMemo(() => ({
    ontologyPlatform: '本体智能平台 · 事实/事理/行动全景规范',
    project: { id: project.id, name: project.name, revision: project.revision, status: project.stage === 7 ? 'PUBLISHED' : 'DRAFT' },
    factLayer_domainAndData: {
      entities: entities.map(({ propertyText, ...rest }) => rest),
      relations: relations.map(({ propertyText, ...rest }) => rest),
      ...(enabledLayers.data ? { staticGraphMappings: staticMaps, federatedVirtualResolvers: resolvers, securityPolicy: { neverExposeToLlm: neverLlm, sessionForcedFields: forcedFields } } : {}),
    },
    logicLayer_rulesAndSemantics: { rules, cards, axioms, semanticDictionary: displayTerms },
    ...(enabledLayers.business ? { actionLayer_businessOntology: { scenarioTemplates, intents, actionContracts: contracts } } : {}),
  }), [project, entities, relations, rules, cards, axioms, displayTerms, scenarioTemplates, intents, contracts, staticMaps, resolvers, neverLlm, forcedFields, enabledLayers])

  const fullSpecText = useMemo(() => (
    specFormat === 'yaml' ? toYaml(fullSpec) : JSON.stringify(fullSpec, null, 2)
  ), [specFormat, fullSpec])

  const activeSpecText = useMemo(() => {
    const obj = specScope === 'tbox' ? fullSpec : abox
    return specFormat === 'yaml' ? toYaml(obj) : JSON.stringify(obj, null, 2)
  }, [specScope, specFormat, fullSpec, abox])

  function copyFullSpec() {
    navigator.clipboard?.writeText(activeSpecText)
    setCopiedSpec(true)
    window.setTimeout(() => setCopiedSpec(false), 1800)
  }

  function exportSvg() {
    if (!svgRef.current) return
    const clone = svgRef.current.cloneNode(true)
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(graph.width))
    clone.setAttribute('height', String(graph.height))
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    bg.setAttribute('width', '100%')
    bg.setAttribute('height', '100%')
    bg.setAttribute('fill', '#F8FAFC')
    clone.insertBefore(bg, clone.firstChild)
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`
    const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${project.name}-事实事理行动全貌图.svg`
    a.click()
    URL.revokeObjectURL(url)
  }

  function businessNarrative(node) {
    if (!node) return ''
    if (node.nodeType === 'entity') {
      const e = node.item
      const resNames = (node.dataTag?.resolvers || []).map(r => r.resolverId)
      return `【事实层】「${e.name}」是业务判断所依赖的客观事实对象（${(e.properties || []).length} 项基础属性）${resNames.length ? `，通过实时接口 ${resNames.join('、')} 现场查验最新状态` : ''}。`
    }
    if (node.nodeType === 'rule') {
      return `【事理层】「${node.title}」定义了业务成败的判断规律与底线：${node.item.desc || node.sub}。`
    }
    if (node.nodeType === 'term') {
      const t = node.item
      return `【事理层】将一线行话/口语「${t.term}」准确翻译并消歧为标准事实概念（${(t.targets || []).join('、')}），避免大模型听错口径。`
    }
    if (node.nodeType === 'action') {
      const c = node.item
      const rm = RISK_META[c.riskLevel] || RISK_META.L0_READ_ONLY
      return `【行动层】「${c.displayName}」按 ${rm.short} 风险分级受控执行（${c.requiresUserConfirm ? '需用户/审批人显式确认' : '只读自动执行'}），内置 ${(c.harnessPreHooks || []).length} 道前置守卫。`
    }
    if (node.nodeType === 'intent') {
      const it = node.item
      return `【行动层】「${it.name}」负责承接业务诉求，识别关键参数后驱动下游 ${(it.boundActions || []).length} 个受控动作。`
    }
    if (node.nodeType === 'scenario') {
      const s = node.item
      return `【行动层】「${s.name}」作为高频场景入口，自动触发 ${(s.implicitChecks || []).length} 项隐式风控扫描，把潜在红线前置拦截。`
    }
    if (node.nodeType === 'resolver') {
      const r = node.item
      return `【事实层 · 实时查验】接口「${r.resolverId}」在 ${r.timeoutMs}ms 内直连行内系统获取最新事实字段（${r.properties}），避免陈旧数据误判。`
    }
    return `【事实层 · 合规保护】强制拦截 ${neverLlm.length} 项敏感字段不进入模型上下文，并由会话网关强注入 ${forcedFields.length} 项身份凭证。`
  }

  const quickTraces = useMemo(() => {
    const picks = []
    if (entities[1]) picks.push({ key: `ent:${entities[1].id}`, label: `事实穿透：${entities[1].name}` })
    else if (entities[0]) picks.push({ key: `ent:${entities[0].id}`, label: `事实穿透：${entities[0].name}` })
    const hardRule = allRules.find(r => r.hard) || allRules[0]
    if (hardRule) picks.push({ key: hardRule.key, label: `事理红线：${truncate(hardRule.title, 14)}` })
    const keyAct = contracts.find(c => c.riskLevel === 'L2_MEDIUM_SECURITY' || c.riskLevel === 'L3_HIGH_FINANCIAL') || contracts[0]
    if (keyAct && enabledLayers.business) picks.push({ key: `act:${keyAct.actionId}`, label: `行动守卫：${truncate(keyAct.displayName, 14)}` })
    return picks
  }, [entities, allRules, contracts, enabledLayers.business])

  const renderEdgePath = link => {
    const a = graph.nodeMap.get(link.from)
    const b = graph.nodeMap.get(link.to)
    if (!a || !b) return null
    const highlighted = trace.activeLinks ? trace.activeLinks.has(link.id) : false
    const dimmed = trace.activeLinks && !highlighted

    // Only draw cross-band trace arcs when a node is actively focused (keeps default view ultra-clean!)
    if (link.kind === 'trace' && !highlighted) return null

    if (link.kind === 'fact-rel') {
      const sx = a.x + a.w / 2, sy = a.y + a.h / 2
      const tx = b.x + b.w / 2, ty = b.y + b.h / 2
      const d = a.key === b.key
        ? `M ${a.x + a.w - 16} ${a.y + 8} c 36 -34, -28 -42, -44 -6`
        : `M ${sx} ${sy} Q ${(sx + tx) / 2} ${(sy + ty) / 2 - 20}, ${tx} ${ty}`
      return <path key={link.id} d={d} fill="none"
        stroke={link.color}
        strokeWidth={highlighted ? 2.4 : 1.35}
        strokeDasharray={link.dashed ? '5 4' : undefined}
        opacity={dimmed ? 0.12 : (highlighted ? 0.96 : 0.65)}>
        <title>{link.label}</title>
      </path>
    }

    if (link.kind === 'act-flow') {
      const sx = a.x + a.w, sy = a.y + a.h / 2
      const tx = b.x, ty = b.y + b.h / 2
      const cx = (sx + tx) / 2
      const d = `M ${sx} ${sy} C ${cx} ${sy}, ${cx} ${ty}, ${tx} ${ty}`
      return <path key={link.id} d={d} fill="none"
        stroke={link.color}
        strokeWidth={highlighted ? 2.3 : 1.3}
        opacity={dimmed ? 0.12 : (highlighted ? 0.96 : 0.68)}>
        <title>{link.label}</title>
      </path>
    }

    // Active cross-band cognitive trace arc
    const fromTop = a.y < b.y
    const sx = a.x + a.w / 2, sy = fromTop ? a.y + a.h : a.y
    const tx = b.x + b.w / 2, ty = fromTop ? b.y : b.y + b.h
    const midY = (sy + ty) / 2
    const d = `M ${sx} ${sy} C ${sx} ${midY}, ${tx} ${midY}, ${tx} ${ty}`
    return <path key={link.id} d={d} fill="none"
      stroke={link.color}
      strokeWidth={2.2}
      strokeDasharray={link.dashed ? '5 4' : undefined}
      opacity={0.9}>
      <title>{link.label}</title>
    </path>
  }

  return <div className="panorama-shell">
    {/* Ultra-Slim Single-Line TBox & ABox Summary Strip */}
    <div className="panorama-summary-strip">
      <button type="button" className={`pano-stat dom ${subView === 'canvas' ? 'is-active' : ''}`}
        title={COGNITIVE_META.fact.archHint} onClick={() => setSubView('canvas')}>
        <i className="legend-dot" style={{ background: '#0E7452' }}/>
        <span className="pano-stat-lbl">TBox · 事实/事理/行动</span>
        <strong>{entities.length}类·{relations.length}关系·{allRules.length}规则{enabledLayers.business ? `·${contracts.length}动作` : ''}</strong>
      </button>
      <button type="button" className={`pano-stat biz ${subView === 'abox' ? 'is-active' : ''}`}
        title="点击切换至 ABox 实例数据全貌图" onClick={() => setSubView('abox')}>
        <i className="legend-dot" style={{ background: '#2563EB' }}/>
        <span className="pano-stat-lbl">ABox · 实例化图谱</span>
        <strong>{abox.vertices.length}实体实例·{abox.edges.length}关系实例</strong>
      </button>
      <button type="button" className={`pano-stat sem ${subView === 'dual' ? 'is-active' : ''}`}
        title="点击查看 TBox 类型骨架与 ABox 实例数据的双向映射对照" onClick={() => setSubView('dual')}>
        <i className="legend-dot" style={{ background: '#D97706' }}/>
        <span className="pano-stat-lbl">TBox ⇄ ABox</span>
        <strong>类型与实例双向对照</strong>
      </button>
      <div className="pano-stat status">
        <Chip tone={project.stage === 7 ? 'brand' : 'amber'}>
          {project.stage === 7 ? '已发布生效' : (currentInstance?.state === 'completed' ? '待冻结发布' : '全景验收')}
        </Chip>
      </div>
    </div>

    {/* Compact Panorama Toolbar */}
    <div className="panorama-toolbar between wrap">
      <div className="row wrap">
        {onToggleRail && <button type="button" className="btn btn-sm" onClick={onToggleRail} title={railHidden ? '展开左侧工作流阶段栏' : '隐藏左侧工作流阶段栏，扩大全景视野'}>
          {railHidden ? '◨ 展开阶段栏' : '◧ 隐藏阶段栏'}
        </button>}
        <div className="seg">
          <button type="button" className={`seg-btn ${subView === 'canvas' ? 'active' : ''}`} onClick={() => setSubView('canvas')}>🏛️ TBox 本体骨架</button>
          <button type="button" className={`seg-btn ${subView === 'abox' ? 'active' : ''}`} onClick={() => setSubView('abox')}>📦 ABox 实例全貌</button>
          <button type="button" className={`seg-btn ${subView === 'dual' ? 'active' : ''}`} onClick={() => setSubView('dual')}>🔀 TBox ↔ ABox 对照</button>
          <button type="button" className={`seg-btn ${subView === 'spec' ? 'active' : ''}`} onClick={() => setSubView('spec')}>完整规范</button>
        </div>
        {subView === 'canvas' && <div className="row wrap pano-layer-toggles">
          {[
            ['fact', '① 事实层', '#0E7452'],
            ['logic', '② 事理层', '#D97706'],
            enabledLayers.business ? ['action', '③ 行动层', '#2563EB'] : null,
          ].filter(Boolean).map(([k, lbl, col]) => (
            <button key={k} type="button"
              className={`pano-toggle ${showBands[k] ? 'on' : ''}`}
              onClick={() => setShowBands(prev => ({ ...prev, [k]: !prev[k] }))}>
              <i className="legend-dot" style={{ background: showBands[k] ? col : '#CBD5E1' }}/>{lbl}
            </button>
          ))}
        </div>}
        {(subView === 'canvas' || subView === 'abox') && <div className="pano-tip-wrap" tabIndex={0} aria-label="操作提示与 TBox/ABox 说明">
          <span className="pano-tip-icon" aria-hidden="true">💡</span>
          <div className="pano-tip-popover" role="tooltip">
            <div className="pano-tip-title">TBox 本体骨架 vs ABox 实例全貌提示</div>
            <p><strong>TBox（本体骨架）</strong>展示抽象的对象类、关系类、5类语义规则与 L0~L3 动作契约；<strong>ABox（实例全貌）</strong>展示灌入真实业务数据后的具体实体与关系实例。</p>
            <div className="pano-tip-arch">
              <div><b>① 事实层</b> ↔ 领域本体（对象类/关系类）+ 数据本体（实时查验/脱敏）</div>
              <div><b>② 事理层</b> ↔ 领域本体（5类规则、EA 公理与语义词典）</div>
              <div><b>③ 行动层</b> ↔ 业务本体（场景、意图与 L0~L3 动作守卫）</div>
            </div>
            <div className="pano-tip-legend">
              <span><i className="legend-dot" style={{ background: '#0E7452' }}/>可叠加关系</span>
              <span><i className="legend-dot" style={{ background: '#DC2626' }}/>互斥/拦截</span>
              <span><i className="legend-dot" style={{ background: '#EA580C' }}/>隐式风控/实时直查</span>
              <span><i className="legend-dot" style={{ background: '#2563EB' }}/>意图驱动/实例关联</span>
            </div>
          </div>
        </div>}
      </div>

      <div className="row wrap">
        {(subView === 'canvas' || subView === 'abox') && <>
          <div className="seg">
            <button type="button" className="seg-btn" onClick={() => setZoom(z => Math.max(0.7, +(z - 0.1).toFixed(2)))} title="缩小">−</button>
            <button type="button" className="seg-btn" onClick={() => setZoom(1)} title="重置缩放">{Math.round(zoom * 100)}%</button>
            <button type="button" className="seg-btn" onClick={() => setZoom(z => Math.min(1.35, +(z + 0.1).toFixed(2)))} title="放大">+</button>
          </div>
          {subView === 'canvas' && focusKey && <button type="button" className="btn btn-sm" onClick={() => setFocusKey(null)}>清除高亮</button>}
          <button type="button" className="btn btn-sm" onClick={() => setInspectorOpen(v => !v)}>
            {inspectorOpen ? '收起解读' : '展开解读'}
          </button>
          {subView === 'canvas' && <button type="button" className="btn btn-sm" onClick={exportSvg}>导出 SVG</button>}
        </>}
        {project.stage < 7
          ? <button type="button" className="btn btn-sm btn-brand" onClick={() => onGoStage(7)}>验收通过，进入质检 →</button>
          : <>
            <button type="button" className="btn btn-sm" onClick={() => onGoStage(8)}>阶段 8 实例化</button>
            <button type="button" className="btn btn-sm btn-brand" onClick={() => onGoToApps(project.releaseId)}>应用绑定 →</button>
          </>}
      </div>
    </div>

    {/* Main Panorama Area */}
    {subView === 'canvas' ? <div className={`panorama-split ${inspectorOpen ? '' : 'full-canvas'}`}>
      <div className="panorama-canvas-wrap">
        <div className="panorama-svg-scroll" onClick={e => { if (e.target === e.currentTarget || e.target.tagName === 'svg') setFocusKey(null) }}>
          <svg
            ref={svgRef}
            className="panorama-svg"
            viewBox={`0 0 ${graph.width} ${graph.height}`}
            style={{ width: `${Math.round(zoom * 100)}%`, minWidth: Math.round(graph.width * 0.72 * zoom) }}
            role="group"
            aria-label="事实层-事理层-行动层本体全貌图"
          >
            {/* BAND 1: 事实层 */}
            {graph.factBand && <g>
              <rect x="18" y={graph.factBand.top} width={graph.width - 36} height={graph.factBand.height} rx="14"
                fill="#F6FEF9" stroke="#A7F3D0" strokeWidth="1.4"/>
              <rect x="30" y={graph.factBand.top + 10} width="246" height="24" rx="12" fill="#D1FAE5"/>
              <text x="44" y={graph.factBand.top + 26} fontSize="12" fontWeight="800" fill="#065F46">
                ① 事实层 · 有什么（对象、关系与数据）
              </text>
              <text x={graph.width - 34} y={graph.factBand.top + 25} textAnchor="end" fontSize="10.5" fill="#047857" opacity="0.82">
                架构映射提示：领域本体（实体关系）{enabledLayers.data ? ' + 数据本体（台账/实时查验/脱敏）' : ''}
              </text>
              {graph.factBand.hasData && graph.factBand.dataStripY && <rect
                x="30" y={graph.factBand.dataStripY} width={graph.width - 60} height="42" rx="9"
                fill="#FFFFFF" stroke="#DDD6FE" strokeDasharray="4 3"/>}
            </g>}

            {/* Subtle flow arrow: 事实 -> 事理 */}
            {graph.factBand && graph.logicBand && <g>
              <text x={graph.width / 2} y={graph.logicBand.top - 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#94A3B8">▼ 依据客观事实进行规则判断 ▼</text>
            </g>}

            {/* BAND 2: 事理层 */}
            {graph.logicBand && <g>
              <rect x="18" y={graph.logicBand.top} width={graph.width - 36} height={graph.logicBand.height} rx="14"
                fill="#FFFDF6" stroke="#FDE68A" strokeWidth="1.4"/>
              <rect x="30" y={graph.logicBand.top + 10} width="256" height="24" rx="12" fill="#FEF3C7"/>
              <text x="44" y={graph.logicBand.top + 26} fontSize="12" fontWeight="800" fill="#92400E">
                ② 事理层 · 为什么（规则红线与语义口径）
              </text>
              <text x={graph.width - 34} y={graph.logicBand.top + 25} textAnchor="end" fontSize="10.5" fill="#B45309" opacity="0.82">
                架构映射提示：领域本体（业务规则、EA 确定性公理与双轨语义词典）
              </text>

              <text x="38" y={graph.logicBand.innerTop + 13} fontSize="11" fontWeight="700" fill="#92400E">
                📐 硬红线、业务规则与确定性算式（{allRules.length} 条{graph.logicBand.extraRules ? `，另 ${graph.logicBand.extraRules} 条` : ''}）
              </text>
              <text x="624" y={graph.logicBand.innerTop + 13} fontSize="11" fontWeight="700" fill="#9A3412">
                📖 一线行话与歧义消歧（{displayTerms.length} 条{graph.logicBand.extraTerms ? `，另 ${graph.logicBand.extraTerms} 条` : ''}）
              </text>
            </g>}

            {/* Subtle flow arrow: 事理 -> 行动 */}
            {graph.logicBand && graph.actionBand && <g>
              <text x={graph.width / 2} y={graph.actionBand.top - 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#94A3B8">▼ 依据规则结论触发分级行动 ▼</text>
            </g>}

            {/* BAND 3: 行动层 */}
            {graph.actionBand && <g>
              <rect x="18" y={graph.actionBand.top} width={graph.width - 36} height={graph.actionBand.height} rx="14"
                fill="#F8FBFF" stroke="#BFDBFE" strokeWidth="1.4"/>
              <rect x="30" y={graph.actionBand.top + 10} width="256" height="24" rx="12" fill="#DBEAFE"/>
              <text x="44" y={graph.actionBand.top + 26} fontSize="12" fontWeight="800" fill="#1E40AF">
                ③ 行动层 · 怎么做（场景、意图与受控动作）
              </text>
              <text x={graph.width - 34} y={graph.actionBand.top + 25} textAnchor="end" fontSize="10.5" fill="#2563EB" opacity="0.82">
                架构映射提示：业务本体（业务场景、原子意图与 Harness L0~L3 守卫）
              </text>
              {graph.actionBand.empty && <text x={graph.width / 2} y={graph.actionBand.top + 64} textAnchor="middle" fontSize="12" fill="#64748B">
                尚未配置业务场景与动作契约（可前往「业务编排与动作」按需补充）
              </text>}
            </g>}

            {/* Intra-band links */}
            <g>{graph.links.filter(l => l.kind !== 'trace').map(renderEdgePath)}</g>
            {/* Active cross-band trace arcs (rendered only on click!) */}
            <g>{graph.links.filter(l => l.kind === 'trace').map(renderEdgePath)}</g>

            {/* Nodes */}
            <g>
              {graph.nodes.map(n => {
                const isSelected = n.key === focusKey
                const isLinked = trace.activeNodes ? trace.activeNodes.has(n.key) : true
                const opacity = isLinked ? 1 : 0.22

                if (n.nodeType === 'entity') {
                  const e = n.item
                  const firstRes = n.dataTag?.resolvers?.[0]
                  const firstTbl = n.dataTag?.tables?.[0]
                  return <g key={n.key} transform={`translate(${n.x},${n.y})`} opacity={opacity}
                    className="svg-node" role="button" tabIndex={0}
                    onClick={ev => { ev.stopPropagation(); setFocusKey(n.key) }}>
                    <rect width={n.w} height={n.h} rx="10"
                      fill={isSelected ? '#ECFDF5' : '#FFFFFF'}
                      stroke={isSelected ? '#0E7452' : '#94A3B8'}
                      strokeWidth={isSelected ? 2.4 : 1.3}/>
                    <rect x="0" y="0" width="5" height={n.h} rx="2" fill="#0E7452"/>
                    <text x="14" y="23" fontSize="13.5" fontWeight="800" fill="#0F172A">{truncate(n.title, 15)}</text>
                    {n.dataTag?.isSensitive && <g transform={`translate(${n.w - 64}, 8)`}>
                      <rect width="54" height="17" rx="8" fill="#FEF2F2" stroke="#FECACA"/>
                      <text x="27" y="12" textAnchor="middle" fontSize="9" fontWeight="700" fill="#DC2626">🛡️ 脱敏</text>
                    </g>}
                    <text x="14" y="42" fontSize="10.5" fill="#475569">
                      {(e.properties || []).length} 基础属性
                    </text>
                    {enabledLayers.data && <text x="14" y="64" fontSize="9.8" fill={firstRes ? '#B45309' : '#6D28D9'}>
                      {firstRes
                        ? `⚡ 实时查验：${truncate(firstRes.resolverId, 20)} (${firstRes.timeoutMs}ms)`
                        : (firstTbl ? `🗄️ 台账源：${truncate(firstTbl.sourceTable, 26)}` : `标识：${truncate(e.code, 24)}`)}
                    </text>}
                    {!enabledLayers.data && <text x="14" y="60" fontSize="10" fill="#64748B" fontFamily="monospace">{truncate(e.code, 26)}</text>}
                  </g>
                }

                if (n.nodeType === 'resolver') {
                  return <g key={n.key} transform={`translate(${n.x},${n.y})`} opacity={opacity}
                    className="svg-node" role="button" tabIndex={0}
                    onClick={ev => { ev.stopPropagation(); setFocusKey(n.key) }}>
                    <rect width={n.w} height={n.h} rx="7"
                      fill={isSelected ? '#FFEDD5' : '#FFFBEB'}
                      stroke={isSelected ? '#EA580C' : '#FCD34D'}
                      strokeWidth={isSelected ? 2 : 1.1}/>
                    <text x="10" y="19" fontSize="10.5" fontWeight="700" fill="#9A3412">{truncate(n.title, 26)}</text>
                  </g>
                }

                if (n.nodeType === 'security') {
                  return <g key={n.key} transform={`translate(${n.x},${n.y})`} opacity={opacity}
                    className="svg-node" role="button" tabIndex={0}
                    onClick={ev => { ev.stopPropagation(); setFocusKey(n.key) }}>
                    <rect width={n.w} height={n.h} rx="7"
                      fill={isSelected ? '#FEE2E2' : '#FEF2F2'}
                      stroke={isSelected ? '#DC2626' : '#FCA5A5'}
                      strokeWidth={isSelected ? 2 : 1.1}/>
                    <text x="10" y="19" fontSize="10.5" fontWeight="700" fill="#991B1B">{truncate(n.title, 34)}</text>
                  </g>
                }

                if (n.nodeType === 'rule') {
                  return <g key={n.key} transform={`translate(${n.x},${n.y})`} opacity={opacity}
                    className="svg-node" role="button" tabIndex={0}
                    onClick={ev => { ev.stopPropagation(); setFocusKey(n.key) }}>
                    <rect width={n.w} height={n.h} rx="8"
                      fill={isSelected ? '#FEF3C7' : '#FFFFFF'}
                      stroke={isSelected ? '#D97706' : (n.hard ? '#FCA5A5' : '#E2E8F0')}
                      strokeWidth={isSelected ? 2.2 : 1.2}/>
                    <text x="10" y="18" fontSize="11" fontWeight="700" fill={n.hard ? '#991B1B' : '#1E293B'}>
                      {n.hard ? '🔒 ' : '📏 '}{truncate(n.title, 22)}
                    </text>
                    <text x="10" y="34" fontSize="9.5" fill="#64748B">{truncate(n.sub, 34)}</text>
                  </g>
                }

                if (n.nodeType === 'term') {
                  const isAmb = n.code === 'ambiguous'
                  return <g key={n.key} transform={`translate(${n.x},${n.y})`} opacity={opacity}
                    className="svg-node" role="button" tabIndex={0}
                    onClick={ev => { ev.stopPropagation(); setFocusKey(n.key) }}>
                    <rect width={n.w} height={n.h} rx="8"
                      fill={isSelected ? '#FFEDD5' : (isAmb ? '#FFF7ED' : '#FFFFFF')}
                      stroke={isSelected ? '#EA580C' : (isAmb ? '#FDBA74' : '#E2E8F0')}
                      strokeWidth={isSelected ? 2 : 1.1}/>
                    <text x="10" y="16" fontSize="11" fontWeight="700" fill={isAmb ? '#9A3412' : '#0F172A'}>
                      {isAmb ? '🔀 ' : '🔗 '}{truncate(n.title, 12)}
                    </text>
                    <text x="10" y="31" fontSize="9.5" fill="#64748B">→ {truncate(n.sub, n.w > 240 ? 34 : 18)}</text>
                  </g>
                }

                if (n.nodeType === 'scenario') {
                  return <g key={n.key} transform={`translate(${n.x},${n.y})`} opacity={opacity}
                    className="svg-node" role="button" tabIndex={0}
                    onClick={ev => { ev.stopPropagation(); setFocusKey(n.key) }}>
                    <rect width={n.w} height={n.h} rx="9"
                      fill={isSelected ? '#FEF3C7' : '#FFFBEB'}
                      stroke={isSelected ? '#D97706' : '#F59E0B'}
                      strokeWidth={isSelected ? 2.2 : 1.3}/>
                    <text x="12" y="24" fontSize="11.5" fontWeight="700" fill="#92400E">🎯 {truncate(n.title, 15)}</text>
                    <text x="12" y="44" fontSize="10" fill="#B45309">{truncate(n.sub, 20)}</text>
                  </g>
                }

                if (n.nodeType === 'intent') {
                  return <g key={n.key} transform={`translate(${n.x},${n.y})`} opacity={opacity}
                    className="svg-node" role="button" tabIndex={0}
                    onClick={ev => { ev.stopPropagation(); setFocusKey(n.key) }}>
                    <rect width={n.w} height={n.h} rx="8"
                      fill={isSelected ? '#DBEAFE' : '#FFFFFF'}
                      stroke={isSelected ? '#2563EB' : '#93C5FD'}
                      strokeWidth={isSelected ? 2.2 : 1.2}/>
                    <text x="10" y="19" fontSize="11" fontWeight="700" fill="#1E3A8A">{truncate(n.title, n.w > 200 ? 18 : 12)}</text>
                    <text x="10" y="34" fontSize="9.5" fill="#3B82F6">{truncate(n.sub, n.w > 200 ? 26 : 16)}</text>
                  </g>
                }

                // Action node
                const rm = n.risk || RISK_META.L0_READ_ONLY
                return <g key={n.key} transform={`translate(${n.x},${n.y})`} opacity={opacity}
                  className="svg-node" role="button" tabIndex={0}
                  onClick={ev => { ev.stopPropagation(); setFocusKey(n.key) }}>
                  <rect width={n.w} height={n.h} rx="9"
                    fill={isSelected ? rm.bg : '#FFFFFF'}
                    stroke={isSelected ? rm.color : rm.border}
                    strokeWidth={isSelected ? 2.3 : 1.3}/>
                  <rect x="8" y="8" width="26" height="16" rx="5" fill={rm.bg} stroke={rm.border}/>
                  <text x="21" y="19" textAnchor="middle" fontSize="9" fontWeight="800" fill={rm.color}>{rm.tag}</text>
                  <text x="40" y="20" fontSize="11" fontWeight="700" fill="#111827">{truncate(n.title, n.w > 220 ? 18 : 9)}</text>
                  <text x="10" y="38" fontSize="9.5" fill={rm.color}>{truncate(n.sub, n.w > 220 ? 28 : 17)}</text>
                </g>
              })}
            </g>
          </svg>
        </div>
      </div>

      {/* Right Business-Teacher Narrative Inspector */}
      {inspectorOpen && <aside className="panorama-inspector" aria-label="业务视角全貌解读">
        {focusedNode ? <div className="form-stack">
          <div className="between wrap">
            <Chip tone={COGNITIVE_META[focusedNode.band]?.tone || 'brand'}>
              {COGNITIVE_META[focusedNode.band]?.label} · {COGNITIVE_META[focusedNode.band]?.question}
            </Chip>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setFocusKey(null)}>返回总览</button>
          </div>

          <div>
            <h3 className="pano-ins-title">{focusedNode.title}</h3>
            <div className="muted-sm mono">{focusedNode.code}</div>
            {focusedNode.archTag && <div className="pano-arch-hint">架构映射提示：{focusedNode.archTag}</div>}
          </div>

          <div className="block pano-narrative">
            <strong>业务视角解读</strong>
            <p className="muted-sm">{businessNarrative(focusedNode)}</p>
          </div>

          <div className="form-stack tight">
            <strong className="muted-sm">事实 → 事理 → 行动 关联链路</strong>
            {['fact', 'logic', 'action'].map(bk => {
              const items = trace.grouped?.[bk] || []
              if (!items.length) return null
              return <div key={bk} className="form-stack tight">
                <span className="pano-chain-label">{COGNITIVE_META[bk].label}（{items.length}）</span>
                {items.slice(0, 5).map(item => (
                  <button key={item.key} type="button" className="lineage-link" onClick={() => setFocusKey(item.key)}>
                    <Chip tone={COGNITIVE_META[bk].tone}>{item.nodeType === 'entity' ? '对象' : item.nodeType === 'rule' ? '规则' : item.nodeType === 'term' ? '词条' : item.nodeType === 'action' ? '动作' : item.nodeType === 'intent' ? '意图' : item.nodeType === 'scenario' ? '场景' : item.nodeType === 'resolver' ? '实时查验' : '脱敏'}</Chip>
                    <span>{item.title}</span>
                  </button>
                ))}
              </div>
            })}
          </div>

          {focusedNode.editTarget && <button type="button" className="btn btn-brand"
            onClick={() => onJumpEdit(focusedNode.editTarget)}>
            前往对应步骤编辑此项 →
          </button>}
        </div> : <div className="form-stack">
          <div className="between">
            <strong>本体全貌解读</strong>
            <Chip tone="brand">事实·事理·行动</Chip>
          </div>

          <div className="block pano-narrative">
            <p className="muted-sm">
              <b>{project.name}</b> 按业务决策直觉组织为：
              <b>① 事实层</b>（{entities.length} 个客观对象、{relations.length} 条关系{enabledLayers.data ? `及 ${resolvers.length} 路实时查验` : ''}）→
              <b>② 事理层</b>（{allRules.length} 条硬红线/算式与 {displayTerms.length} 条行话消歧）
              {enabledLayers.business && <>→ <b>③ 行动层</b>（{intents.length} 个意图与 {contracts.length} 个 L0~L3 受控动作）</>}。
            </p>
          </div>

          {quickTraces.length > 0 && <div className="form-stack tight">
            <span className="muted-sm">⚡ 一键点亮穿透链路</span>
            {quickTraces.map(q => (
              <button key={q.key} type="button" className="lineage-link" onClick={() => setFocusKey(q.key)}>
                <Chip tone="brand">点亮</Chip>
                <span>{q.label}</span>
              </button>
            ))}
          </div>}

          <div className="form-stack tight">
            <span className="muted-sm">🧩 与三层技术架构的对应提示</span>
            <div className="block form-stack tight" style={{ fontSize: 11.5 }}>
              <div><b>① 事实层（有什么）</b>：对应 <em>领域本体对象关系</em>{enabledLayers.data ? <> + <em>数据本体实时接口与脱敏</em></> : ''}。</div>
              <div><b>② 事理层（为什么）</b>：对应 <em>领域本体业务规则、EA 公理与语义词典</em>。</div>
              {enabledLayers.business && <div><b>③ 行动层（怎么做）</b>：对应 <em>业务本体场景、意图与 L0~L3 动作守卫</em>。</div>}
            </div>
          </div>

          <div className="row wrap">
            <button type="button" className="btn btn-sm" onClick={() => onGoStage(2)}>精修事实/规则</button>
            {enabledLayers.business && <button type="button" className="btn btn-sm" onClick={() => onGoStage(4)}>调整行动守卫</button>}
            {enabledLayers.data && <button type="button" className="btn btn-sm" onClick={() => onGoStage(5)}>核对实时数据</button>}
          </div>
        </div>}
      </aside>}
    </div> : subView === 'abox' ? <AboxPanoramaCanvas
      abox={abox}
      entities={entities}
      allRules={allRules}
      zoom={zoom}
      inspectorOpen={inspectorOpen}
      onJumpToTboxClass={entId => {
        setSubView('canvas')
        setShowBands(prev => ({ ...prev, fact: true }))
        setFocusKey(`ent:${entId}`)
      }}
      onGoStage={onGoStage}
    /> : subView === 'dual' ? <DualTboxAboxView
      entities={entities}
      relations={relations}
      allRules={allRules}
      contracts={contracts}
      abox={abox}
      onInspectInTbox={entId => {
        setSubView('canvas')
        setShowBands(prev => ({ ...prev, fact: true }))
        setFocusKey(`ent:${entId}`)
      }}
      onSwitchToAbox={() => setSubView('abox')}
    /> : <section className="card">
      <div className="card-head">
        <div className="row wrap">
          <h3 className="card-title">{specScope === 'tbox' ? '🏛️ TBox 本体骨架声明式规范（Schema）' : '📦 ABox 本体实例数据快照（Instances）'}</h3>
          <div className="seg">
            <button type="button" className={`seg-btn ${specScope === 'tbox' ? 'active' : ''}`} onClick={() => setSpecScope('tbox')}>TBox Schema</button>
            <button type="button" className={`seg-btn ${specScope === 'abox' ? 'active' : ''}`} onClick={() => setSpecScope('abox')}>ABox 实例</button>
          </div>
          <div className="seg">
            <button type="button" className={`seg-btn ${specFormat === 'yaml' ? 'active' : ''}`} onClick={() => setSpecFormat('yaml')}>YAML</button>
            <button type="button" className={`seg-btn ${specFormat === 'json' ? 'active' : ''}`} onClick={() => setSpecFormat('json')}>JSON</button>
          </div>
        </div>
        <div className="row">
          <button type="button" className="btn btn-sm" onClick={copyFullSpec}>{copiedSpec ? '✓ 已复制' : '复制规范'}</button>
          <button type="button" className="btn btn-sm" onClick={() => onDownloadJson(specScope === 'tbox' ? fullSpec : abox, `${project.name}-${specScope.toUpperCase()}规范`)}>下载 JSON</button>
        </div>
      </div>
      <div className="card-body"><pre className="code-pre studio-yaml">{specScope === 'tbox' ? fullSpecText : (specFormat === 'yaml' ? toYaml(abox) : JSON.stringify(abox, null, 2))}</pre></div>
    </section>}
  </div>
}
