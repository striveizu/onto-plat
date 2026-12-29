import React, { useMemo, useState } from 'react'
import { getRuleCategoryMeta, getRuleSourceMeta } from './rule-meta.js'

function Chip({ tone = 'gray', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

function truncate(text, max) {
  const s = String(text || '')
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

const CLASS_PALETTE = [
  { fill: '#ECFDF5', stroke: '#0E7452', badgeBg: '#D1FAE5', text: '#065F46' },
  { fill: '#EFF6FF', stroke: '#2563EB', badgeBg: '#DBEAFE', text: '#1E40AF' },
  { fill: '#F5F3FF', stroke: '#7C3AED', badgeBg: '#EDE9FE', text: '#5B21B6' },
  { fill: '#FFF7ED', stroke: '#EA580C', badgeBg: '#FFEDD5', text: '#9A3412' },
  { fill: '#FEF3C7', stroke: '#D97706', badgeBg: '#FDE68A', text: '#92400E' },
  { fill: '#F0F9FF', stroke: '#0284C7', badgeBg: '#E0F2FE', text: '#075985' },
]

function isAlertInstance(v) {
  const hay = `${v.label || ''} ${JSON.stringify(v.properties || {})}`.toLowerCase()
  return /拦截|locked|alert|超70|红线|watch|违约|待开启|未领取|异常|风险/.test(hay)
}

function edgeColor(label) {
  const s = String(label || '')
  if (/MUTUALLY_EXCLUSIVE|互斥|拦截/.test(s)) return '#DC2626'
  if (/STACKABLE|可叠加|最优/.test(s)) return '#0E7452'
  if (/REQUIRES_CHECK|风险|红线|GOVERNED_BY/.test(s)) return '#EA580C'
  return '#2563EB'
}

/**
 * Normalizes concrete ABox instance graph from:
 * 1) Real Stage-8 instantiated graph (currentGraph),
 * 2) Scenario blueprint sampleInstances (project.draft.sampleInstances),
 * 3) Deterministic illustrative synthesis from TBox entities/relations when empty.
 */
export function buildAboxData(project, currentGraph, entities = [], relations = []) {
  const liveVerts = currentGraph?.vertex || currentGraph?.vertices
  const liveEdges = currentGraph?.edge || currentGraph?.edges
  if (Array.isArray(liveVerts) && liveVerts.length > 0) {
    return {
      sourceKind: 'live',
      sourceLabel: '阶段 8 真实实例化图谱',
      vertices: liveVerts.map(normalizeVertex),
      edges: (liveEdges || []).map(normalizeEdge),
    }
  }

  const sample = project?.draft?.sampleInstances
  if (sample && Array.isArray(sample.vertex) && sample.vertex.length > 0) {
    return {
      sourceKind: 'sample',
      sourceLabel: '场景实例化样本数据（ABox）',
      vertices: sample.vertex.map(normalizeVertex),
      edges: (sample.edge || []).map(normalizeEdge),
    }
  }

  // Synthesize illustrative ABox instances directly from TBox classes so custom ontologies also visualize ABox cleanly
  const vertices = (entities || []).slice(0, 8).map((e, i) => {
    const props = {}
    ;(e.properties || []).slice(0, 3).forEach(p => {
      props[p] = `${e.code || 'OBJ'}_VAL_${i + 1}`
    })
    return {
      id: `INST_${e.code || e.id}_${i + 1}`,
      type: e.name || e.code,
      tboxId: e.id,
      label: `${e.name} 示例 #${i + 1}`,
      properties: props,
    }
  })
  const byTboxId = new Map(vertices.map(v => [v.tboxId, v]))
  const edges = (relations || []).slice(0, 12).map((r, i) => {
    const s = byTboxId.get(r.sourceId)
    const t = byTboxId.get(r.targetId)
    if (!s || !t) return null
    return {
      id: `IE_${i + 1}`,
      label: `${r.name || r.code} (${r.code})`,
      source: s.id,
      target: t.id,
      sourceLabel: s.label,
      targetLabel: t.label,
      properties: {},
    }
  }).filter(Boolean)

  return {
    sourceKind: 'synthesized',
    sourceLabel: '基于 TBox 骨架推演的示例 ABox 实例',
    vertices,
    edges,
  }
}

function normalizeVertex(v) {
  const props = (v.fields && typeof v.fields === 'object' ? v.fields : null)
    || (v.properties && typeof v.properties === 'object' ? v.properties : {})
  // addInstVertex / InstanceGraph format: { id, label: TBoxClass, objectKey: InstanceDisplayName, fields: {...} }
  const isInstanceGraphFormat = Boolean(v.objectKey)
  const type = isInstanceGraphFormat
    ? (v.label || v.type || v.entityType || '实体实例')
    : (v.type || v.entityType || v.category || '实体实例')
  const displayLabel = isInstanceGraphFormat
    ? (v.objectKey || v.name || v.id)
    : (v.label || v.name || v.id || '未命名实例')
  return {
    id: v.id || v.vertexId || String(Math.random()),
    type,
    label: displayLabel,
    properties: props,
  }
}

function normalizeEdge(e, idx) {
  const props = (e.fields && typeof e.fields === 'object' ? e.fields : null)
    || (e.properties && typeof e.properties === 'object' ? e.properties : {})
  return {
    id: e.id || `edge-${idx}`,
    label: e.label || e.type || e.relation || '关联',
    source: e.from || e.source || e.sourceId,
    target: e.to || e.target || e.targetId,
    sourceLabel: e.fromKey || e.sourceLabel || e.from || e.source,
    targetLabel: e.toKey || e.targetLabel || e.to || e.target,
    properties: props,
  }
}

export function matchTboxEntityForVertex(vertex, entities = []) {
  if (!vertex) return null
  const vt = String(vertex.type || '').toLowerCase()
  return entities.find(e =>
    String(e.name || '').toLowerCase() === vt
    || String(e.code || '').toLowerCase() === vt
    || (vt && String(e.name || '').toLowerCase().includes(vt))
    || (vt && vt.includes(String(e.name || '').toLowerCase()))
  ) || null
}

/**
 * Interactive ABox Instance Full-Panorama Canvas + Inspector
 */
export function AboxPanoramaCanvas({
  abox,
  entities,
  allRules,
  zoom = 1,
  inspectorOpen = true,
  onJumpToTboxClass,
  onGoStage,
}) {
  const [classFilter, setClassFilter] = useState('全部')
  const [selectedId, setSelectedId] = useState(null)

  const classList = useMemo(() => {
    const counts = new Map()
    for (const v of abox.vertices) {
      counts.set(v.type, (counts.get(v.type) || 0) + 1)
    }
    return Array.from(counts.entries())
  }, [abox.vertices])

  const classColorMap = useMemo(() => {
    const map = new Map()
    classList.forEach(([type], idx) => {
      map.set(type, CLASS_PALETTE[idx % CLASS_PALETTE.length])
    })
    return map
  }, [classList])

  const visibleVertices = useMemo(() => (
    classFilter === '全部' ? abox.vertices : abox.vertices.filter(v => v.type === classFilter)
  ), [abox.vertices, classFilter])

  const visibleIdSet = useMemo(() => new Set(visibleVertices.map(v => v.id)), [visibleVertices])

  const visibleEdges = useMemo(() => (
    abox.edges.filter(e => visibleIdSet.has(e.source) && visibleIdSet.has(e.target))
  ), [abox.edges, visibleIdSet])

  // Compute crisp row-grouped layout by TBox class so zero cards overlap
  const layout = useMemo(() => {
    const groups = new Map()
    for (const v of visibleVertices) {
      if (!groups.has(v.type)) groups.set(v.type, [])
      groups.get(v.type).push(v)
    }
    const cardW = 240
    const cardH = 104
    const gapX = 28
    const gapY = 34
    const maxCols = 4
    const width = Math.max(1060, maxCols * (cardW + gapX) + 72)

    const positioned = []
    const posById = new Map()
    const groupBands = []
    let curY = 22

    for (const [type, list] of groups.entries()) {
      const palette = classColorMap.get(type) || CLASS_PALETTE[0]
      const rows = Math.ceil(list.length / maxCols)
      const bandTop = curY
      const innerTop = bandTop + 34
      list.forEach((v, idx) => {
        const row = Math.floor(idx / maxCols)
        const col = idx % maxCols
        const rowCount = Math.min(maxCols, list.length - row * maxCols)
        const rowWidth = rowCount * cardW + (rowCount - 1) * gapX
        const startX = Math.max(36, (width - rowWidth) / 2)
        const x = startX + col * (cardW + gapX)
        const y = innerTop + row * (cardH + gapY)
        const node = { ...v, x, y, w: cardW, h: cardH, palette, alert: isAlertInstance(v) }
        positioned.push(node)
        posById.set(v.id, node)
      })
      const bandH = 34 + rows * cardH + Math.max(0, rows - 1) * gapY + 18
      groupBands.push({ type, count: list.length, top: bandTop, height: bandH, palette })
      curY = bandTop + bandH + 16
    }

    return { width, height: Math.max(420, curY + 12), nodes: positioned, posById, groupBands }
  }, [visibleVertices, classColorMap])

  const selectedVertex = useMemo(
    () => layout.nodes.find(n => n.id === selectedId) || null,
    [layout.nodes, selectedId]
  )

  const focusNeighbors = useMemo(() => {
    if (!selectedId) return null
    const set = new Set([selectedId])
    visibleEdges.forEach(e => {
      if (e.source === selectedId) set.add(e.target)
      if (e.target === selectedId) set.add(e.source)
    })
    return set
  }, [selectedId, visibleEdges])

  const selectedEdges = useMemo(() => {
    if (!selectedId) return []
    return visibleEdges.filter(e => e.source === selectedId || e.target === selectedId)
  }, [selectedId, visibleEdges])

  const selectedTbox = useMemo(
    () => matchTboxEntityForVertex(selectedVertex, entities),
    [selectedVertex, entities]
  )

  const alertCount = abox.vertices.filter(isAlertInstance).length

  return <div className="form-stack tight">
    {/* ABox Class Filter Bar */}
    <div className="abox-filter-bar between wrap">
      <div className="row wrap">
        <Chip tone="blue">📦 ABox 实例层</Chip>
        <span className="muted-sm">{abox.sourceLabel} · 共 {abox.vertices.length} 实体实例 / {abox.edges.length} 关系实例{alertCount > 0 ? ` · ${alertCount} 项风控关注` : ''}</span>
      </div>
      <div className="row wrap">
        <button type="button" className={`pill-btn ${classFilter === '全部' ? 'active' : ''}`}
          onClick={() => { setClassFilter('全部'); setSelectedId(null) }}>
          全部类 ({abox.vertices.length})
        </button>
        {classList.map(([type, cnt]) => (
          <button key={type} type="button" className={`pill-btn ${classFilter === type ? 'active' : ''}`}
            onClick={() => { setClassFilter(type); setSelectedId(null) }}>
            {type} ({cnt})
          </button>
        ))}
      </div>
    </div>

    <div className={`panorama-split ${inspectorOpen ? '' : 'full-canvas'}`}>
      <div className="panorama-canvas-wrap">
        <div className="panorama-svg-scroll" onClick={e => { if (e.target === e.currentTarget || e.target.tagName === 'svg') setSelectedId(null) }}>
          <svg
            className="panorama-svg"
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            style={{ width: `${Math.round(zoom * 100)}%`, minWidth: Math.round(layout.width * 0.72 * zoom) }}
            role="group"
            aria-label="ABox 本体实例化全貌图"
          >
            <defs>
              <marker id="abox-arr-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#2563EB"/>
              </marker>
              <marker id="abox-arr-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#0E7452"/>
              </marker>
              <marker id="abox-arr-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#DC2626"/>
              </marker>
              <marker id="abox-arr-orange" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#EA580C"/>
              </marker>
            </defs>

            {/* TBox Class Swimlane Grouping Bands */}
            {layout.groupBands.map(b => (
              <g key={b.type}>
                <rect x="18" y={b.top} width={layout.width - 36} height={b.height} rx="12"
                  fill={b.palette.fill} fillOpacity="0.45" stroke={b.palette.stroke} strokeOpacity="0.32" strokeWidth="1.2"/>
                <rect x="30" y={b.top + 8} width={Math.min(320, b.type.length * 14 + 130)} height="20" rx="10" fill={b.palette.badgeBg}/>
                <text x="42" y={b.top + 22} fontSize="11" fontWeight="800" fill={b.palette.text}>
                  instanceOf · {b.type}（{b.count} 个实例）
                </text>
              </g>
            ))}

            {/* ABox Concrete Relation Edges */}
            <g>
              {visibleEdges.map(edge => {
                const a = layout.posById.get(edge.source)
                const b = layout.posById.get(edge.target)
                if (!a || !b) return null
                const isHit = selectedId && (edge.source === selectedId || edge.target === selectedId)
                const dimmed = selectedId && !isHit
                const col = edgeColor(edge.label)
                const marker = col === '#DC2626' ? 'url(#abox-arr-red)' : col === '#0E7452' ? 'url(#abox-arr-green)' : col === '#EA580C' ? 'url(#abox-arr-orange)' : 'url(#abox-arr-blue)'
                const sameRow = Math.abs(a.y - b.y) < 10
                let d, lx, ly
                if (sameRow) {
                  const leftToRight = a.x < b.x
                  const sx = leftToRight ? a.x + a.w : a.x
                  const sy = a.y + a.h / 2
                  const tx = leftToRight ? b.x : b.x + b.w
                  const ty = b.y + b.h / 2
                  const curve = (a.x + b.x) / 2
                  const arcY = sy - 26
                  d = `M ${sx} ${sy} Q ${curve} ${arcY}, ${tx} ${ty}`
                  lx = curve; ly = arcY + 8
                } else {
                  const topDown = a.y < b.y
                  const sx = a.x + a.w / 2
                  const sy = topDown ? a.y + a.h : a.y
                  const tx = b.x + b.w / 2
                  const ty = topDown ? b.y : b.y + b.h
                  const midY = (sy + ty) / 2
                  d = `M ${sx} ${sy} C ${sx} ${midY}, ${tx} ${midY}, ${tx} ${ty}`
                  lx = (sx + tx) / 2; ly = midY
                }
                return <g key={edge.id} opacity={dimmed ? 0.14 : (isHit ? 1 : 0.72)}>
                  <path d={d} fill="none" stroke={col} strokeWidth={isHit ? 2.4 : 1.5}
                    strokeDasharray={col === '#DC2626' ? '5 3' : undefined}
                    markerEnd={marker}>
                    <title>{edge.label}</title>
                  </path>
                  {isHit && <g>
                    <rect x={lx - 58} y={ly - 10} width="116" height="18" rx="9" fill="#FFFFFF" stroke={col} strokeWidth="1"/>
                    <text x={lx} y={ly + 2} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={col}>
                      {truncate(edge.label.replace(/\s*\([^)]*\)/, ''), 12)}
                    </text>
                  </g>}
                </g>
              })}
            </g>

            {/* ABox Concrete Instance Nodes */}
            <g>
              {layout.nodes.map(n => {
                const isSelected = selectedId === n.id
                const opacity = !focusNeighbors ? 1 : (focusNeighbors.has(n.id) ? 1 : 0.22)
                const propEntries = Object.entries(n.properties || {}).slice(0, 3)
                const borderCol = isSelected ? '#0F172A' : (n.alert ? '#EA580C' : n.palette.stroke)
                return <g key={n.id} transform={`translate(${n.x},${n.y})`} opacity={opacity}
                  className="svg-node" role="button" tabIndex={0}
                  onClick={ev => { ev.stopPropagation(); setSelectedId(isSelected ? null : n.id) }}>
                  <rect width={n.w} height={n.h} rx="10"
                    fill={n.alert ? '#FFFBEB' : '#FFFFFF'}
                    stroke={borderCol}
                    strokeWidth={isSelected ? 2.6 : (n.alert ? 1.8 : 1.3)}/>
                  <rect x="0" y="0" width={n.w} height="22" rx="10" fill={n.alert ? '#FEF3C7' : n.palette.badgeBg}/>
                  <rect x="0" y="12" width={n.w} height="10" fill={n.alert ? '#FEF3C7' : n.palette.badgeBg}/>
                  <text x="10" y="15" fontSize="9.5" fontWeight="800" fill={n.alert ? '#9A3412' : n.palette.text}>
                    {n.alert ? '⚠ ' : ''}{truncate(n.id, 18)}
                  </text>
                  <text x={n.w - 10} y="15" textAnchor="end" fontSize="9" fontWeight="700" fill={n.palette.text} opacity="0.85">
                    {truncate(n.type, 10)}
                  </text>
                  <text x="10" y="40" fontSize="11.5" fontWeight="800" fill="#0F172A">
                    {truncate(n.label, 19)}
                  </text>
                  {propEntries.map(([k, val], idx) => (
                    <text key={k} x="10" y={58 + idx * 15} fontSize="9.5" fill="#475569">
                      {truncate(`${k}：${val}`, 27)}
                    </text>
                  ))}
                </g>
              })}
            </g>
          </svg>
        </div>
      </div>

      {/* Right ABox Instance Inspector */}
      {inspectorOpen && <aside className="panorama-inspector" aria-label="ABox 实例详情解读">
        {selectedVertex ? <div className="form-stack">
          <div className="between wrap">
            <Chip tone={selectedVertex.alert ? 'orange' : 'blue'}>
              {selectedVertex.alert ? '⚠ 命中关注/红线实例' : '📦 ABox 具体实例'}
            </Chip>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSelectedId(null)}>返回汇总</button>
          </div>

          <div>
            <h3 className="pano-ins-title">{selectedVertex.label}</h3>
            <div className="muted-sm mono">实例 ID：{selectedVertex.id}</div>
            <div className="pano-arch-hint">instanceOf (所属 TBox 类)：<b>{selectedVertex.type}</b></div>
          </div>

          <div className="block form-stack tight">
            <strong className="muted-sm">具体属性取值（ABox Facts）</strong>
            {Object.entries(selectedVertex.properties || {}).length > 0 ? (
              Object.entries(selectedVertex.properties).map(([k, v]) => (
                <div key={k} className="between wrap" style={{ fontSize: 12, padding: '2px 0', borderBottom: '1px dashed var(--line-subtle)' }}>
                  <span className="muted-sm">{k}</span>
                  <strong style={{ color: /拦截|locked|alert|超70|watch/i.test(String(v)) ? '#DC2626' : 'var(--ink-900)' }}>{String(v)}</strong>
                </div>
              ))
            ) : <span className="muted-sm">暂无扩展属性</span>}
          </div>

          <div className="form-stack tight">
            <strong className="muted-sm">实例级关系连线（{selectedEdges.length}）</strong>
            {selectedEdges.length > 0 ? selectedEdges.map(ed => {
              const outbound = ed.source === selectedVertex.id
              const peerId = outbound ? ed.target : ed.source
              const peerNode = layout.posById.get(peerId)
              const peerName = peerNode?.label || (outbound ? ed.targetLabel : ed.sourceLabel) || peerId
              return <button key={ed.id} type="button" className="lineage-link" onClick={() => setSelectedId(peerId)}>
                <Chip tone={edgeColor(ed.label) === '#DC2626' ? 'red' : edgeColor(ed.label) === '#0E7452' ? 'brand' : 'blue'}>
                  {outbound ? '→' : '←'} {truncate(ed.label.replace(/\s*\([^)]*\)/, ''), 8)}
                </Chip>
                <span>{peerName}</span>
              </button>
            }) : <span className="muted-sm">暂无直接关联实例</span>}
          </div>

          {selectedTbox && onJumpToTboxClass && (
            <button type="button" className="btn btn-brand" onClick={() => onJumpToTboxClass(selectedTbox.id)}>
              🏛️ 查看所属 TBox 类「{selectedTbox.name}」→
            </button>
          )}
        </div> : <div className="form-stack">
          <div className="between">
            <strong>ABox 实例全貌解读</strong>
            <Chip tone="blue">实例层 Instances</Chip>
          </div>
          <div className="block pano-narrative">
            <p className="muted-sm">
              <b>ABox（Assertional Box）</b>是按照 TBox 本体骨架灌入真实业务数据后的<b>具体对象与关系实例</b>。
              当前展示 <b>{abox.vertices.length} 个实体实例</b> 与 <b>{abox.edges.length} 条实例关系</b>，
              按所属 TBox 类分组呈现，橙色高亮卡片代表命中风控检查或红线拦截的实例。
            </p>
          </div>
          <div className="form-stack tight">
            <span className="muted-sm">⚡ 快速定位具体实例</span>
            {abox.vertices.slice(0, 6).map(v => (
              <button key={v.id} type="button" className="lineage-link" onClick={() => setSelectedId(v.id)}>
                <Chip tone={isAlertInstance(v) ? 'orange' : 'blue'}>{truncate(v.type, 6)}</Chip>
                <span>{v.label}</span>
              </button>
            ))}
          </div>
          {onGoStage && <button type="button" className="btn btn-sm" onClick={() => onGoStage(8)}>前往阶段 8 运行完整实例化 →</button>}
        </div>}
      </aside>}
    </div>
  </div>
}

