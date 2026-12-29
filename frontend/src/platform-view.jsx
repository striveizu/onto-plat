import React, { useEffect, useState } from 'react'
import icons from './icons.js'

const BANK_DOMAINS = [
  '对公', '零售', '财管', '营运', '风险',
  '审计', '内控', '金市', '计财', '科技',
]

function Icon({ name, size = 'sm' }) {
  return <span className={`svg-icon ${size}`} aria-hidden="true">
    <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: icons[name] || '' }}/>
  </span>
}

function Chip({ tone = 'gray', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

export function PlatformView({
  api,
  busy,
  agentReady,
  mode,
  projects = [],
  releases = [],
  apps = [],
  dictionary,
  dictCount,
  market = { mcpTools: [], skills: [], kbLibraries: [] },
  sources = [],
  onNavigate,
  onOpenProject,
  onOpenApp,
  onStartCopilotWithTemplate,
  onOpenCreateOntology,
}) {
  const [templates, setTemplates] = useState([])

  useEffect(() => {
    void api('/copilot/templates').then(setTemplates).catch(() => {})
  }, [])

  const publishedCount = projects.filter(p => p.stage === 7).length
  const draftingCount = projects.length - publishedCount
  const installedMcp = (market.mcpTools || []).filter(m => m.installed).length
  const installedSkill = (market.skills || []).filter(s => s.installed).length

  return <div className="page-scroll">
    <div className="container">
      {/* Executive 4-Card KPI Overview */}
      <section className="grid-4">
        <article className="card card-body kpi-card" onClick={() => onNavigate('model')} role="button" tabIndex={0}
          onKeyDown={e => { if (e.key === 'Enter') onNavigate('model') }}>
          <div className="between"><span className="muted-sm">本体资产</span><Chip tone="brand">{publishedCount} 已发布</Chip></div>
          <div className="kpi-value">{projects.length}</div>
          <span className="muted-sm">进行中 {draftingCount} · 事实/事理/行动全景 →</span>
        </article>

        <article className="card card-body kpi-card" onClick={() => onNavigate('dict')} role="button" tabIndex={0}
          onKeyDown={e => { if (e.key === 'Enter') onNavigate('dict') }}>
          <div className="between"><span className="muted-sm">统一语义与 EA 标准</span><Chip tone="blue">6 类资产</Chip></div>
          <div className="kpi-value">{dictCount}</div>
          <span className="muted-sm">术语 {dictionary.terms?.length || 0} · 动作 {dictionary.standardActions?.length || 0} · 规则 {dictionary.commonRules?.length || 0} →</span>
        </article>

        <article className="card card-body kpi-card" onClick={() => onNavigate('apps')} role="button" tabIndex={0}
          onKeyDown={e => { if (e.key === 'Enter') onNavigate('apps') }}>
          <div className="between"><span className="muted-sm">智能体应用</span><Chip tone="violet">Harness 守卫</Chip></div>
          <div className="kpi-value">{apps.length}</div>
          <span className="muted-sm">绑定 {releases.length} 个已发布本体版本 →</span>
        </article>

        <article className="card card-body kpi-card" onClick={() => onNavigate('sources')} role="button" tabIndex={0}
          onKeyDown={e => { if (e.key === 'Enter') onNavigate('sources') }}>
          <div className="between"><span className="muted-sm">连接与工具底座</span><Chip tone="amber">{agentReady ? '引擎在线' : '蓝图模式'}</Chip></div>
          <div className="kpi-value">{installedMcp + installedSkill}</div>
          <span className="muted-sm">MCP {installedMcp} · Skill {installedSkill} · 知识库 {sources.length + (market.kbLibraries?.length || 0)} →</span>
        </article>
      </section>

      {/* Ten Banking Domains Coverage Matrix */}
      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title"><Icon name="layers"/>银行业十大领域本体覆盖视图</h2>
            <span className="muted-sm">按全行条线直观查看各领域本体建设进度与资产分布</span>
          </div>
          <div className="row wrap">
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('home')}>✨ 一句话构建</button>
            <button type="button" className="btn btn-sm btn-brand" onClick={onOpenCreateOntology}>＋ 新建本体</button>
          </div>
        </div>
        <div className="card-body pv-domain-grid">
          {BANK_DOMAINS.map(dom => {
            const matched = projects.filter(p => (p.domains || []).includes(dom))
            const pub = matched.filter(p => p.stage === 7).length
            return <button key={dom} type="button" className={`pv-domain-tile ${matched.length ? 'has-items' : ''}`}
              onClick={() => onNavigate('model')}>
              <div className="between">
                <strong>{dom}</strong>
                <Chip tone={pub > 0 ? 'brand' : (matched.length > 0 ? 'amber' : 'gray')}>{matched.length}</Chip>
              </div>
              <small className="muted-sm">
                {matched.length ? matched.slice(0, 2).map(m => m.name).join('、') : '待建设'}
              </small>
            </button>
          })}
        </div>
      </section>

      {/* Enterprise Flagship Scenario Templates */}
      {templates.length > 0 && <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title"><Icon name="spark"/>全行标杆业务场景模板库</h2>
            <span className="muted-sm">开箱即用的银行本体参考蓝图，支持一键进入「首页一句话精修」或直接查看全景案例</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => onNavigate('model')}>查看各领域案例 →</button>
        </div>
        <div className="card-body grid-2">
          {templates.map(tpl => <div key={tpl.id} className="scenario-card">
            <div className="between wrap">
              <strong>{tpl.name}</strong>
              <Chip tone={tpl.id === 'mbank-intent-benefits' ? 'brand' : 'blue'}>{tpl.badge}</Chip>
            </div>
            {(tpl.domains || []).length > 0 && <div className="row wrap" style={{ gap: 4 }}>
              {tpl.domains.map(d => <Chip key={d} tone="violet">{d}</Chip>)}
            </div>}
            <p className="muted-sm">{tpl.summary}</p>
            <div className="row wrap">
              <button type="button" className="btn btn-sm btn-brand" disabled={!!busy}
                onClick={() => onStartCopilotWithTemplate(tpl)}>
                <Icon name="spark" size="xs"/>去首页对话精修
              </button>
              <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => onNavigate('model')}>
                查看示范案例
              </button>
            </div>
          </div>)}
        </div>
      </section>}

      {/* Active Apps & Recent Projects Split */}
      <section className="grid-12">
        <section className="card span-6">
          <div className="card-head">
            <h2 className="card-title"><Icon name="apps"/>已上线智能体应用 ({apps.length})</h2>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('apps')}>进入应用中心 →</button>
          </div>
          <div className="card-body form-stack tight">
            {apps.length ? apps.map(a => <div key={a.id} className="between wrap block" style={{ background: '#fff' }}>
              <div className="form-stack tight" style={{ gap: 2 }}>
                <strong>{a.name}</strong>
                <span className="muted-sm">{a.label} · 授权 {(a.actions || []).length} 个动作</span>
              </div>
              <button type="button" className="btn btn-sm btn-brand" disabled={!!busy} onClick={() => onOpenApp(a)}>在线调试 →</button>
            </div>) : <p className="muted">暂无已保存智能体应用。</p>}
          </div>
        </section>

        <section className="card span-6">
          <div className="card-head">
            <h2 className="card-title"><Icon name="book"/>最近本体项目 ({projects.length})</h2>
            <span className="muted-sm">{mode || '本地引擎就绪'}</span>
          </div>
          <div className="card-body form-stack tight">
            {projects.slice(0, 5).map(p => <div key={p.id} className="between wrap block" style={{ background: '#fff' }}>
              <div className="form-stack tight" style={{ gap: 2 }}>
                <div className="row wrap" style={{ gap: 5 }}>
                  <strong>{p.name}</strong>
                  <Chip tone={p.stage === 7 ? 'brand' : 'amber'}>{p.stage === 7 ? '已发布' : '构建中'}</Chip>
                </div>
                <span className="muted-sm">修订 {p.revision} · {(p.domains || []).join(' / ') || '通用'}</span>
              </div>
              <button type="button" className="btn btn-sm" disabled={!!busy}
                onClick={() => onOpenProject(p.id, p.stage === 7 ? 6 : null)}>
                {p.stage === 7 ? '🗺 全貌' : '继续构建'}
              </button>
            </div>)}
          </div>
        </section>
      </section>
    </div>
  </div>
}
