import React, { useEffect, useRef, useState } from 'react'

const cardinalities = ['未指定', '1:1', '1:N', 'N:1', 'N:N']

function newCode(rows, prefix) {
  const used = new Set(rows.map(row => row.code))
  let suffix = rows.length + 1
  while (used.has(prefix + suffix)) suffix++
  return prefix + suffix
}

function Properties({ row, label, readOnly, update }) {
  return <input className="input" aria-label={label} readOnly={readOnly}
    placeholder="多个字段用逗号分隔" value={row.propertyText ?? row.properties.join(', ')}
    onChange={event => {
      const propertyText = event.target.value
      const properties = propertyText.split(/[,，]/).map(value => value.trim()).filter(Boolean)
      update({ propertyText, properties })
    }}/>
}

function Evidence({ row, chunks }) {
  if (!row.sourceChunkIds?.length) return null
  return <details className="structure-evidence"><summary>来源</summary>
    {row.sourceChunkIds.map(id => <div key={id} className="quote-box">{chunks?.find(chunk => chunk.id === id)?.text || id}</div>)}
  </details>
}

export function StructureEditor({ tab, structure, readOnly, onChange, legacy, chunks, highlightId }) {
  const [notice, setNotice] = useState('')
  const highlight = useRef(null)
  useEffect(() => { highlight.current?.scrollIntoView({ block: 'center' }) }, [highlightId, tab])
  const entities = tab === 'entities'
  const rows = structure[tab]
  const labels = entities ? ['实体名称', '英文标识', '主键', '属性字段', '操作']
    : ['源实体', '关系名', '中文语义', '目标实体', '基数', '属性字段', '操作']

  function replace(next) {
    setNotice('')
    onChange({ ...structure, [tab]: next })
  }

  function add() {
    const id = crypto.randomUUID()
    if (entities) {
      replace([...rows, { id, name: '新实体', code: newCode(rows, 'DomainEntity'), primaryKey: 'id', properties: ['id'] }])
    } else {
      replace([...rows, { id, name: '关联', code: newCode(rows, 'relatesTo'),
        sourceId: structure.entities[0].id, targetId: structure.entities[1]?.id || structure.entities[0].id,
        cardinality: '未指定', properties: [] }])
    }
  }

  function remove(row) {
    if (entities && structure.relations.some(relation => relation.sourceId === row.id || relation.targetId === row.id)) {
      setNotice(`「${row.name}」仍被关系引用。请先修改对应端点或删除相关关系。`)
      return
    }
    replace(rows.filter(item => item.id !== row.id))
  }

  return <section className="card">
    <div className="card-head">
      <h2 className="card-title">{entities ? '领域实体' : '领域关系'}</h2>
      <button className="btn btn-brand" type="button" disabled={readOnly || (!entities && !structure.entities.length)} onClick={add}>
        ＋ {entities ? '新增实体' : '新增关系'}
      </button>
    </div>
    {notice && <p className="card-body feedback-error" role="alert">{notice}</p>}
    {!entities && legacy?.length > 0 && <p className="card-body muted">旧草稿中尚需补建端点的关系 · {legacy.join('、')}</p>}
    <div className="table-scroll">
      <table className={`tbl structure-table ${entities ? 'entity-table' : 'relation-table'}`}>
        <thead><tr>{labels.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={labels.length} className="muted">
            {entities ? '生成候选或新增实体。' : '新增关系后，从已有实体中选择源实体和目标实体。'}
          </td></tr>}
          {rows.map((row, index) => {
            const update = patch => replace(rows.map(item => item.id === row.id ? { ...item, ...patch } : item))
            const input = (key, label) => <input className="input" aria-label={`${label} ${index + 1}`}
              value={row[key]} readOnly={readOnly} onChange={event => update({ [key]: event.target.value })}/>
            const endpoint = (key, label) => <select className="select" aria-label={`${label} ${index + 1}`}
              value={row[key]} onChange={event => update({ [key]: event.target.value })} disabled={readOnly}>
              {structure.entities.map(item => <option key={item.id} value={item.id}>{item.name} · {item.code}</option>)}
            </select>
            return <tr key={row.id} ref={row.id === highlightId ? highlight : null} className={row.id === highlightId ? 'quality-focus' : undefined}>
              {entities ? <>
                <td>{input('name', '实体名称')}</td><td>{input('code', '英文标识')}</td><td>{input('primaryKey', '主键')}</td>
              </> : <>
                <td>{endpoint('sourceId', '源实体')}</td><td>{input('code', '关系名')}</td><td>{input('name', '中文语义')}</td>
                <td>{endpoint('targetId', '目标实体')}</td>
                <td><select className="select" aria-label={`基数 ${index + 1}`} disabled={readOnly} value={row.cardinality}
                  onChange={event => update({ cardinality: event.target.value })}>
                  {cardinalities.map(value => <option key={value}>{value}</option>)}
                </select></td>
              </>}
              <td><Properties row={row} label={`属性字段 ${index + 1}`} readOnly={readOnly} update={update}/></td>
              <td><div className="row"><button type="button" aria-label={`删除${row.name}`} disabled={readOnly} className="btn btn-sm btn-danger-ghost"
                onClick={() => remove(row)}>删除</button><Evidence row={row} chunks={chunks}/></div></td>
            </tr>
          })}
        </tbody>
      </table>
    </div>
  </section>
}

