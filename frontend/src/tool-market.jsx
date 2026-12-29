import React, { useMemo, useState } from 'react'

function Chip({ tone = 'gray', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

const RISK_LABEL = {
  L0_READ_ONLY: ['brand', 'L0 只读'],
  L1_LOW_WRITE: ['blue', 'L1 低危'],
  L2_MEDIUM_SECURITY: ['orange', 'L2 中危'],
  L3_HIGH_FINANCIAL: ['red', 'L3 高危'],
}

export function ToolMarketPanel({
  mode, // 'mcp' | 'skills'
  market,
  busy,
  onToggleMcp,
  onRegisterMcp,
  onDeleteMcp,
  onToggleSkill,
  onRegisterSkill,
  onDeleteSkill,
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all') // all | installed | available
  const [adding, setAdding] = useState(false)
  const [mcpForm, setMcpForm] = useState({
    name: '', serverName: '', toolName: '', endpoint: 'mcp://', domain: '零售', riskHint: 'L1_LOW_WRITE', inputSchema: 'ecif_cust_id(Session), param1', description: '',
  })
  const [skillForm, setSkillForm] = useState({
    name: '', skillUri: 'skill://', domain: '零售', category: '业务编排技能', stepsSummary: '1. 读取事实对象 → 2. 执行事理规则 → 3. 输出结构化结果', description: '',
  })

  const items = mode === 'mcp' ? (market.mcpTools || []) : (market.skills || [])
  const installedCount = items.filter(i => i.installed).length

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter(item => {
      if (filter === 'installed' && !item.installed) return false
      if (filter === 'available' && item.installed) return false
      if (!q) return true
      return JSON.stringify(item).toLowerCase().includes(q)
    })
  }, [items, query, filter])

  function submitMcp(e) {
    e.preventDefault()
    if (!mcpForm.name.trim() || !mcpForm.endpoint.trim()) return
    onRegisterMcp(mcpForm).then(() => {
      setAdding(false)
      setMcpForm({ name: '', serverName: '', toolName: '', endpoint: 'mcp://', domain: '零售', riskHint: 'L1_LOW_WRITE', inputSchema: 'ecif_cust_id(Session), param1', description: '' })
    })
  }

  function submitSkill(e) {
    e.preventDefault()
    if (!skillForm.name.trim() || !skillForm.skillUri.trim()) return
    onRegisterSkill(skillForm).then(() => {
      setAdding(false)
      setSkillForm({ name: '', skillUri: 'skill://', domain: '零售', category: '业务编排技能', stepsSummary: '1. 读取事实对象 → 2. 执行事理规则 → 3. 输出结构化结果', description: '' })
    })
  }

  return <div className="form-stack">
    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="card-title">{mode === 'mcp' ? '🔌 MCP 统一工具市场' : '🧩 Skill 技能市场'}</h2>
          <span className="muted-sm">
            {mode === 'mcp'
              ? '接入行内统一 MCP 工具市场或注册自定义 MCP Server，接入后可在「本体建模 → 业务编排与动作」直接绑定执行器。'
              : '从技能市场一键引入标准 Agent Skill（报告生成、最优求解、反事实测算、条款溯源等），引入后可直接绑定至本体动作。'}
          </span>
        </div>
        <div className="row wrap">
          <Chip tone="brand">已接入 {installedCount} / {items.length}</Chip>
          <button type="button" className="btn btn-sm btn-brand" disabled={!!busy} onClick={() => setAdding(v => !v)}>
            {adding ? '收起表单' : (mode === 'mcp' ? '+ 接入自定义 MCP' : '+ 登记自定义 Skill')}
          </button>
        </div>
      </div>

      {adding && mode === 'mcp' && <form className="card-body form-stack block" style={{ margin: '12px 16px', background: '#FAFCFB' }} onSubmit={submitMcp}>
        <strong>登记自定义 MCP 工具</strong>
        <div className="grid-3">
          <label className="field"><span className="muted-sm">工具名称 *</span><input className="input" value={mcpForm.name} onChange={e => setMcpForm({ ...mcpForm, name: e.target.value })} placeholder="例如：对公授信额度实时冻结" required/></label>
          <label className="field"><span className="muted-sm">所属 MCP 服务</span><input className="input" value={mcpForm.serverName} onChange={e => setMcpForm({ ...mcpForm, serverName: e.target.value })} placeholder="例如：对公风控 MCP"/></label>
          <label className="field"><span className="muted-sm">所属领域</span><input className="input" value={mcpForm.domain} onChange={e => setMcpForm({ ...mcpForm, domain: e.target.value })} placeholder="对公 / 零售 / 风险"/></label>
        </div>
        <div className="grid-3">
          <label className="field"><span className="muted-sm">MCP Endpoint / Tool URI *</span><input className="input mono" value={mcpForm.endpoint} onChange={e => setMcpForm({ ...mcpForm, endpoint: e.target.value })} placeholder="mcp://corp-risk-mcp/freeze_limit" required/></label>
          <label className="field"><span className="muted-sm">建议风险分级</span>
            <select className="select" value={mcpForm.riskHint} onChange={e => setMcpForm({ ...mcpForm, riskHint: e.target.value })}>
              <option value="L0_READ_ONLY">L0 只读</option>
              <option value="L1_LOW_WRITE">L1 低危</option>
              <option value="L2_MEDIUM_SECURITY">L2 中危</option>
              <option value="L3_HIGH_FINANCIAL">L3 高危</option>
            </select>
          </label>
          <label className="field"><span className="muted-sm">入参 Schema</span><input className="input mono" value={mcpForm.inputSchema} onChange={e => setMcpForm({ ...mcpForm, inputSchema: e.target.value })}/></label>
        </div>
        <label className="field"><span className="muted-sm">能力描述</span><input className="input" value={mcpForm.description} onChange={e => setMcpForm({ ...mcpForm, description: e.target.value })} placeholder="简述该 MCP 工具的业务能力与前置校验要求"/></label>
        <div className="row"><button type="submit" className="btn btn-sm btn-brand" disabled={!!busy}>保存并接入平台</button></div>
      </form>}

      {adding && mode === 'skills' && <form className="card-body form-stack block" style={{ margin: '12px 16px', background: '#FAFCFB' }} onSubmit={submitSkill}>
        <strong>登记自定义 Agent Skill</strong>
        <div className="grid-3">
          <label className="field"><span className="muted-sm">技能名称 *</span><input className="input" value={skillForm.name} onChange={e => setSkillForm({ ...skillForm, name: e.target.value })} placeholder="例如：小微授信尽调报告生成 Skill" required/></label>
          <label className="field"><span className="muted-sm">Skill URI *</span><input className="input mono" value={skillForm.skillUri} onChange={e => setSkillForm({ ...skillForm, skillUri: e.target.value })} placeholder="skill://sme-due-diligence-writer" required/></label>
          <label className="field"><span className="muted-sm">所属领域 / 分类</span><input className="input" value={skillForm.domain} onChange={e => setSkillForm({ ...skillForm, domain: e.target.value })} placeholder="对公 / 风险 / 财管"/></label>
        </div>
        <label className="field"><span className="muted-sm">编排步骤说明</span><input className="input" value={skillForm.stepsSummary} onChange={e => setSkillForm({ ...skillForm, stepsSummary: e.target.value })}/></label>
        <label className="field"><span className="muted-sm">技能说明</span><input className="input" value={skillForm.description} onChange={e => setSkillForm({ ...skillForm, description: e.target.value })} placeholder="描述该 Skill 的输入本体上下文与输出产物"/></label>
        <div className="row"><button type="submit" className="btn btn-sm btn-brand" disabled={!!busy}>保存并引入技能库</button></div>
      </form>}

      <div className="dict-toolbar between wrap">
        <div className="seg">
          <button type="button" className={`seg-btn ${filter === 'all' ? 'active' : ''}`} onClick={() => setFilter('all')}>全部 ({items.length})</button>
          <button type="button" className={`seg-btn ${filter === 'installed' ? 'active' : ''}`} onClick={() => setFilter('installed')}>已接入 / 已引入 ({installedCount})</button>
          <button type="button" className={`seg-btn ${filter === 'available' ? 'active' : ''}`} onClick={() => setFilter('available')}>市场可引入 ({items.length - installedCount})</button>
        </div>
        <div className="dict-search">
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder={mode === 'mcp' ? '搜索 MCP 工具名、服务、URI…' : '搜索 Skill 名称、领域、编排步骤…'}/>
        </div>
      </div>

      <div className="card-body grid-2">
        {filtered.map(item => {
          const [rtone, rlbl] = RISK_LABEL[item.riskHint] || ['blue', item.category || '标准技能']
          return <article key={item.id} className={`market-card ${item.installed ? 'installed' : ''}`}>
            <div className="between wrap">
              <strong>{mode === 'mcp' ? '🔌 ' : '🧩 '}{item.name}</strong>
              <Chip tone={item.installed ? 'brand' : 'gray'}>{item.installed ? (mode === 'mcp' ? '已接入' : '已引入') : '未引入'}</Chip>
            </div>
            <div className="row wrap" style={{ gap: 5 }}>
              <Chip tone="violet">{item.domain || '通用'}</Chip>
              <Chip tone={rtone}>{rlbl}</Chip>
              {mode === 'mcp' && item.serverName && <Chip tone="gray">{item.serverName}</Chip>}
              {item.custom && <Chip tone="amber">自定义</Chip>}
            </div>
            <div className="mono muted-sm" style={{ fontSize: 11.5 }}>{mode === 'mcp' ? item.endpoint : item.skillUri}</div>
            <p className="muted-sm" style={{ lineHeight: 1.55 }}>{item.description}</p>
            <div className="block muted-sm" style={{ padding: '6px 9px', fontSize: 11.5 }}>
              {mode === 'mcp' ? <><b>入参 Schema：</b><span className="mono">{item.inputSchema}</span></> : <><b>技能编排：</b>{item.stepsSummary}</>}
            </div>
            <div className="between wrap">
              <span className="muted-sm" style={{ fontSize: 11 }}>{item.installed ? '✓ 可在「本体建模 → 业务编排与动作」中直接绑定' : '一键引入后即可在建模中选用'}</span>
              <div className="row">
                {item.custom && <button type="button" className="btn btn-sm" disabled={!!busy}
                  onClick={() => (mode === 'mcp' ? onDeleteMcp(item.id) : onDeleteSkill(item.id))}>删除</button>}
                <button type="button" className={`btn btn-sm ${item.installed ? '' : 'btn-brand'}`} disabled={!!busy}
                  onClick={() => (mode === 'mcp' ? onToggleMcp(item.id, !item.installed) : onToggleSkill(item.id, !item.installed))}>
                  {item.installed ? '停用' : (mode === 'mcp' ? '一键接入 MCP' : '一键引入 Skill')}
                </button>
              </div>
            </div>
          </article>
        })}
        {!filtered.length && <div className="muted empty-state">未匹配到符合条件的条目。</div>}
      </div>
    </section>
  </div>
}
