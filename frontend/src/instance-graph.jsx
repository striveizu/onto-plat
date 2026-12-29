import React, { useMemo, useRef, useState } from 'react'

const colors = ['#0b8570', '#465cbd', '#a15b14', '#8b51ae', '#0d779f', '#c34d66', '#788921', '#735f49']
const width = 1000
const height = 680

function arrange(points, links) {
  const groups = new Map()
  for (const point of points) {
    if (!groups.has(point.label)) groups.set(point.label, [])
    groups.get(point.label).push(point)
  }
  const nodes = new Map()
  const clusters = [...groups.values()]
  clusters.forEach((group, index) => {
    const angle = 2 * Math.PI * index / groups.size - Math.PI / 2
    const cx = width / 2 + (groups.size > 1 ? 325 * Math.cos(angle) : 0)
    const cy = height / 2 + (groups.size > 1 ? 225 * Math.sin(angle) : 0)
    group.forEach((point, i) => {
      const radius = i ? 22 * Math.sqrt(i) : 0
      const x = cx + radius * Math.cos(i * 2.39996)
      const y = cy + radius * Math.sin(i * 2.39996)
      nodes.set(point.id, { ...point, x, y, originX: x, originY: y, color: colors[index % colors.length] })
    })
  })
  const placed = [...nodes.values()]
  // Start with type clusters and pull adjacent points together. Large graphs keep the
  // same linked layout while skipping the expensive all-pairs overlap pass.
  for (let iteration = 0; iteration < 36; iteration++) {
    if (placed.length <= 350) {
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          const a = placed[i], b = placed[j]
          const dx = a.x - b.x, dy = a.y - b.y
          const distance = Math.hypot(dx, dy) || 1
          const push = Math.max(0, 36 - distance) * 0.2 / distance
          a.x += dx * push; a.y += dy * push
          b.x -= dx * push; b.y -= dy * push
        }
      }
    }
    for (const edge of links) {
      const a = nodes.get(edge.from), b = nodes.get(edge.to)
      if (!a || !b || a === b) continue
      const dx = b.x - a.x, dy = b.y - a.y
      const distance = Math.hypot(dx, dy) || 1
      const pull = (distance - 105) * 0.035 / distance
      a.x += dx * pull; a.y += dy * pull
      b.x -= dx * pull; b.y -= dy * pull
    }
    for (const node of placed) {
      node.x = Math.max(35, Math.min(width - 35, node.x + (node.originX - node.x) * 0.035))
      node.y = Math.max(35, Math.min(height - 35, node.y + (node.originY - node.y) * 0.035))
    }
  }
  return { nodes, groups: [...groups.keys()] }
}