export function OntologyGraph({ structure }) {
  const [selected, setSelected] = useState(null)
  const nodes = new Map(structure.entities.map((entity, i) => [
    entity.id, { ...entity, x: 35 + (i % 3) * 245, y: 50 + Math.floor(i / 3) * 135 },
  ]))
  const focus = nodes.get(selected) || nodes.values().next().value
  const related = structure.relations.filter(relation => focus && (relation.sourceId === focus.id || relation.targetId === focus.id))
  const height = Math.max(270, 70 + Math.ceil(nodes.size / 3) * 135)
  return <div className="split-view graph-view">
    <div className="canvas-box">
      <div className="hud-top"><div className="hud-bar">领域 Schema · {nodes.size} 个实体类型 · {structure.relations.length} 条关系类型</div></div>
      <div className="graph-scroll">
        {nodes.size ? <svg role="group" aria-label="领域类型关系图" viewBox={`0 0 740 ${height}`} style={{ minWidth: 540, width: '100%' }}>
          <defs><marker id="structure-arrow" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto"><path d="M0 0L8 4L0 8Z" fill="#64748B"/></marker></defs>
          {structure.relations.map(relation => {
            const from = nodes.get(relation.sourceId)
            const to = nodes.get(relation.targetId)
            if (!from || !to) return null
            const sx = from.x + 91
            const tx = to.x + 91
            const path = from.id === to.id
              ? `M${from.x + 170} ${from.y} c40 -55 -55 -55 -65 0`
              : `M${sx} ${from.y + 61} C${sx} ${from.y + 104},${tx} ${to.y + 104},${tx} ${to.y + 62}`
            return <path key={relation.id} d={path} fill="none" stroke="#64748B" markerEnd="url(#structure-arrow)"><title>{relation.name}</title></path>
          })}
          {[...nodes.values()].map(node => <g key={node.id} tabIndex={0} role="button" aria-label={node.name}
            onClick={() => setSelected(node.id)} onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(node.id) }
            }} transform={`translate(${node.x},${node.y})`} className="svg-node">
            <rect rx="8" width="182" height="61" fill="#fff" stroke={focus?.id === node.id ? '#0E7452' : '#B8C7D1'} strokeWidth="1.5"/>
            <text x="12" y="25" fontSize="13" fill="#111827">{node.name.length > 12 ? node.name.slice(0, 12) + '…' : node.name}</text>
            <text x="12" y="45" fontSize="11" fill="#64748B">{node.code.slice(0, 22)}</text>
          </g>)}
        </svg> : <p className="muted">添加实体后可查看图谱。</p>}
      </div>
    </div>
    <aside className="right-pane">
      <div className="pane-head"><strong>类型与字段详情</strong></div>
      <div className="pane-body">{focus && <>
        <strong>{focus.name}</strong><p className="muted-sm">英文标识 · {focus.code}　主键 · {focus.primaryKey}</p>
        <p>{focus.properties.join('、')}</p>
        {related.map(relation => <div key={relation.id} className="block">
          <strong>{relation.name} · {relation.cardinality}</strong>
          <p>{nodes.get(relation.sourceId)?.name} → {nodes.get(relation.targetId)?.name}</p>
          {relation.properties.length > 0 && <p className="muted-sm">{relation.properties.join('、')}</p>}
        </div>)}
      </>}</div>
    </aside>
  </div>
}
