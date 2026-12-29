import React, { useEffect, useMemo, useState } from 'react'
import icons from './icons.js'

function Icon({ name, size = 'sm' }) {
  return <span className={`svg-icon ${size}`} aria-hidden="true">
    <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: icons[name] || '' }}/>
  </span>
}

function Chip({ tone = 'gray', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

const RISK_META = {
  L0_READ_ONLY: { tag: 'L0', label: 'L0 只读 · 自动执行', tone: 'brand' },
  L1_LOW_WRITE: { tag: 'L1', label: 'L1 低危 · 一键确认', tone: 'blue' },
  L2_MEDIUM_SECURITY: { tag: 'L2', label: 'L2 中危 · 强鉴权签批', tone: 'orange' },
  L3_HIGH_FINANCIAL: { tag: 'L3', label: 'L3 高危 · 原生页跳转', tone: 'red' },
}

const SCENARIO_PROFILE = {
  'mbank-intent-benefits': {
    icon: '📱',
    role: '零售手机银行服务智能体',
    cardTitle: '手机银行智能回复与 SDUI 办理卡',
    placeholder: '例如：下周去日本玩，带哪张卡划算，把能领的权益领了，再看贵宾厅剩几次',
    l2VerifyText: '已完成手机银行原生指纹 / 人脸或短信验签（L2 安全开关动作必需）',
    prompts: [
      ['🇯🇵 日本出境一句话多意图', '下周去日本玩，带哪张卡划算，把能领的权益领了，再看贵宾厅剩几次'],
      ['📱 买5000元手机最省钱', '买5000块苹果手机怎么付最省钱？'],
      ['⏰ 查临期与剩余权益', '帮我看看有哪些快过期的权益'],
      ['💱 出境顺便换10万日元', '下周去日本玩，带哪张卡划算，顺便换10万日元'],
    ],
  },
  'retail-credit-risk': {
    icon: '🏦',
    role: '个人贷款初审',
    cardTitle: '初审结果',
    placeholder: '例如：客户张三55岁，月收入32000，申请20年期住宅抵押消费贷，能批吗？',
    l2VerifyText: '已由信审主管通过指纹或短信完成双人复核',
    prompts: [
      ['55 岁 · 抵押贷 20 年', '客户张三55岁，月收入32000，申请20年期住宅抵押消费贷，能批吗？'],
      ['38 岁 · 抵押贷 15 年', '客户李四38岁，申请15年期抵押消费贷，押品评估200万贷120万，是否达标？'],
      ['45 岁 · 纯信用贷 12 年', '客户王五45岁，申请12年期纯信用消费贷，能批吗？'],
    ],
  },
  'corp-supply-chain': {
    icon: '⚡',
    role: '对公产业链拓客智能体',
    cardTitle: '产业链风险穿透与拓客授信卡',
    placeholder: '例如：排查储能核心企业华能储能的2跳担保圈风险传导，并推荐链属供应链金融拓客方案',
    l2VerifyText: '已完成对公支行主管授权复核（L2 预授信立项审批必需）',
    prompts: [
      ['⚡ 储能链2跳担保穿透与拓客', '排查储能核心企业华能储能的2跳担保圈风险传导，并推荐链属供应链金融拓客方案'],
      ['🏦 优质电芯供应商反向保理测算', '查看储能上游优质电芯供应商瑞能电芯的反向保理预授信方案'],
    ],
  },
  default: {
    icon: '📚',
    role: '领域知识问答智能体',
    cardTitle: '本体推理与条款溯源回复',
    placeholder: '输入业务或产品规则问题...',
    l2VerifyText: '已完成高风险动作授权确认',
    prompts: [],
  },
}

function resolveContractForLabel(label, contracts = []) {
  for (const c of contracts) {
    const tag = (c.riskLevel || 'L0').slice(0, 2)
    const fmt = `[${tag}] ${c.displayName || c.actionId}`
    if (label === fmt || label === c.actionId || label === c.displayName) return c
  }
  return null
}

function summarizeRelease(rel) {
  const d = rel?.draft || {}
  const entities = d.entities || []
  const relations = d.relations || []
  const rules = [...(d.rules || []), ...(d.axioms || []), ...(d.cards || [])]
  const intents = d.intents || []
  const contracts = d.actionContracts || []
  const resolvers = d.obda?.federatedVirtualResolvers || []
  const staticMaps = d.obda?.staticGraphMappings || []
  const neverLlm = d.obda?.securityPolicy?.neverExposeToLlm || []
  return { entities, relations, rules, intents, contracts, resolvers, staticMaps, neverLlm }
}

export function AppManageGrid({ apps, releases, busy, onOpenApp, onInspectOntology }) {
  if (!apps.length) {
    return <div className="card card-body muted empty-state">暂无智能体应用，点击右上角「新建应用」绑定已发布的本体版本即可装配上线。</div>
  }
  return <div className="grid-3">
    {apps.map(item => {
      const rel = releases.find(r => r.id === item.releaseId)
      const stat = summarizeRelease(rel)
      const prof = SCENARIO_PROFILE[rel?.scenarioType] || SCENARIO_PROFILE.default
      const domains = rel?.domains || []
      return <article className="card card-body project-card app-manage-card" key={item.id}>
        <div className="between wrap">
          <strong>{prof.icon} {item.name}</strong>
          <Chip tone="brand">运行就绪</Chip>
        </div>
        <div className="row wrap">
          <Chip tone="blue">{prof.role}</Chip>
          {domains.map(d => <Chip key={d} tone="violet">{d}</Chip>)}
        </div>
        <div className="block form-stack tight" style={{ padding: '8px 10px' }}>
          <div className="between muted-sm">
            <span>绑定本体：<b>{rel?.name || item.collectionName}</b></span>
            <span className="mono">{item.label}</span>
          </div>
          <div className="muted-sm">
            事实 {stat.entities.length} 对象{stat.resolvers.length ? ` · ⚡${stat.resolvers.length} 实时查验` : ''} · 事理 {stat.rules.length} 规则 · 行动 {(item.actions || []).length} 授权动作
          </div>
          <div className="row wrap" style={{ gap: 5 }}>
            <Chip tone={item.useGlobalDictionary ? 'brand' : 'gray'}>
              {item.useGlobalDictionary ? '✓ 已挂载统一语义' : '仅本体内置词条'}
            </Chip>
            {stat.neverLlm.length > 0 && <Chip tone="orange">🛡️ 脱敏 {stat.neverLlm.length} 项</Chip>}
          </div>
        </div>
        <div className="between project-foot">
          {rel?.projectId
            ? <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => onInspectOntology(rel.projectId)}>🗺 查看本体全貌</button>
            : <span className="muted-sm">{item.collectionName}</span>}
          <button type="button" className="btn btn-sm btn-brand" onClick={() => onOpenApp(item)} disabled={!!busy}>进入调试台 →</button>
        </div>
      </article>
    })}
  </div>
}

export function AppBuilderStudio({
  app,
  appName,
  onChangeAppName,
  releases,
  releaseId,
  onPickRelease,
  appActions,
  onChangeAppActions,
  useGlobalDictionary,
  onChangeUseGlobalDictionary,
  kbBindings = [],
  onChangeKbBindings,
  executionMode = 'sandbox_mock',
  onChangeExecutionMode,
  market = { mcpTools: [], skills: [], kbLibraries: [] },
  dictionary,
  globalSynonymCount,
  onSaveApp,
  onInspectOntology,
  onOpenUnifiedSemantics,
  question,
  previous,
  onChangeQuestion,
  onResetPrompt,
  onAsk,
  answer,
  traceIndex,
  onTrace,
  onExecute,
  busy,
  agentReady,
  isScenarioRelease,
  renderDocRunOutput,
}) {
  const [showBlueprint, setShowBlueprint] = useState(true)
  const [selectedActions, setSelectedActions] = useState({})
  const [biometricOk, setBiometricOk] = useState(false)
  const [execResult, setExecResult] = useState(null)

  const selectedRelease = useMemo(() => releases.find(r => r.id === releaseId) || null, [releases, releaseId])
  const relStat = useMemo(() => summarizeRelease(selectedRelease), [selectedRelease])
  const scenarioType = selectedRelease?.scenarioType || (isScenarioRelease ? 'mbank-intent-benefits' : 'default')
  const profile = SCENARIO_PROFILE[scenarioType] || SCENARIO_PROFILE.default

  const credit = scenarioType === 'retail-credit-risk'
  const [details, setDetails] = useState(false)
  const creditNames = {
    ACT_EVAL_CREDIT_ELIGIBILITY: '检查年龄和贷款期限',
    ACT_GEN_CREDIT_MEMO: '生成审核意见书',
    ACT_REQUEST_SUPPLEMENT: '发送补充材料清单',
    ACT_SUBMIT_APPROVAL_DECISION: '提交审批结论',
  }
  const modeLabel = executionMode === 'sandbox_mock' ? '模拟演练' : '真实执行'
  const availableActionDetails = useMemo(() => {
    const raw = selectedRelease?.availableActions || []
    return raw.map(label => {
      const contract = resolveContractForLabel(label, relStat.contracts)
      const riskLevel = contract?.riskLevel || (label.startsWith('[L3]') ? 'L3_HIGH_FINANCIAL' : label.startsWith('[L2]') ? 'L2_MEDIUM_SECURITY' : label.startsWith('[L1]') ? 'L1_LOW_WRITE' : 'L0_READ_ONLY')
      return {
        label,
        contract,
        riskLevel,
        risk: RISK_META[riskLevel] || RISK_META.L0_READ_ONLY,
        displayName: contract?.displayName || label.replace(/^\[L\d\]\s*/, ''),
        hooks: contract?.harnessPreHooks || [],
        binding: contract?.executorBinding || null,
      }
    })
  }, [selectedRelease, relStat.contracts])

  const authorizedRiskCounts = useMemo(() => {
    const counts = { L0: 0, L1: 0, L2: 0, L3: 0 }
    for (const item of availableActionDetails) {
      if (appActions.includes(item.label)) {
        counts[item.risk.tag] = (counts[item.risk.tag] || 0) + 1
      }
    }
    return counts
  }, [availableActionDetails, appActions])

  const sdui = answer?.sduiCard
  const actionItems = sdui?.actionItems || []

  useEffect(() => {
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
    ['统一语义归一', '统一语义', answer?.matchedTerms?.length ? JSON.stringify(answer.matchedTerms, null, 2) : null],
    ['场景意图拆解', '行动层', answer?.explicitIntents?.length ? JSON.stringify(answer.explicitIntents, null, 2) : null],
    ['事实实时查验', '事实层 · OBDA', (answer?.implicitIntents?.length || answer?.prunedChecks?.length)
      ? JSON.stringify({ activatedImplicit: answer.implicitIntents, prunedChecks: answer.prunedChecks }, null, 2) : null],
    ['事理红线求解', '事理层 · 公理', answer?.solver ? JSON.stringify(answer.solver, null, 2) : null],
    ['Harness 执行', '行动层 · L0~L3', sdui ? JSON.stringify({ title: sdui.title, actions: actionItems, lastExecution: execResult }, null, 2) : null],
  ]
  const [traceTitle, , traceBody] = nodes[traceIndex] || nodes[0]

  async function runExecute() {
    if (!checkedIds.length) return
    const res = await onExecute(checkedIds, biometricOk)
    if (res) setExecResult(res)
  }

  function applyActionPreset(mode) {
    if (app || busy) return
    if (mode === 'all') {
      onChangeAppActions(availableActionDetails.map(a => a.label))
    } else if (mode === 'l0') {
      const l0 = availableActionDetails.filter(a => a.risk.tag === 'L0').map(a => a.label)
      onChangeAppActions(l0.length ? l0 : availableActionDetails.slice(0, 1).map(a => a.label))
    }
  }

  return <div className="split-view app-build-v2">
    {/* LEFT PANE: Ontology-Driven Agent Assembly Config */}
    <aside className="app-config-v2">
      <div className="pane-head between">
        <strong>{credit ? '应用设置' : app ? '智能体装配配置' : '新建本体智能体应用'}</strong>
        <Chip tone={app ? 'brand' : 'amber'}>{app ? '已保存' : '装配中'}</Chip>
      </div>
      <form className="pane-body form-stack" id="app-config" onSubmit={onSaveApp}>
        {/* Step 1: Basic Profile */}
        <div className="form-stack tight">
          <div className="between">
            <strong>① 基本信息</strong>
            {selectedRelease && <Chip tone="blue">{profile.role}</Chip>}
          </div>
          <label className="field">
            <span className="muted-sm">应用名称</span>
            <input className="input" value={appName} onChange={e => onChangeAppName(e.target.value)} required readOnly={!!app} placeholder="输入智能体应用名称"/>
          </label>
        </div>

        {/* Step 2: Bind Published Ontology (Core Brain) */}
        <div className="form-stack tight">
          <div className="between">
            <strong>② 选择已发布的本体</strong>
            <Chip tone={selectedRelease ? 'brand' : 'gray'}>{selectedRelease ? '已绑定' : '必选'}</Chip>
          </div>
          {releases.length ? releases.filter(r => !credit || !app || r.id === releaseId).map(item => {
            const st = summarizeRelease(item)
            const active = releaseId === item.id
            const p = SCENARIO_PROFILE[item.scenarioType] || SCENARIO_PROFILE.default
            return <label className={`ont-bind-card ${active ? 'checked' : ''}`} key={item.id}>
              <input type="radio" name="release" value={item.id} checked={active}
                onChange={() => onPickRelease(item.id)} disabled={!!app || !!busy}/>
              <div className="ont-bind-body">
                <div className="between wrap">
                  <strong>{p.icon} {item.name}</strong>
                  <span className="mono muted-sm">{item.label}</span>
                </div>
                {!credit && <div className="row wrap" style={{ gap: 4 }}>
                  {(item.domains || []).map(d => <Chip key={d} tone="violet">{d}</Chip>)}
                  <span className="muted-sm">事实 {st.entities.length} · 事理 {st.rules.length} · 行动 {st.contracts.length || (item.availableActions || []).length}</span>
                </div>}
              </div>
            </label>
          }) : <span className="muted-sm">请先在「本体建模」完成至少一个本体发布。</span>}
          {selectedRelease?.projectId && <div className="row">
            <button type="button" className="btn btn-sm btn-pano" disabled={!!busy}
              onClick={() => onInspectOntology(selectedRelease.projectId)}>
              查看规则详情
            </button>
          </div>}
        </div>

        {/* Step 3: Action Layer Authorization (L0 ~ L3 Harness Guardrails) */}
        {selectedRelease && <div className="form-stack tight">
          <div className="between wrap">
            <strong>③ 允许的操作</strong>
            {!app && availableActionDetails.length > 1 && <div className="row" style={{ gap: 4 }}>
              <button type="button" className="rail-collapse-btn" onClick={() => applyActionPreset('all')}>全选</button>
              <button type="button" className="rail-collapse-btn" onClick={() => applyActionPreset('l0')}>仅读取</button>
            </div>}
          </div>
          <p className="muted-sm" style={{ fontSize: 11.5 }}>只有勾选的操作才能执行。</p>
          <div className="form-stack tight">
            {availableActionDetails.map(item => {
              const checked = appActions.includes(item.label)
              return <label className={`act-auth-card ${checked ? 'checked' : ''}`} key={item.label}>
                <input type="checkbox" checked={checked} disabled={!!app || !!busy}
                  onChange={e => onChangeAppActions(e.target.checked ? [...appActions, item.label] : appActions.filter(x => x !== item.label))}/>
                <div className="act-auth-body">
                  <div className="between wrap">
                    <strong>{credit ? creditNames[item.contract?.actionId] || item.displayName : item.displayName}</strong>
                    <Chip tone={item.risk.tone}>{credit ? ({L0:'只读',L1:'需确认',L2:'需复核',L3:'需跳转'})[item.risk.tag] : item.risk.tag}</Chip>
                  </div>
                  {!credit && <small className="muted-sm">
                    {item.risk.label}{item.hooks.length ? ` · 🔒 ${item.hooks.length} 道守卫` : ''}
                  </small>}
                  {!credit && item.binding?.targetRef && <small className="mono muted-sm" style={{ fontSize: 10.5, color: '#1E40AF' }}>
                    {item.binding.type === 'AGENT_SKILL' ? '🧩 ' : item.binding.type === 'KB_RETRIEVE' ? '📚 ' : '🔌 '}
                    {item.binding.targetRef}
                  </small>}
                </div>
              </label>
            })}
          </div>
          <label className="field" style={{ marginTop: 4 }}>
            <span className="muted-sm">运行方式</span>
            <select className="select" value={executionMode} disabled={!!app || !!busy}
              onChange={e => onChangeExecutionMode && onChangeExecutionMode(e.target.value)}>
              <option value="sandbox_mock">模拟演练</option>
              <option value="live_mcp">真实执行（生产环境）</option>
            </select>
          </label>
        </div>}

        {credit && <button type="button" className="btn btn-sm" onClick={() => setDetails(!details)}>{details ? '收起' : '展开'}词典和知识库设置</button>}
        {/* Step 4: Unified Semantics & Knowledge Engineering KB Retrieval Mounting */}
        {selectedRelease && (!credit || details) && <div className="form-stack tight">
          <div className="between">
            <strong>④ 词典和知识库</strong>
            <button type="button" className="rail-collapse-btn" onClick={onOpenUnifiedSemantics}>管理统一语义</button>
          </div>
          <div className="check-card checked">
            <Icon name="check"/>
            <span>本体内置术语与消歧 · <b>{selectedRelease.confirmedTerms?.length || 0} 条</b>
              <small className="muted-sm">{app?.dictionaryVersion || selectedRelease.dictionaryVersion}</small></span>
          </div>
          <label className={`check-card ${useGlobalDictionary ? 'checked' : ''}`}>
            <input type="checkbox" checked={useGlobalDictionary} disabled={!!app || !!busy}
              onChange={e => onChangeUseGlobalDictionary(e.target.checked)}/>
            <span>挂载平台「统一语义」（全行标准口径）
              <small className="muted-sm">基础术语 {dictionary.terms.length} · 同义/歧义 {globalSynonymCount} · EA 通用规则 {dictionary.commonRules?.length || 0}</small></span>
          </label>

          {/* Knowledge Engineering KB Retrieval Binding */}
          <div className="form-stack tight" style={{ marginTop: 4 }}>
            <div className="between">
              <strong style={{ fontSize: 12 }}>📚 知识工程知识库检索绑定（运行时按需）</strong>
              <Chip tone={kbBindings.length ? 'brand' : 'gray'}>{kbBindings.length} 已绑</Chip>
            </div>
            {(market.kbLibraries || []).map(kb => {
              const bound = kbBindings.find(x => x.kbId === kb.id)
              return <label key={kb.id} className={`act-auth-card ${bound ? 'checked' : ''}`}>
                <input type="checkbox" checked={!!bound} disabled={!!app || !!busy}
                  onChange={e => {
                    if (!onChangeKbBindings) return
                    if (e.target.checked) {
                      onChangeKbBindings([...kbBindings, {
                        kbId: kb.id, kbName: kb.name, retrievalMode: kb.defaultMode || 'HYBRID',
                        topK: kb.defaultTopK || 5, queryRewrite: true,
                      }])
                    } else {
                      onChangeKbBindings(kbBindings.filter(x => x.kbId !== kb.id))
                    }
                  }}/>
                <div className="act-auth-body">
                  <div className="between wrap">
                    <strong style={{ fontSize: 12 }}>{kb.name}</strong>
                    <Chip tone="blue">{kb.defaultMode || 'HYBRID'}</Chip>
                  </div>
                  <small className="muted-sm">{kb.category} · Top{kb.defaultTopK || 5} · 统一语义改写增强</small>
                </div>
              </label>
            })}
          </div>

          <div className="block form-stack tight" style={{ padding: '8px 10px', fontSize: 11.5 }}>
            <div><strong>事实源与安全护栏</strong></div>
            <div className="muted-sm">
              {relStat.resolvers.length > 0
                ? `⚡ 已接入 ${relStat.resolvers.length} 路实时查验接口 · 🗄️ ${relStat.staticMaps.length} 张静态台账`
                : `📚 知识库依据：${selectedRelease.collectionName}`}
            </div>
            {relStat.neverLlm.length > 0 && <div className="muted-sm" style={{ color: '#B91C1C' }}>
              🛡️ 敏感脱敏保护：{relStat.neverLlm.join('、')}（严禁入模）
            </div>}
          </div>
        </div>}
      </form>
    </aside>

    {/* RIGHT PANE: Ontology Capability Blueprint + Live Sandbox Debug Console */}
    <div className="app-debug-v2 form-stack">
      {/* Ontology Capability Assembly Strip (binds Fact -> Logic -> Action visually) */}
      {selectedRelease && !credit && <section className="card app-ont-blueprint">
        <div className="between wrap app-bp-head">
          <div className="row wrap">
            <strong>{profile.icon} 本体能力装配总览 · {selectedRelease.name}</strong>
            <Chip tone="brand">{selectedRelease.label}</Chip>
            {(selectedRelease.domains || []).map(d => <Chip key={d} tone="violet">{d}</Chip>)}
          </div>
          <div className="row">
            {selectedRelease.projectId && <button type="button" className="btn btn-sm" onClick={() => onInspectOntology(selectedRelease.projectId)}>🗺 全貌图</button>}
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowBlueprint(v => !v)}>
              {showBlueprint ? '收起装配图' : '展开装配图'}
            </button>
          </div>
        </div>
        {showBlueprint && <div className="app-bp-grid">
          <div className="app-bp-col fact">
            <div className="between"><strong>① 事实层挂载</strong><span className="muted-sm">{relStat.entities.length} 对象</span></div>
            <div className="row wrap" style={{ gap: 4 }}>
              {relStat.entities.slice(0, 4).map(e => <Chip key={e.id} tone="brand">{e.name}</Chip>)}
              {relStat.entities.length > 4 && <Chip tone="gray">+{relStat.entities.length - 4}</Chip>}
            </div>
            <div className="muted-sm">
              {relStat.resolvers.length ? `⚡ ${relStat.resolvers.length} 路实时查验 · 🛡️ ${relStat.neverLlm.length} 项脱敏` : `📚 ${selectedRelease.collectionName}`}
              {kbBindings.length > 0 ? ` · 📚 挂载 ${kbBindings.length} 个知识工程库` : ''}
            </div>
          </div>

          <div className="app-bp-col logic">
            <div className="between"><strong>② 事理层约束</strong><span className="muted-sm">{relStat.rules.length} 规则公理</span></div>
            <div className="row wrap" style={{ gap: 4 }}>
              {relStat.rules.slice(0, 2).map((r, idx) => <Chip key={r.id || r.axiomId || idx} tone="amber">🔒 {(r.name || r.id || '').slice(0, 12)}</Chip>)}
              {relStat.rules.length > 2 && <Chip tone="gray">+{relStat.rules.length - 2} 条</Chip>}
            </div>
            <div className="muted-sm">
              {useGlobalDictionary ? '✓ 统一语义全局词库 + EA 红线生效中' : `本体内置 ${selectedRelease.confirmedTerms?.length || 0} 条词典`}
            </div>
          </div>

          <div className="app-bp-col action">
            <div className="between"><strong>③ 行动层授权</strong><span className="muted-sm">{appActions.length}/{availableActionDetails.length} 已授权</span></div>
            <div className="row wrap" style={{ gap: 4 }}>
              {authorizedRiskCounts.L0 > 0 && <Chip tone="brand">L0 只读 ×{authorizedRiskCounts.L0}</Chip>}
              {authorizedRiskCounts.L1 > 0 && <Chip tone="blue">L1 低危 ×{authorizedRiskCounts.L1}</Chip>}
              {authorizedRiskCounts.L2 > 0 && <Chip tone="orange">L2 中危 ×{authorizedRiskCounts.L2}</Chip>}
              {authorizedRiskCounts.L3 > 0 && <Chip tone="red">L3 高危 ×{authorizedRiskCounts.L3}</Chip>}
              {appActions.length === 0 && <Chip tone="red">尚未授权动作</Chip>}
            </div>
            <div className="muted-sm">
              {appActions.length < availableActionDetails.length
                ? `⛔ 已拦截 ${availableActionDetails.length - appActions.length} 项未授权动作`
                : '✓ 所选动作均受 Harness Pre-Hook 守卫'}
            </div>
          </div>
        </div>}
      </section>}

      {/* Interactive Prompt Bar */}
      <form className="card card-body form-stack tight" onSubmit={onAsk}>
        <div className="between wrap">
          <div className="row wrap">
            <strong>{credit ? '贷款初审演练' : '在线沙箱调试'}</strong>
            <Chip tone="blue">{profile.role}</Chip>
            <Chip tone={credit && executionMode !== "sandbox_mock" ? "red" : "brand"}>{credit ? modeLabel : isScenarioRelease ? '事实查验 × 事理求解 × Harness 守卫' : '本体规则 × 知识库原文溯源'}</Chip>
          </div>
          <div className="row">
            <span className="muted-sm">{app ? `已保存 · ${app.label}` : '请先点击右上角「保存应用」后开始调试'}</span>
            <button type="button" className="btn btn-sm btn-ghost" disabled={!!busy} onClick={onResetPrompt}>重置示例</button>
          </div>
        </div>

        {credit && <div className="muted-sm">输入年龄、贷款类型和期限，或选择下方示例。这里只检查年龄和期限，结果不代表最终审批。</div>}
        <div className="row">
          <input className="input ask-field" aria-label={previous ? '补充条件' : '调试问题'}
            placeholder={profile.placeholder}
            value={question} onChange={e => onChangeQuestion(e.target.value)} required/>
          {credit && !app ? <button type="submit" form="app-config" className="btn btn-lg btn-brand" disabled={!appActions.length || !!busy}>保存应用</button> : <button type="submit" className="btn btn-lg btn-brand"
            disabled={(!agentReady && !isScenarioRelease) || !app || !!busy}>
            <Icon name="play"/>{credit ? '开始初审' : '运行调试'}
          </button>}
        </div>

        {profile.prompts.length > 0 && <div className="row wrap">
          <span className="muted-sm">快捷演练：</span>
          {profile.prompts.map(([label, text]) => (
            <button key={label} type="button" className="btn btn-sm" disabled={!!busy}
              onClick={() => onChangeQuestion(text)}>{label}</button>
          ))}
        </div>}
      </form>

      {/* Scenario Execution Trace & SDUI Output OR Document QA Output */}
      {isScenarioRelease ? <div className="form-stack">
        {!credit && <div className="dag-rail">
          {nodes.map(([label, engine, detail], i) => <button type="button" key={label} onClick={() => onTrace(i)}
            className={`dag-card ${traceIndex === i ? 'selected' : ''} ${detail ? 'st-ok' : 'st-idle'}`}>
            <strong>{i + 1}. {label}</strong><span className="muted-sm">{engine}</span>
          </button>)}
        </div>}

        <div className="grid-12">
          <section className={credit ? 'card span-12' : 'card span-7'} style={credit ? {gridColumn:'1 / -1'} : undefined}>
            <div className="card-head">
              <h2 className="card-title">{profile.icon} {profile.cardTitle}</h2>
              {!credit && answer?.executionMode && <Chip tone="brand">{answer.executionMode}</Chip>}
            </div>
            <div className="card-body form-stack">
              {!answer ? <div className="muted empty-state">
                {credit ? (app ? '点击「开始初审」查看结果和建议。' : '勾选允许的操作，保存应用后即可开始初审。') : app ? `点击上方「快捷演练」或输入自然语言，点击「运行调试」体验「${app.name}」的本体推理与 Harness 守卫。`
                  : '请先在左侧完成本体绑定与动作授权，并点击右上角「保存应用」后开始沙箱调试。'}
              </div> : <>
                <div className="answer-prose">{answer.answer}</div>
                {answer.options?.length > 0 && <div className="row wrap">
                  {answer.options.map(opt => <button key={opt} type="button" className="btn btn-sm btn-brand" onClick={() => onChangeQuestion(opt)}>{opt}</button>)}
                </div>}

                {sdui && <div className="sdui-card form-stack">
                  <div className="between wrap">
                    <strong>{credit ? '申请信息' : sdui.title}</strong>
                    <Chip tone="blue">{sdui.customerSummary}</Chip>
                  </div>

                  {sdui.plans?.length > 0 && <div className="form-stack tight">
                    {sdui.plans.map(plan => <div key={plan.rank} className={`sdui-plan ${plan.recommended ? 'best' : ''}`}>
                      <div className="between wrap">
                        <strong>{credit ? '' : plan.recommended ? '🏆 推荐方案 · ' : '参考 / 预警 · '}{plan.card}</strong>
                        {!credit && <Chip tone={plan.recommended ? 'brand' : 'gray'}>{plan.stackRelation}</Chip>}
                      </div>
                      <div className="sdui-formula">{plan.formula}</div>
                      <div className="muted-sm">{plan.extra}</div>
                    </div>)}
                    {!credit && answer.solver?.mutexNotes?.map((note, idx) => <div key={idx} className="muted-sm">🔒 {note}</div>)}
                  </div>}

                  {actionItems.length > 0 && <div className="form-stack tight">
                    <strong>{credit ? '选择下一步操作' : '行动层办理清单（受 Harness L0~L3 风险守卫）'}</strong>
                    {actionItems.map(item => {
                      const rm = RISK_META[item.riskLevel] || { tone: 'gray', label: item.riskLevel }
                      return <label key={item.actionId} className={`check-card ${selectedActions[item.actionId] ? 'checked' : ''} ${!item.allowed ? 'blocked' : ''}`}>
                        <input type="checkbox" disabled={!item.allowed || !!busy}
                          checked={!!selectedActions[item.actionId]}
                          onChange={e => setSelectedActions({ ...selectedActions, [item.actionId]: e.target.checked })}/>
                        <span className="form-stack tight" style={{ flex: 1 }}>
                          <span className="between wrap">
                            <strong>{item.title}</strong>
                            <Chip tone={item.allowed ? rm.tone : 'red'}>{item.allowed ? credit ? ({L0:'只读',L1:'需确认',L2:'需复核'})[rm.tag] || rm.label : rm.label : '未授权'}</Chip>
                          </span>
                          {!credit && <small className="muted-sm">Pre-Hooks: {(item.preHooks || []).join(' · ')}</small>}
                        </span>
                      </label>
                    })}

                    {hasL2 && <label className="sdui-bio row">
                      <input type="checkbox" checked={biometricOk} onChange={e => setBiometricOk(e.target.checked)}/>
                      <span>{profile.l2VerifyText}</span>
                    </label>}

                    <div className="between wrap">
                      <span className="muted-sm">已选 {checkedIds.length} 项待执行动作</span>
                      <button type="button" className="btn btn-brand" disabled={!!busy || !app || !checkedIds.length} onClick={runExecute}>
                        确认执行 ({checkedIds.length})
                      </button>
                    </div>
                  </div>}

                  {execResult && <div className="sdui-receipt form-stack tight">
                    <div className="between wrap">
                      <strong>执行结果</strong>
                      <span className="mono muted-sm">记录编号 {execResult.traceId}</span>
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

          {credit && answer && <details className="card card-body" style={{gridColumn:'1 / -1'}}>
            <summary style={{cursor:'pointer'}}>查看检查过程和技术详情</summary>
            {nodes.map(([name,,body]) => body && <details key={name}><summary>{name}</summary><pre className="code-pre">{body}</pre></details>)}
          </details>}
          {!credit && <section className="card span-5">
            <div className="card-head"><h2 className="card-title">执行报文 · {traceTitle}</h2></div>
            <div className="card-body">
              <pre className="code-pre">{traceBody || '点击左侧「运行调试」并切换上方 5 个执行节点，查看每步结构化推理与守卫报文。'}</pre>
            </div>
          </section>}
        </div>
      </div> : renderDocRunOutput()}
    </div>
  </div>
}