export function InstanceGraph({ data }) {
  const { nodes, groups } = useMemo(() => arrange(data.vertex, data.edge), [data.vertex, data.edge])
  const [focus, setFocus] = useState(null)
  const [query, setQuery] = useState('')
  const [type, setType] = useState('')
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 })
  const drag = useRef(null)
  const links = data.edge
  const node = nodes.get(focus)
  const active = node || links.find(edge => edge.id === focus)
  const related = node ? links.filter(edge => edge.from === node.id || edge.to === node.id) : []
  const relatedIds = new Set(related.map(edge => edge.id))
  const neighbors = new Set(node ? [node.id, ...related.flatMap(edge => [edge.from, edge.to])] : active ? [active.from, active.to] : [])
  const visible = new Set([...nodes.values()].filter(point => !type || point.label === type).map(point => point.id))
  const matches = query.trim() ? [...nodes.values()].filter(point => visible.has(point.id) && point.objectKey.toLowerCase().includes(query.trim().toLowerCase())) : []

  function selectPoint(point) {
    setFocus(point.id)
    setView(current => ({ ...current, x: width / 2 - point.x * current.zoom, y: height / 2 - point.y * current.zoom }))
  }

  function zoom(factor) {
    setView(current => {
      const next = Math.max(0.45, Math.min(4, current.zoom * factor))
      const ratio = next / current.zoom
      return { zoom: next, x: width / 2 - (width / 2 - current.x) * ratio,
        y: height / 2 - (height / 2 - current.y) * ratio }
    })
  }

  return <section className="card instance-card">
    <div className="card-head"><h2 className="card-title">实例图谱</h2><span className="muted-sm">{nodes.size} 个实例 · {links.length} 条关系</span></div>
    {!nodes.size ? <div className="card-body muted">全部切片已处理，当前 Schema 没有提取到可验证的实例。</div> : <>
      <div className="instance-tools row wrap">
        <input className="input" aria-label="搜索实例" placeholder="搜索实例名称" value={query} onChange={event => setQuery(event.target.value)} />
        <select className="select" aria-label="按实体类型筛选" value={type} onChange={event => { setType(event.target.value); setFocus(null) }}>
          <option value="">全部类型</option>{groups.map(label => <option key={label}>{label}</option>)}
        </select>
        <div className="row"><button type="button" className="btn btn-sm" onClick={() => zoom(1.3)} aria-label="放大">＋</button>
          <button type="button" className="btn btn-sm" onClick={() => zoom(1 / 1.3)} aria-label="缩小">－</button>
          <button type="button" className="btn btn-sm" onClick={() => { setView({ x: 0, y: 0, zoom: 1 }); setFocus(null) }}>复位</button></div>
      </div>
      {query.trim() && <div className="instance-tools row wrap" aria-label="搜索结果">{matches.length
        ? <select className="select" aria-label="定位实例" value="" onChange={event => selectPoint(nodes.get(event.target.value))}>
          <option value="" disabled>定位实例（{matches.length}）</option>{matches.map(point => <option value={point.id} key={point.id}>{point.objectKey} · {point.label}</option>)}
        </select> : <span className="muted-sm">没有匹配的实例</span>}</div>}
      <div className="instance-layout">
        <div className="instance-canvas">
          <svg role="group" aria-label="本体实例点边关系图" viewBox={`0 0 ${width} ${height}`}
            onPointerDown={event => {
              if (event.target !== event.currentTarget) return
              const scale = Math.min(event.currentTarget.clientWidth / width, event.currentTarget.clientHeight / height)
              if (!scale) return
              drag.current = { x: event.clientX, y: event.clientY, view, scale }
              event.currentTarget.setPointerCapture(event.pointerId)
            }} onPointerMove={event => {
              if (!drag.current) return
              const start = drag.current
              setView({ ...start.view, x: start.view.x + (event.clientX - start.x) / start.scale,
                y: start.view.y + (event.clientY - start.y) / start.scale })
            }} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
            <defs><marker id="instance-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b"/></marker></defs>
            <g transform={`translate(${view.x},${view.y}) scale(${view.zoom})`}>
              {links.map(edge => {
                if (!visible.has(edge.from) || !visible.has(edge.to)) return null
                const from = nodes.get(edge.from), to = nodes.get(edge.to)
                const distance = Math.hypot(to.x - from.x, to.y - from.y) || 1
                const selected = focus === edge.id || relatedIds.has(edge.id)
                const endX = to.x - 9 * (to.x - from.x) / distance
                const endY = to.y - 9 * (to.y - from.y) / distance
                const path = from.id === to.id ? `M ${from.x} ${from.y - 8} c 30 -36 35 29 4 10` : `M ${from.x} ${from.y} L ${endX} ${endY}`
                return <g key={edge.id} role="button" tabIndex={0} aria-label={`${edge.fromKey} — ${edge.label} — ${edge.toKey}`}
                  onClick={() => setFocus(edge.id)} onKeyDown={event => { if (event.key === 'Enter') setFocus(edge.id) }}>
                  <title>{edge.label}</title><path d={path} fill="none" stroke="transparent" strokeWidth="11"/>
                  <path d={path} fill="none" stroke={selected ? '#146a56' : '#8493a8'} strokeWidth={selected ? 2 : 0.8}
                    opacity={active && !selected ? 0.17 : 0.75} markerEnd="url(#instance-arrow)" pointerEvents="none"/>
                </g>
              })}
              {[...nodes.values()].filter(point => visible.has(point.id)).map(point => {
                const selected = point.id === focus
                return <g key={point.id} role="button" tabIndex={0} aria-label={point.objectKey}
                  opacity={active && !neighbors.has(point.id) ? 0.32 : 1} transform={`translate(${point.x},${point.y})`}
                  onClick={() => setFocus(point.id)} onKeyDown={event => { if (event.key === 'Enter') setFocus(point.id) }}>
                  <title>{point.objectKey} · {point.label}</title>
                  <circle r={selected ? 10 : 7} fill={point.color} stroke="#fff" strokeWidth="2"/>
                  {(selected || matches.includes(point) || (nodes.size <= 60 && !active)) && <text y="-12" textAnchor="middle" fill="#334155" fontSize="11">{point.objectKey.length > 22 ? `${point.objectKey.slice(0, 22)}…` : point.objectKey}</text>}
                </g>
              })}
            </g>
          </svg>
          <div className="instance-legend row wrap">{groups.map((label, index) => <button type="button" key={label} onClick={() => { setType(type === label ? '' : label); setFocus(null) }} aria-pressed={type === label}><span style={{ background: colors[index % colors.length] }}/>{label}</button>)}</div>
        </div>
        <aside className="instance-detail" aria-label="实例详情">{active ? <>
          <div className="muted-sm">{active.label}</div><h3>{node ? node.objectKey : `${active.fromKey} → ${active.toKey}`}</h3>
          <dl>{Object.entries(active.fields).filter(([, value]) => value).map(([field, value]) => <React.Fragment key={field}><dt>{field}</dt><dd>{value}</dd></React.Fragment>)}</dl>
          {related.length > 0 && <details open><summary>关联关系（{related.length}）</summary><ul>{related.map(edge => <li key={edge.id}><button type="button" className="instance-link" onClick={() => setFocus(edge.id)}>{edge.label} · {edge.from === node.id ? edge.toKey : edge.fromKey}</button></li>)}</ul></details>}
          <details open><summary>来源证据（{active.evidence.length}）</summary>{active.evidence.map((source, index) => <div key={`${source.paragraphId}-${index}`} className="instance-source"><strong>{source.title}</strong><p className="quote-box">{source.quote}</p></div>)}</details>
        </> : <p className="muted">选择一个点或一条边，查看属性、关联和来源。</p>}</aside>
      </div>
    </>}
  </section>
}