/**
 * Side-by-side Interactive TBox (Schema) ↔ ABox (Instances) Mapping Panorama
 */
export function DualTboxAboxView({
  entities = [],
  relations = [],
  allRules = [],
  contracts = [],
  abox,
  onInspectInTbox,
  onSwitchToAbox,
}) {
  const [activeTboxId, setActiveTboxId] = useState(entities[0]?.id || null)
  const [activeAboxId, setActiveAboxId] = useState(null)

  // Map each TBox Entity -> its concrete ABox instances
  const tboxToInstances = useMemo(() => {
    const map = new Map()
    entities.forEach(e => map.set(e.id, []))
    for (const v of abox.vertices) {
      const matched = matchTboxEntityForVertex(v, entities)
      if (matched) {
        map.get(matched.id).push(v)
      }
    }
    return map
  }, [entities, abox.vertices])

  const selectedTbox = useMemo(() => {
    if (activeTboxId) return entities.find(e => e.id === activeTboxId) || null
    if (activeAboxId) {
      const v = abox.vertices.find(x => x.id === activeAboxId)
      return matchTboxEntityForVertex(v, entities)
    }
    return null
  }, [activeTboxId, activeAboxId, entities, abox.vertices])

  const highlightedAboxIds = useMemo(() => {
    if (activeAboxId) return new Set([activeAboxId])
    if (selectedTbox) return new Set((tboxToInstances.get(selectedTbox.id) || []).map(v => v.id))
    return new Set()
  }, [activeAboxId, selectedTbox, tboxToInstances])

  const relatedTboxRelations = useMemo(() => {
    if (!selectedTbox) return []
    return relations.filter(r => r.sourceId === selectedTbox.id || r.targetId === selectedTbox.id)
  }, [selectedTbox, relations])

  const relatedRules = useMemo(() => {
    if (!selectedTbox) return allRules.slice(0, 4)
    const key = (selectedTbox.name || '').slice(0, 3)
    const matched = allRules.filter(r =>
      `${r.title} ${r.formula} ${r.desc}`.includes(key) || `${r.formula}`.toLowerCase().includes((selectedTbox.code || '').toLowerCase())
    )
    return matched.length ? matched : allRules.slice(0, 3)
  }, [selectedTbox, allRules])

  return <div className="form-stack">
    {/* Concept Contrast Header */}
    <div className="dual-concept-banner">
      <div className="dual-concept-box tbox">
        <div className="between">
          <strong>🏛️ TBox · 本体骨架（类型层 / Schema）</strong>
          <Chip tone="brand">{entities.length} 对象类 · {relations.length} 关系类 · {allRules.length} 规则</Chip>
        </div>
        <p className="muted-sm">定义业务世界的抽象结构：有哪些类、属性骨架、关系基数、5 类语义规则及 L0~L3 动作契约（不含具体个人/单据数据）。</p>
      </div>
      <div className="dual-concept-bridge">
        <span className="mono">instanceOf</span>
        <span>⇄</span>
        <span className="muted-sm">实例化映射</span>
      </div>
      <div className="dual-concept-box abox">
        <div className="between">
          <strong>📦 ABox · 本体实例（数据层 / Instances）</strong>
          <Chip tone="blue">{abox.vertices.length} 实体实例 · {abox.edges.length} 关系实例</Chip>
        </div>
        <p className="muted-sm">按 TBox 骨架灌入真实业务数据后的具体对象与关系事实（如具体客户、卡片、进件单、实时风控状态与命中的红线结果）。</p>
      </div>
    </div>

    {/* Interactive Left (TBox) <-> Right (ABox) Split */}
    <div className="dual-split-grid">
      {/* LEFT: TBox Classes & Governing Rules */}
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">🏛️ TBox 对象类与约束骨架（点击联动右侧实例）</h3>
          {selectedTbox && onInspectInTbox && (
            <button type="button" className="btn btn-sm" onClick={() => onInspectInTbox(selectedTbox.id)}>在 TBox 图谱中定位 →</button>
          )}
        </div>
        <div className="card-body form-stack tight">
          {entities.map(e => {
            const insts = tboxToInstances.get(e.id) || []
            const active = selectedTbox?.id === e.id
            return <button key={e.id} type="button"
              className={`dual-item-card tbox ${active ? 'active' : ''}`}
              onClick={() => { setActiveTboxId(e.id); setActiveAboxId(null) }}>
              <div className="between wrap">
                <div className="row wrap">
                  <strong>{e.name}</strong>
                  <span className="mono muted-sm">{e.code}</span>
                  <Chip tone="indigo">PK: {e.primaryKey}</Chip>
                </div>
                <Chip tone={insts.length ? 'brand' : 'gray'}>{insts.length} 个 ABox 实例 →</Chip>
              </div>
              <div className="muted-sm">属性骨架：{(e.properties || []).join(' · ')}</div>
            </button>
          })}

          {selectedTbox && relatedTboxRelations.length > 0 && (
            <div className="block form-stack tight" style={{ marginTop: 6 }}>
              <strong className="muted-sm">「{selectedTbox.name}」的 TBox 关系定义（{relatedTboxRelations.length}）</strong>
              {relatedTboxRelations.map(r => {
                const sName = entities.find(x => x.id === r.sourceId)?.name || r.sourceId
                const tName = entities.find(x => x.id === r.targetId)?.name || r.targetId
                return <div key={r.id} className="between wrap" style={{ fontSize: 12 }}>
                  <span>{sName} <b>—[{r.name}]→</b> {tName}</span>
                  <Chip tone="blue">{r.code} ({r.cardinality})</Chip>
                </div>
              })}
            </div>
          )}

          {relatedRules.length > 0 && (
            <div className="block form-stack tight">
              <strong className="muted-sm">关联的 TBox 事理规则与公理（{relatedRules.length}）</strong>
              {relatedRules.map(r => {
                const cMeta = getRuleCategoryMeta(r.raw || r)
                const sMeta = getRuleSourceMeta(r.raw || r)
                return <div key={r.key} className="form-stack tight" style={{ paddingTop: 4, borderTop: '1px dashed var(--line-subtle)' }}>
                  <div className="row wrap">
                    <Chip tone={cMeta.tone}>{cMeta.icon} {cMeta.label}</Chip>
                    <Chip tone={sMeta.tone}>{sMeta.icon} {sMeta.short}</Chip>
                    <strong style={{ fontSize: 12 }}>{r.title}</strong>
                  </div>
                  {r.formula && <div className="mono muted-sm" style={{ fontSize: 11 }}>{r.formula}</div>}
                </div>
              })}
            </div>
          )}
        </div>
      </section>

      {/* RIGHT: Concrete ABox Instances */}
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">📦 ABox 具体业务实例（高亮对应左侧 TBox 类）</h3>
          {onSwitchToAbox && (
            <button type="button" className="btn btn-sm" onClick={onSwitchToAbox}>展开 ABox 全景图 →</button>
          )}
        </div>
        <div className="card-body form-stack tight">
          {abox.vertices.map(v => {
            const highlighted = highlightedAboxIds.has(v.id)
            const alert = isAlertInstance(v)
            const matchedClass = matchTboxEntityForVertex(v, entities)
            const outEdges = abox.edges.filter(e => e.source === v.id)
            return <button key={v.id} type="button"
              className={`dual-item-card abox ${highlighted ? 'active' : ''} ${alert ? 'alert' : ''}`}
              onClick={() => {
                setActiveAboxId(v.id)
                setActiveTboxId(matchedClass?.id || null)
              }}>
              <div className="between wrap">
                <div className="row wrap">
                  <strong>{alert ? '⚠ ' : ''}{v.label}</strong>
                  <span className="mono muted-sm">{v.id}</span>
                </div>
                <Chip tone={highlighted ? 'blue' : 'gray'}>instanceOf: {v.type}</Chip>
              </div>
              <div className="dual-prop-grid">
                {Object.entries(v.properties || {}).map(([k, val]) => (
                  <span key={k} className="dual-prop-pill">
                    <span className="muted-sm">{k}:</span>{' '}
                    <b style={{ color: /拦截|locked|alert|超70|watch/i.test(String(val)) ? '#DC2626' : 'inherit' }}>{String(val)}</b>
                  </span>
                ))}
              </div>
              {outEdges.length > 0 && (
                <div className="muted-sm" style={{ fontSize: 11.5 }}>
                  实例关系：{outEdges.map(ed => `${ed.label.replace(/\s*\([^)]*\)/, '')} → ${ed.targetLabel || ed.target}`).join(' ｜ ')}
                </div>
              )}
            </button>
          })}
        </div>
      </section>
    </div>
  </div>
}
