import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'
import icons from './icons.js'
import { StructureEditor, OntologyGraph } from './structure.jsx'
import { InstanceGraph } from './instance-graph.jsx'
import { SemanticDictionary, DICT_SUBS } from './dictionary.jsx'
import { HomeCopilot } from './home.jsx'
import { OntologyStudio } from './ontology-studio.jsx'
import { AppManageGrid, AppBuilderStudio } from './app-studio.jsx'
import { ToolMarketPanel } from './tool-market.jsx'
import { PlatformView } from './platform-view.jsx'

const steps = ['本体构建', '统一语义', '质检冲突', '专家复检', '本体调试', '本体实例化', '本体发布']
const qualitySections = { entities: '实体', relations: '关系', cards: '规则' }
const initialQuestion = '白金卡刷六次能不能免次年年费'
const navigationKey = 'bank-product-workbench.navigation'

function savedNavigation() {
  try { return JSON.parse(localStorage.getItem(navigationKey)) || {} }
  catch { return {} }
}

async function api(path, body, method) {
  const httpMethod = method || (body === undefined ? 'GET' : 'POST')
  const init = { method: httpMethod }
  if (body !== undefined) {
    init.body = body instanceof FormData ? body : JSON.stringify(body)
    if (!(body instanceof FormData)) init.headers = { 'Content-Type': 'application/json' }
  }
  const resp = await fetch('/api' + path, init)
  const payload = await resp.json()
  if (!resp.ok) throw new Error(payload.message || `请求失败 · HTTP ${resp.status}`)
  return payload
}

function downloadJson(value, name) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${name}.json`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const BANK_DOMAINS = [
  '对公', '零售', '财管', '营运', '风险',
  '审计', '内控', '金市', '计财', '科技',
]

const TEMPLATE_PRESETS = {
  'mbank-intent-benefits': {
    name: '手机银行一句话办事',
    badge: '零售旗舰 · 一句话办事 + 权益大脑',
    domains: ['零售', '财管'],
    background: '面向手机银行零售客户，支持一句话复合意图拆解、客户子图隐式风控检查（境外锁/免费险）、跨卡权益叠加/互斥确定性求解及 L0~L3 分级安全执行。',
    highlights: '8 事实对象 · 12 语义关系 · 7 规则公理 · 8 意图 · 6 动作 (L0~L3) · 4 实时查验',
    matchKeywords: ['手机银行一句话办事', '手机银行'],
  },
  'retail-credit-risk': {
    name: '零贷信审智能体',
    badge: '风控标杆 · 红线拦截 + 反事实',
    domains: ['零售', '风险', '内控'],
    background: '面向零售信贷客户经理与信审官，构建 8 大纯净 TBox 对象类与 5 类全覆盖规则本体，打通房抵贷红线拦截反事实共借调优与信用快贷多头预警双案例 ABox 闭环。',
    highlights: 'TBox 8对象类·9关系·10规则公理(5类全覆盖) · ABox 14实例·14关系 · 4路实时查验',
    matchKeywords: ['零贷信审', '零售信贷'],
  },
  'corp-supply-chain': {
    name: '产业储能链拓客',
    badge: '对公标杆 · 多跳穿透 + 精准拓客',
    domains: ['对公', '风险'],
    background: '围绕新能源储能产业链，打通核心企业与上下游电芯/锂盐/EPC 链属图谱、2 跳担保圈关联风险穿透预警、确权应收账款反向保理预授信测算与客户经理 CRM 拓客任务闭环。',
    highlights: '6 事实对象 · 7 语义关系 · 7 规则公理 · 5 意图 · 4 动作 (L0~L2) · 3 实时查验',
    matchKeywords: ['产业储能链拓客'],
  },
  'credit-card-fee': {
    name: '信用卡年费与减免智能顾问',
    badge: '条款治理 · 溯源消歧问答',
    domains: ['零售', '营运'],
    background: '围绕信用卡主附卡标准年费、首年免年费、次年刷卡达标减免政策与白金卡多卡种消歧，提供精准原文溯源问答与规则治理。',
    highlights: '3 事实对象 · 减免规则卡 · 双轨同义/歧义消歧 · 原文切片溯源',
    matchKeywords: ['信用卡年费', '澄川银行'],
  },
}

function App() {
  const [modal, setModal] = useState('')
  const [appView, setAppView] = useState('manage')
  const [appName, setAppName] = useState('澄川银行产品问答')
  const [releaseId, setReleaseId] = useState('')
  const [appActions, setAppActions] = useState([])
  const [stageView, setStageView] = useState(null)
  const [buildTab, setBuildTab] = useState('source')
  const [traceIndex, setTraceIndex] = useState(0)
  const [page, setPage] = useState('home')
  const [modelSub, setModelSub] = useState('cases') // cases | workbench
  const [caseDomainFilter, setCaseDomainFilter] = useState('全部')
  const [workbenchDomainFilter, setWorkbenchDomainFilter] = useState('全部')
  const [studioInitialStage, setStudioInitialStage] = useState(null)
  const [modelCreateMode, setModelCreateMode] = useState('template')
  const [selectedTemplateId, setSelectedTemplateId] = useState('')
  const [newOntologyName, setNewOntologyName] = useState('')
  const [newOntologyBackground, setNewOntologyBackground] = useState('')
  const [newOntologyDomains, setNewOntologyDomains] = useState([])
  const [newOntologyLayers, setNewOntologyLayers] = useState({ domain: true, business: false, data: false })
  const [sources, setSources] = useState([])
  const [source, setSource] = useState('')
  const [collections, setCollections] = useState([])
  const [collection, setCollection] = useState('')
  const [docs, setDocs] = useState([])
  const [hits, setHits] = useState(null)
  const [projects, setProjects] = useState([])
  const [project, setProject] = useState(null)
  const [samples, setSamples] = useState([])
  const [terms, setTerms] = useState([])
  const [structure, setStructure] = useState({ entities: [], relations: [] })
  const [dirtyStructure, setDirtyStructure] = useState(false)
  const [draftText, setDraftText] = useState('')
  const [editing, setEditing] = useState(false)
  const [releases, setReleases] = useState([])
  const [apps, setApps] = useState([])
  const [app, setApp] = useState(null)
  const [question, setQuestion] = useState(initialQuestion)
  const [previous, setPrevious] = useState('')
  const [answer, setAnswer] = useState(null)
  const [mode, setMode] = useState('')
  const [agentReady, setAgentReady] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [instance, setInstance] = useState(null)
  const [instanceGraph, setInstanceGraph] = useState(null)
  const [instanceError, setInstanceError] = useState('')
  const [instanceRefresh, setInstanceRefresh] = useState(0)
  const [qualityFocus, setQualityFocus] = useState(null)
  const [chatOpen, setChatOpen] = useState(false)
  const [dictSub, setDictSub] = useState('terms')
  const [dictionary, setDictionary] = useState({ terms: [], baseConcepts: [], synonyms: [], domainConcepts: [], standardActions: [], commonRules: [] })
  const [dictCreateSignal, setDictCreateSignal] = useState(0)
  const [useGlobalDictionary, setUseGlobalDictionary] = useState(true)
  const [sourceSub, setSourceSub] = useState('kb') // kb | mcp | skills
  const [market, setMarket] = useState({ mcpTools: [], skills: [], kbLibraries: [] })
  const [appKbBindings, setAppKbBindings] = useState([])
  const [appExecutionMode, setAppExecutionMode] = useState('sandbox_mock')
  const [copilotSeedTemplate, setCopilotSeedTemplate] = useState(null)

  const instancePath = project?.stage >= 6 ? `/projects/${project.id}/instances` : ''
  const currentInstance = instance?.projectId === project?.id && instance?.revision === project?.revision ? instance : null
  const currentGraph = instanceGraph?.projectId === project?.id && instanceGraph?.revision === project?.revision ? instanceGraph : null

  useEffect(() => {
    if (!instancePath) return
    let cancelled = false
    let timer
    async function readInstance() {
      try {
        const value = await api(instancePath)
        if (cancelled) return
        setInstance(value)
        setInstanceError('')
        if (value.state === 'running') timer = window.setTimeout(readInstance, 1800)
      } catch (error) {
        if (!cancelled) {
          setInstanceError(error.message)
          timer = window.setTimeout(readInstance, 4000)
        }
      }
    }
    void readInstance()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [instancePath, project?.revision, project?.instanceBinding?.id, instanceRefresh])

  function startInstances() {
    return work(useScenarioInstances ? '生成场景客户实例图谱' : '读取绑定知识库并启动实例化', async () => {
      setInstance(await api(instancePath, { version: project.version }))
      if (useScenarioInstances) {
        const refreshed = await api(`/projects/${project.id}`)
        setProject(refreshed)
        setProjects(items => [refreshed, ...items.filter(p => p.id !== refreshed.id)])
      }
      setStageView(6)
      setInstanceRefresh(value => value + 1)
    })
  }

  function viewInstances(download = false) {
    return work('读取实例图谱', async () => {
      const value = currentGraph || await api(`${instancePath}/graph`)
      if (download) downloadJson(value, `${project.name}-修订${project.revision}-实例图谱`)
      else setInstanceGraph(value)
    })
  }

  async function work(label, fn) {
    setBusy(label)
    setError('')
    try { await fn() } catch (e) { setError(e.message) } finally { setBusy('') }
  }

  async function refresh() {
    const [connections, drafts, versions, applications, dict, mkt] = await Promise.all([
      api('/sources'), api('/projects'), api('/releases'), api('/apps'), api('/dictionary'), api('/market'),
    ])
    setSources(connections)
    setProjects(drafts)
    setReleases(versions)
    setApps(applications)
    setDictionary(dict)
    setMarket(mkt)
    return { connections, drafts }
  }

  useEffect(() => {
    void api('/health').then(health => { setMode(health.model ? `${health.mode} · ${health.model}` : health.mode); setAgentReady(health.ready === true) }).catch(() => setMode('智能体服务未连接'))
    void work('读取已保存的工作区', async () => {
      const { connections, drafts } = await refresh()
      const saved = savedNavigation()
      const resumed = drafts.find(item => item.id === saved.projectId)
      const recent = resumed || drafts.find(item => item.stage < 7)
      if (['home', 'platform', 'sources', 'model', 'apps', 'dict'].includes(saved.page)) setPage(saved.page)
      if (DICT_SUBS.some(item => item.id === saved.dictSub)) setDictSub(saved.dictSub)
      try {
        if (saved.page === 'model' && resumed) {
          await loadProject(resumed.id)
        } else if (saved.page !== 'apps' && saved.page !== 'dict' && saved.page !== 'home') {
          const connection = connections.find(item => item.id === saved.sourceId)
            || connections.find(item => item.id === recent?.sourceId)
            || (connections.length === 1 ? connections[0] : null)
          if (connection) {
            const libraryId = (saved.sourceId === connection.id && saved.collectionId)
              || (recent?.sourceId === connection.id && recent.collectionId)
            await selectSource(connection.id, undefined, libraryId)
          }
        }
      } finally {
        setLoaded(true)
      }
    })
  }, [])

  useEffect(() => {
    if (!loaded || busy) return
    try {
      localStorage.setItem(navigationKey, JSON.stringify({ page, dictSub, sourceId: source, collectionId: collection, projectId: project?.id }))
    } catch { /* Browsers may disable local storage. */ }
  }, [loaded, busy, page, dictSub, source, collection, project?.id])

  function installProject(value) {
    setProject(value)
    setProjects(items => [value, ...items.filter(p => p.id !== value.id)])
    setDraftText(JSON.stringify(value.draft || {}, null, 2))
    setStructure({ entities: value.draft?.entities || [], relations: value.draft?.relations || [] })
    setDirtyStructure(false)
    setTerms(value.terms?.map(row => row.term) || [])
    setEditing(false)
    setQualityFocus(null)
    const legacyDraft = value.stage > 1 && value.stage < 7 && !value.schemaVersion
    setStageView(legacyDraft ? 1 : null)
  }

  async function selectSource(id, cached, libraryId) {
    setSource(id)
    setCollection('')
    setDocs([])
    setHits(null)
    setCollections([])
    const libraries = cached || (id ? await api(`/sources/${id}/collections`) : [])
    setCollections(libraries)
    if (libraryId && libraries.some(item => item.id === libraryId)) {
      setCollection(libraryId)
      await loadDocs(id, libraryId)
    }
  }

  async function connect(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    await work('测试连接并读取知识库', async () => {
      const result = await api('/sources', Object.fromEntries(form))
      setSources(items => [result, ...items])
      await selectSource(result.id, result.collections)
      setModal('')
    })
  }

  async function loadDocs(sourceId, collectionId) {
    setDocs([])
    setHits(null)
    if (collectionId) setDocs(await api(`/sources/${sourceId}/collections/${collectionId}/documents`))
  }

  async function loadProject(id) {
    const value = await api(`/projects/${id}`)
    installProject(value)
    setSource(value.sourceId || '')
    setCollection(value.collectionId || '')
    setSamples(value.generationTrace?.documents?.map(document => document.id) || [])
    setBuildTab('source')
    setChatOpen(false)
    setPage('model')
    if (value.stage < 7 && value.sourceId && value.collectionId) await loadDocs(value.sourceId, value.collectionId)
  }

  function openProject(id, targetStage = null) {
    setStudioInitialStage(targetStage)
    return work('读取本体项目', () => loadProject(id))
  }

  function openCaseProject(caseItem, targetStage = 6) {
    if (caseItem.liveProject) {
      return openProject(caseItem.liveProject.id, targetStage)
    }
    return work(`正在载入案例「${caseItem.name}」`, async () => {
      const value = await api('/projects', {
        name: caseItem.name,
        templateId: caseItem.templateId,
        background: caseItem.background,
        domains: caseItem.domains,
      })
      setStudioInitialStage(targetStage)
      installProject(value)
      setSamples([])
      setBuildTab('source')
      setPage('model')
      setDictionary(await api('/dictionary'))
    })
  }

  function openCreateOntologyModal(createMode = 'template', presetTpl = '') {
    setError('')
    setModelCreateMode(createMode)
    setSelectedTemplateId(presetTpl)
    const preset = TEMPLATE_PRESETS[presetTpl]
    setNewOntologyName(preset ? preset.name : (createMode === 'weknora' ? '澄川银行产品服务' : ''))
    setNewOntologyBackground(preset ? preset.background : '')
    setNewOntologyDomains(preset ? [...preset.domains] : [])
    const fullStack = ['mbank-intent-benefits', 'retail-credit-risk', 'corp-supply-chain'].includes(presetTpl)
    setNewOntologyLayers({ domain: true, business: fullStack, data: fullStack })
    setModal('model')
  }

  function handleTemplateChange(tplId) {
    setSelectedTemplateId(tplId)
    const preset = TEMPLATE_PRESETS[tplId]
    if (preset) {
      setNewOntologyName(preset.name)
      setNewOntologyBackground(preset.background)
      setNewOntologyDomains([...preset.domains])
      const fullStack = ['mbank-intent-benefits', 'retail-credit-risk', 'corp-supply-chain'].includes(tplId)
      setNewOntologyLayers({ domain: true, business: fullStack, data: fullStack })
    } else {
      setNewOntologyName('')
      setNewOntologyBackground('')
      setNewOntologyDomains([])
      setNewOntologyLayers({ domain: true, business: false, data: false })
    }
  }

  function toggleOntologyDomain(domain) {
    setNewOntologyDomains(prev => (prev.includes(domain) ? prev.filter(d => d !== domain) : [...prev, domain]))
  }

  async function createProject(name, templateId = '', background = '', domains = [], enabledLayers = { domain: true, business: false, data: false }) {
    const label = templateId
      ? '正在按场景模板创建本体'
      : (modelCreateMode === 'weknora' ? '绑定知识库并创建本体' : '正在创建自定义本体')
    await work(label, async () => {
      const payload = modelCreateMode === 'weknora'
        ? { sourceId: source, collectionId: collection, name, background, domains, enabledLayers }
        : { name, templateId, background, domains, enabledLayers }
      const value = await api('/projects', payload)
      setStudioInitialStage(null)
      installProject(value)
      setSamples([])
      setBuildTab('source')
      setModal('')
      setPage('model')
      if (templateId) {
        setDictionary(await api('/dictionary'))
      } else if (value.sourceId && value.collectionId) {
        await loadDocs(value.sourceId, value.collectionId)
      }
    })
  }

  function action(name, label, data = {}) {
    return work(label, async () => {
      installProject(await api(`/projects/${project.id}/${name}`, { ...data, version: project.version }))
      if (['generate', 'structure'].includes(name)) setStageView(1)
      if (['check', 'resolve-quality'].includes(name)) setStageView(3)
      if (['generate', 'structure', 'confirm-terms', 'resolve-quality', 'publish'].includes(name)) {
        setDictionary(await api('/dictionary'))
      }
      if (name === 'publish') await refresh()
    })
  }

  function locateQuality(issue) {
    const location = qualityLocation(issue, project.draft)
    if (location && location.section !== 'cards') {
      setQualityFocus(location)
      setStageView(1)
      setBuildTab(location.section)
    } else {
      setEditing(true)
      window.requestAnimationFrame(() => document.getElementById('draft-editor')?.scrollIntoView({ block: 'center' }))
    }
  }

  function exportSchema(published = false) {
    const path = published ? `/releases/${project.releaseId}/schema` : `/projects/${project.id}/schema`
    return work('正在读取 Schema', async () => downloadJson(await api(path), `${project.name}-修订${project.revision}-schema`))
  }

  function createReviewDraft() {
    return work('创建待复检修订', async () => {
      const draft = await api(`/projects/${project.id}/fork-review`, { name: `${project.name} · 修订草稿` })
      await loadProject(draft.id)
      setChatOpen(true)
    })
  }

  useEffect(() => {
    if (!dirtyStructure) return
    const warn = event => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirtyStructure])

  function changeStructure(value) {
    setStructure(value)
    setDirtyStructure(true)
  }

  function upload(event) {
    const file = event.target.files[0]
    if (!file) return
    void work('保存需求书', async () => {
      const data = new FormData()
      data.set('file', file)
      data.set('version', project.version)
      installProject(await api(`/projects/${project.id}/requirement`, data))
    })
  }

  function defaultPromptForRelease(rel) {
    const type = rel?.scenarioType
    if (type === 'retail-credit-risk') return '客户张三55岁，月收入32000，申请20年期住宅抵押消费贷，能批吗？'
    if (type === 'corp-supply-chain') return '排查储能核心企业华能储能的2跳担保圈风险传导，并推荐链属供应链金融拓客方案'
    if (rel?.draft?.intents?.length) return '下周去日本玩，带哪张卡划算，把能领的权益领了，再看贵宾厅剩几次'
    return initialQuestion
  }

  function defaultKbBindingsForRelease(rel) {
    const libs = market.kbLibraries || []
    const st = rel?.scenarioType
    const pickId = st === 'retail-credit-risk' ? 'kb-retail-credit-policy'
      : st === 'corp-supply-chain' ? 'kb-corp-energy-industry'
      : 'kb-retail-card-rules'
    const found = libs.find(k => k.id === pickId)
    return found ? [{
      kbId: found.id, kbName: found.name, retrievalMode: found.defaultMode || 'HYBRID',
      topK: found.defaultTopK || 5, queryRewrite: true,
    }] : []
  }

  function chooseApp(value) {
    setApp(value)
    const rel = releases.find(item => item.id === (value?.releaseId || ''))
    setAppName(value?.name || rel?.name || '澄川银行产品问答')
    pickRelease(value?.releaseId || '')
    if (value?.actions) setAppActions(value.actions)
    setUseGlobalDictionary(value ? value.useGlobalDictionary === true : true)
    setAppKbBindings(value ? (value.kbBindings || []) : defaultKbBindingsForRelease(rel))
    setAppExecutionMode(value?.executionMode || 'sandbox_mock')
    setAppView('build')
    setTraceIndex(0)
    setPrevious('')
    setAnswer(null)
    setQuestion(defaultPromptForRelease(rel))
  }

  function pickRelease(id) {
    setReleaseId(id)
    const rel = releases.find(item => item.id === id)
    setAppActions(rel?.availableActions || [])
    if (!app && rel) {
      setAppName(rel.name || '智能体应用')
      setQuestion(defaultPromptForRelease(rel))
      setAppKbBindings(defaultKbBindingsForRelease(rel))
    }
  }

  function navigate(destination) {
    if (dirtyStructure && !window.confirm('当前有未提交的实体或关系修改。返回会放弃这些修改，确定继续吗？')) return
    setDirtyStructure(false)
    setError('')
    setPage(destination)
    if (destination === 'sources' && source) {
      void work('读取知识库列表', () => selectSource(source, undefined, collection))
    }
    if (destination === 'dict') {
      void work('读取语义词典', async () => setDictionary(await api('/dictionary')))
    }
    if (destination === 'model') setProject(null)
    if (destination === 'apps') setAppView('manage')
  }

  function selectCollection(id) {
    setCollection(id)
    void work('读取文档列表', () => loadDocs(source, id))
  }

  function saveApp(event) {
    event.preventDefault()
    void work('保存应用', async () => {
      const value = await api('/apps', {
        name: appName,
        releaseId,
        actions: appActions,
        useGlobalDictionary,
        kbBindings: appKbBindings,
        executionMode: appExecutionMode,
      })
      setApps(items => [value, ...items])
      chooseApp(value)
    })
  }

  function ask(event) {
    event.preventDefault()
    void work('运行调试', async () => {
      const value = await api(`/apps/${app.id}/ask`, { question, previous })
      setAnswer(value)
      setTraceIndex(value.decision === 'clarify' ? 0 : 4)
      setPrevious(value.decision === 'clarify' ? [previous, question].filter(Boolean).join('\n') : '')
      if (value.decision === 'clarify') setQuestion('')
    })
  }

  const progress = currentInstance?.state === 'completed' ? 7 : (project?.stage || 1)
  const stage = stageView ?? (project?.stage === 6 ? 6 : progress)
  const pendingQuality = project?.issues?.filter(issue => issue.status === 'pending').length || 0
  const abstractSchema = project?.schemaVersion === 'vertex-edge-v1'
  const modelDetail = page === 'model' && project
  const recentDraft = projects.find(item => item.stage < 7)
  const selectedRelease = releases.find(item => item.id === releaseId)
  const pages = [
    ['home', '首页', 'home'],
    ['platform', '平台视图', 'grid'],
    ['model', '本体建模', 'layers'],
    ['dict', '统一语义', 'dict'],
    ['apps', '应用中心', 'apps'],
    ['sources', '工具中心', 'db'],
  ]
  const currentDictMeta = DICT_SUBS.find(item => item.id === dictSub) || DICT_SUBS[0]
  const globalSynonymCount = (dictionary.synonyms || []).filter(item => item.source === 'global').length
  const totalDictCount = (dictionary.terms?.length || 0) + (dictionary.baseConcepts?.length || 0)
    + (dictionary.synonyms?.length || 0) + (dictionary.domainConcepts?.length || 0)
    + (dictionary.standardActions?.length || 0) + (dictionary.commonRules?.length || 0)
  const localScenario = Boolean(project && ((!project.sourceId && (project.buildMode === 'copilot' || project.buildMode === 'template' || project.buildMode === 'custom' || project.draft?.intents?.length)) || project.generatedBy === '对话构建 / 场景模板'))
  const useScenarioInstances = localScenario && !project?.instanceBinding && !project?.sourceId
  const isMbankRelease = Boolean(selectedRelease?.draft?.intents?.length || answer?.scenarioEngine === 'mobile-bank-v1')

  // Build curated Banking Domain Ontology Cases list (paired with live projects when present)
  const domainCases = (() => {
    const usedIds = new Set()
    const items = Object.entries(TEMPLATE_PRESETS).map(([tplId, preset]) => {
      const live = projects.find(p => (preset.matchKeywords || []).some(kw => (p.name || '').includes(kw)))
        || projects.find(p => p.scenarioType === tplId && p.stage === 7)
        || projects.find(p => p.scenarioType === tplId)
      if (live) usedIds.add(live.id)
      return {
        key: tplId,
        templateId: tplId,
        name: live?.name || preset.name,
        badge: preset.badge,
        domains: (live?.domains && live.domains.length) ? live.domains : preset.domains,
        background: live?.background || preset.background,
        highlights: preset.highlights,
        liveProject: live || null,
      }
    })
    // Include any additional published projects as domain cases
    for (const p of projects) {
      if (usedIds.has(p.id) || p.stage < 7) continue
      items.push({
        key: p.id,
        templateId: '',
        name: p.name,
        badge: '已发布领域案例',
        domains: (p.domains && p.domains.length) ? p.domains : ['零售'],
        background: p.background || p.requirement || '已发布生效的银行领域本体资产。',
        highlights: `${p.draft?.entities?.length || 0} 核心对象 · ${p.draft?.relations?.length || 0} 语义关系 · ${p.confirmedTerms?.length || 0} 术语`,
        liveProject: p,
      })
    }
    return items
  })()

  const filteredCases = caseDomainFilter === '全部'
    ? domainCases
    : domainCases.filter(c => (c.domains || []).includes(caseDomainFilter))

  const filteredWorkbenchProjects = workbenchDomainFilter === '全部'
    ? projects
    : projects.filter(p => (p.domains || []).includes(workbenchDomainFilter))

  async function executeAppActions(actionIds, biometricVerified) {
    if (!app) return null
    let result = null
    await work('Harness 正在校验并执行所选动作', async () => {
      result = await api(`/apps/${app.id}/execute`, { actionIds, biometricVerified })
    })
    return result
  }

  async function createDictEntry(section, payload) {
    setBusy('正在保存语义词典')
    setError('')
    try {
      setDictionary(await api(`/dictionary/${section}`, payload, 'POST'))
    } finally {
      setBusy('')
    }
  }

  async function updateDictEntry(section, id, payload) {
    setBusy('正在更新语义词典')
    setError('')
    try {
      setDictionary(await api(`/dictionary/${section}/${id}`, payload, 'PUT'))
    } finally {
      setBusy('')
    }
  }

  function deleteDictEntry(section, id) {
    return work('正在删除词条', async () => {
      setDictionary(await api(`/dictionary/${section}/${id}`, undefined, 'DELETE'))
    })
  }

  function promoteDomainConcept(item) {
    return work('正在晋升为基础概念', async () => {
      setDictionary(await api('/dictionary/domain-concepts/promote', {
        name: item.name,
        code: item.code,
        properties: item.properties || [],
        definition: item.definition || '',
        category: item.projectName ? `来自「${item.projectName}」` : '领域晋升',
        manualId: item.source === 'manual' ? item.id : '',
      }))
    })
  }

  function adoptProjectSynonym(item) {
    return work('正在沉淀至全局词库', async () => {
      setDictionary(await api('/dictionary/synonyms/adopt', {
        term: item.term,
        kind: item.kind,
        targets: item.targets || [],
        context: item.context || '',
        tag: item.projectName || '领域沉淀',
      }))
    })
  }

  function advanceAndSemantic() {
    return work(localScenario ? '正在确认结构并载入双轨词典候选' : '正在确认结构并提取语义候选', async () => {
      let current = project
      if (current.stage === 1) {
        current = await api(`/projects/${current.id}/complete-structure`, { version: current.version })
        installProject(current)
      }
      const next = await api(`/projects/${current.id}/semantic`, { version: current.version })
      installProject(next)
    })
  }

  return <div className="app-layout">
    {!modelDetail && <aside className="sidebar">
      <button type="button" className="sb-brand" onClick={() => navigate('home')} disabled={!!busy}>
        <span className="sb-logo"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="5" r="2.5"/><circle cx="6" cy="17" r="2.5"/><circle cx="18" cy="17" r="2.5"/>
          <path d="M10.7 7.2 7.2 14.6m6.1-7.4 3.5 7.4M8.5 17h7"/>
        </svg></span>
        <span className="sb-brand-name">本体智能平台</span><span className="sb-portal-tag">用户端</span>
      </button>
      <nav className="sb-body" aria-label="主导航">
        <div className="sb-section">核心入口</div>
        {pages.map(([id, label, icon]) => <React.Fragment key={id}>
          <button className={`sb-item ${page === id ? 'active' : ''}`} onClick={() => navigate(id)} disabled={!!busy}><span className="row"><Icon name={icon}/>{label}</span></button>
          {page === id && id === 'model' && <div className="sb-sub">
            <button className={`sb-sub-item ${modelSub === 'cases' ? 'active' : ''}`}
              onClick={() => { setModelSub('cases'); setProject(null) }} disabled={!!busy}>
              <span className="row"><Icon name="book"/>各领域本体案例</span><Chip>{domainCases.length}</Chip>
            </button>
            <button className={`sb-sub-item ${modelSub === 'workbench' ? 'active' : ''}`}
              onClick={() => { setModelSub('workbench'); setProject(null) }} disabled={!!busy}>
              <span className="row"><Icon name="layers"/>工作台</span><Chip>{projects.length}</Chip>
            </button>
          </div>}
          {page === id && id === 'dict' && <div className="sb-sub">
            {DICT_SUBS.map(item => <button key={item.id} className={`sb-sub-item ${dictSub === item.id ? 'active' : ''}`}
              onClick={() => setDictSub(item.id)} disabled={!!busy}>
              <span>{item.label}</span><Chip>{(dictionary[item.key] || []).length}</Chip>
            </button>)}
          </div>}
          {page === id && id === 'apps' && <div className="sb-sub">
            <button className={`sb-sub-item ${appView === 'manage' ? 'active' : ''}`} onClick={() => setAppView('manage')} disabled={!!busy}><span className="row"><Icon name="apps"/>应用管理</span><Chip>{apps.length}</Chip></button>
            <button className={`sb-sub-item ${appView === 'build' ? 'active' : ''}`} onClick={() => setAppView('build')} disabled={!!busy}><span className="row"><Icon name="cpu"/>应用构建</span></button>
          </div>}
          {page === id && id === 'sources' && <div className="sb-sub">
            <button className={`sb-sub-item ${sourceSub === 'kb' ? 'active' : ''}`} onClick={() => setSourceSub('kb')} disabled={!!busy}>
              <span>知识库连接</span><Chip>{sources.length}</Chip>
            </button>
            <button className={`sb-sub-item ${sourceSub === 'mcp' ? 'active' : ''}`} onClick={() => setSourceSub('mcp')} disabled={!!busy}>
              <span>MCP 工具市场</span><Chip>{(market.mcpTools || []).filter(m => m.installed).length}</Chip>
            </button>
            <button className={`sb-sub-item ${sourceSub === 'skills' ? 'active' : ''}`} onClick={() => setSourceSub('skills')} disabled={!!busy}>
              <span>Skill 技能市场</span><Chip>{(market.skills || []).filter(s => s.installed).length}</Chip>
            </button>
          </div>}
        </React.Fragment>)}
      </nav>
      <div className="sb-footer"><span className="muted-sm">{mode || '正在连接本机服务'}</span></div>
    </aside>}

    <main className="main-col">
      {!modelDetail && <header className="top-header">
        {page === 'home' && <><strong>首页 / 文字与文档融合构建本体</strong>
          <div className="row">
            <Button size="sm" disabled={!!busy} onClick={() => navigate('platform')}>平台视图</Button>
          </div></>}
        {page === 'platform' && <><strong>平台视图 / 全行本体资产与场景总览</strong>
          <div className="row">
            <Button size="sm" icon="spark" disabled={!!busy} onClick={() => navigate('home')}>一句话构建</Button>
            <Button brand icon="plus" disabled={!!busy} onClick={() => openCreateOntologyModal('template', '')}>新建本体</Button>
          </div></>}
        {page === 'sources' && <><strong>工具中心 / {{ kb: '知识库连接', mcp: 'MCP 统一工具市场', skills: 'Skill 技能市场' }[sourceSub]}</strong>
          {sourceSub === 'kb' && <Button brand icon="plus" onClick={() => { setModal('connect'); setError('') }} disabled={!!busy}>新增连接</Button>}
          {sourceSub !== 'kb' && <Button size="sm" icon="refresh" disabled={!!busy} onClick={() => work('刷新工具与技能市场', async () => setMarket(await api('/market')))}>刷新市场</Button>}
        </>}
        {page === 'model' && <><strong>本体建模 / {modelSub === 'cases' ? '各领域本体案例' : '工作台'}</strong>
          <div className="row">
            <Button size="sm" icon="spark" disabled={!!busy} onClick={() => navigate('home')}>对话式构建</Button>
            <Button brand icon="plus" disabled={!!busy} onClick={() => openCreateOntologyModal('template', '')}>新建本体</Button>
          </div></>}
        {page === 'dict' && <><strong>统一语义 / {currentDictMeta.label}</strong>
          <div className="row">
            <Button size="sm" icon="refresh" disabled={!!busy} onClick={() => work('刷新语义词典', async () => setDictionary(await api('/dictionary')))}>刷新</Button>
            <Button brand icon="plus" disabled={!!busy} onClick={() => setDictCreateSignal(value => value + 1)}>{currentDictMeta.createLabel}</Button>
          </div></>}
        {page === 'apps' && <><strong>应用中心 / {appView === 'manage' ? '应用管理' : '应用构建'}</strong>
          {appView === 'manage' || app
            ? <Button brand icon="plus" onClick={() => chooseApp(null)} disabled={!!busy}>新建应用</Button>
            : <Button brand icon="check" type="submit" form="app-config" disabled={!releaseId || !appActions.length || !!busy}>保存应用</Button>}
        </>}
      </header>}

      {!modelDetail && busy && <div className="feedback" role="status">{busy}…</div>}
      {error && !modal && <div className="feedback feedback-error" role="alert">{error}</div>}

      {page === 'home' && <HomeCopilot
        api={api}
        busy={busy}
        agentReady={agentReady}
        initialTemplate={copilotSeedTemplate}
        onConsumeInitialTemplate={() => setCopilotSeedTemplate(null)}
        work={work}
        onProjectCreated={created => {
          installProject(created)
          setBuildTab('source')
          setPage('model')
          void api('/dictionary').then(setDictionary).catch(() => {})
        }}
      />}

      {page === 'platform' && <PlatformView
        api={api}
        busy={busy}
        agentReady={agentReady}
        mode={mode}
        projects={projects}
        releases={releases}
        apps={apps}
        dictionary={dictionary}
        dictCount={totalDictCount}
        market={market}
        sources={sources}
        onNavigate={navigate}
        onOpenProject={openProject}
        onOpenApp={item => { setPage('apps'); chooseApp(item) }}
        onStartCopilotWithTemplate={tpl => { setCopilotSeedTemplate(tpl); setPage('home') }}
        onOpenCreateOntology={() => openCreateOntologyModal('template', '')}
      />}

      {page === 'sources' && sourceSub === 'kb' && <Page>
        <Card title={`知识库连接 (${sources.length})`}>
          <Table headers={['连接名称', '数据源类型', '主机地址', '凭证状态', '操作']} empty={loaded ? '暂无连接，点击「新增连接」接入 WeKnora。' : '等待读取已保存的连接。'}>
            {sources.map(item => <tr key={item.id}><td><strong>{item.name}</strong></td><td><Chip tone="blue">WeKnora</Chip></td>
              <td className="mono">{item.url}</td><td><Chip tone={item.credentialStatus === 'saved' ? 'brand' : 'gray'}>
                {{ saved: '凭证已保存', environment: '使用服务端凭证', unconfigured: '未配置凭证' }[item.credentialStatus] || '待检查'}
              </Chip></td><td><Button size="sm" brand={item.id === source} disabled={!!busy}
                onClick={() => work('读取知识库列表', () => selectSource(item.id, undefined, item.id === source ? collection : undefined))}>选择知识库</Button></td></tr>)}
          </Table>
        </Card>
        {recentDraft && <Card title="构建中的领域本体" action={<Button size="sm" brand disabled={!!busy} onClick={() => openProject(recentDraft.id)}>继续构建</Button>}>
          <div className="card-body row wrap"><strong>{recentDraft.name}</strong><Chip tone="blue">{recentDraft.collectionName}</Chip>
            <span className="muted-sm">{steps[recentDraft.stage - 1]} · 修订 {recentDraft.revision}</span></div>
        </Card>}
        {source && <Card title="关联知识库" action={<Button size="sm" icon="refresh" disabled={!!busy} onClick={() => work('刷新知识库', async () => setCollections(await api(`/sources/${source}/collections`)))}>刷新</Button>}>
          <div className="card-body form-stack"><LibrarySelect collections={collections} value={collection} onChange={selectCollection} disabled={!!busy}/>
            <div><Button brand icon="plus" disabled={!collection || !!busy} onClick={() => openCreateOntologyModal('weknora', '')}>新建本体</Button></div>
          </div>
        </Card>}
        {collection && <Card title={`知识库文档 (${docs.length})`}>
          <DocumentList docs={docs} />
          <form className="card-body row" onSubmit={event => {
            event.preventDefault()
            const query = new FormData(event.currentTarget).get('query')
            void work('检索并回读切片', async () => setHits(await api(`/sources/${source}/collections/${collection}/search`, { query })))
          }}><input className="input" name="query" defaultValue="标准白金精英版 年费" aria-label="试检索关键词" required/>
            <Button icon="search" type="submit" disabled={!!busy}>试检索</Button></form>
          {hits && <div className="card-body form-stack">{hits.length === 0 ? <p className="muted">没有检索结果</p> : hits.map(hit => <details key={hit.id}><summary>{hit.title || hit.id}</summary><div className="quote-box">{hit.text}</div></details>)}</div>}
        </Card>}
      </Page>}

      {page === 'sources' && (sourceSub === 'mcp' || sourceSub === 'skills') && <Page>
        <ToolMarketPanel
          mode={sourceSub}
          market={market}
          busy={busy}
          onToggleMcp={(id, installed) => work(installed ? '正在接入 MCP 工具' : '正在停用 MCP 工具', async () => setMarket(await api('/market/mcp/toggle', { id, installed })))}
          onRegisterMcp={payload => work('正在登记自定义 MCP 工具', async () => setMarket(await api('/market/mcp/custom', payload)))}
          onDeleteMcp={id => work('正在删除自定义 MCP 工具', async () => setMarket(await api(`/market/mcp/${id}`, undefined, 'DELETE')))}
          onToggleSkill={(id, installed) => work(installed ? '正在引入 Agent Skill' : '正在移除 Agent Skill', async () => setMarket(await api('/market/skills/toggle', { id, installed })))}
          onRegisterSkill={payload => work('正在登记自定义 Skill', async () => setMarket(await api('/market/skills/custom', payload)))}
          onDeleteSkill={id => work('正在删除自定义 Skill', async () => setMarket(await api(`/market/skills/${id}`, undefined, 'DELETE')))}
        />
      </Page>}

      {page === 'model' && !project && modelSub === 'cases' && <Page>
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">银行业各领域本体示范案例库</h2>
              <span className="muted-sm">覆盖零售、对公、财管、风险、内控、营运等核心业务场景，支持一键查看三层本体全貌或基于案例快速复用构建</span>
            </div>
            <Button size="sm" onClick={() => setModelSub('workbench')}>切换到工作台 ({projects.length}) →</Button>
          </div>
          <div className="card-body form-stack tight">
            <div className="row wrap domain-filter-bar">
              {['全部', ...BANK_DOMAINS].map(dom => {
                const cnt = dom === '全部' ? domainCases.length : domainCases.filter(c => (c.domains || []).includes(dom)).length
                return <button key={dom} type="button"
                  className={`domain-filter-pill ${caseDomainFilter === dom ? 'active' : ''}`}
                  onClick={() => setCaseDomainFilter(dom)}>
                  {dom}{cnt > 0 ? ` (${cnt})` : ''}
                </button>
              })}
            </div>
          </div>
        </section>

        {filteredCases.length ? <div className="grid-2">{filteredCases.map(item => <article key={item.key} className="card card-body project-card case-card">
          <div className="between wrap">
            <strong className="case-title">{item.name}</strong>
            <Chip tone={item.liveProject?.stage === 7 ? 'brand' : 'blue'}>
              {item.liveProject?.stage === 7 ? '已发布示范案例' : (item.liveProject ? '构建中案例' : '场景模板案例')}
            </Chip>
          </div>
          <div className="row wrap">
            <Chip tone="amber">{item.badge}</Chip>
            {(item.domains || []).map(d => <Chip key={d} tone="violet">{d}</Chip>)}
          </div>
          <p className="muted-sm case-bg">{item.background}</p>
          <div className="block muted-sm" style={{ padding: '7px 10px' }}>📐 三层资产：{item.highlights}</div>
          <div className="between wrap project-foot">
            <div className="row wrap">
              <Button size="sm" brand disabled={!!busy} onClick={() => openCaseProject(item, 6)}>🗺 查看本体全貌</Button>
              <Button size="sm" disabled={!!busy} onClick={() => openCaseProject(item, 2)}>进入工作台</Button>
            </div>
            {item.templateId && <Button size="sm" tone="ghost" disabled={!!busy}
              onClick={() => openCreateOntologyModal('template', item.templateId)}>以此模板新建</Button>}
          </div>
        </article>)}</div> : <div className="card card-body muted empty-state">
          当前「{caseDomainFilter}」领域暂未入库示范案例，可点击右上角「新建本体」或通过「对话式构建」从零打造该领域本体。
        </div>}
      </Page>}

      {page === 'model' && !project && modelSub === 'workbench' && <Page>
        <div className="row wrap domain-filter-bar" style={{ marginBottom: 4 }}>
          {['全部', ...BANK_DOMAINS].map(dom => {
            const cnt = dom === '全部' ? projects.length : projects.filter(p => (p.domains || []).includes(dom)).length
            if (dom !== '全部' && cnt === 0) return null
            return <button key={dom} type="button"
              className={`domain-filter-pill ${workbenchDomainFilter === dom ? 'active' : ''}`}
              onClick={() => setWorkbenchDomainFilter(dom)}>
              {dom} ({cnt})
            </button>
          })}
        </div>
        {filteredWorkbenchProjects.length ? <div className="grid-3">{filteredWorkbenchProjects.map(item => <article key={item.id} className="card card-body project-card">
          <div className="between"><strong>{item.name}</strong><Chip tone={item.stage === 7 ? 'brand' : 'amber'}>{item.stage === 7 ? '已发布' : '构建中'}</Chip></div>
          <div className="row wrap">
            <Chip tone="blue">{{ copilot: '对话构建', template: '场景模板', custom: '自定义构建' }[item.buildMode] || '文档构建'}</Chip>
            <Chip tone="brand">{item.collectionName}</Chip>
            {(item.domains || []).map(d => <Chip key={d} tone="violet">{d}</Chip>)}
          </div>
          {item.background && <p className="muted-sm project-bg-preview">{item.background}</p>}
          <div className="muted-sm">当前阶段 · {steps[item.stage - 1]}</div>
          <div className="between project-foot">
            <span className="id-badge">修订 {item.revision}</span>
            <div className="row">
              {item.draft?.entities?.length > 0 && <Button size="sm" disabled={!!busy} onClick={() => openProject(item.id, 6)}>🗺 全貌</Button>}
              <Button size="sm" brand disabled={!!busy} onClick={() => openProject(item.id, null)}>{item.stage === 7 ? '维护' : '继续构建'}</Button>
            </div>
          </div>
        </article>)}</div> : <div className="card card-body muted empty-state">{loaded ? '暂无本体项目。点击右上角「新建本体」或前往「各领域本体案例」快速开始。' : '等待读取已保存的本体项目。'}</div>}
      </Page>}

      {modelDetail && <OntologyStudio
        project={project}
        initialStageOverride={studioInitialStage}
        releases={releases}
        dictionary={dictionary}
        structure={structure}
        dirtyStructure={dirtyStructure}
        onChangeStructure={changeStructure}
        onResetStructure={() => {
          setStructure({ entities: project.draft?.entities || [], relations: project.draft?.relations || [] })
          setDirtyStructure(false)
          setError('')
        }}
        onSaveStructure={() => action('structure', '保存核心对象与业务关系', {
          entities: structure.entities.map(({ propertyText, ...row }) => row),
          relations: structure.relations.map(({ propertyText, ...row }) => row),
        })}
        docs={docs}
        samples={samples}
        onChangeSamples={setSamples}
        onLoadDocs={(sid, cid) => work('刷新知识文档', () => loadDocs(sid, cid))}
        sources={sources}
        source={source}
        collections={collections}
        collection={collection}
        onSelectSource={id => work('读取知识库列表', () => selectSource(id))}
        onSelectCollection={selectCollection}
        market={market}
        api={api}
        onOpenMarket={sub => { setProject(null); setSourceSub(sub || 'mcp'); setPage('sources') }}
        onUploadRequirement={upload}
        terms={terms}
        onChangeTerms={setTerms}
        busy={busy}
        agentReady={agentReady}
        mode={mode}
        localScenario={localScenario}
        abstractSchema={abstractSchema}
        currentInstance={currentInstance}
        currentGraph={currentGraph}
        instanceError={instanceError}
        useScenarioInstances={useScenarioInstances}
        onBindInstances={(sourceId, collectionId) => work('验证 WeKnora 文档与切片', async () => {
          const updated = await api(`/projects/${project.id}/instance-binding`, { sourceId, collectionId, version: project.version })
          setInstance(null)
          setInstanceGraph(null)
          setInstanceError('')
          installProject(updated)
        })}
        onStartInstances={startInstances}
        onViewInstances={viewInstances}
        onAction={action}
        onAdvanceAndSemantic={advanceAndSemantic}
        onExportSchema={exportSchema}
        onCreateReviewDraft={createReviewDraft}
        onBack={() => navigate('model')}
        onOpenInfo={() => setModal('info')}
        onOpenDict={sub => { setDictSub(sub || 'synonyms'); setPage('dict') }}
        onGoToApps={rid => { setPage('apps'); chooseApp(null); pickRelease(rid) }}
        onDownloadJson={downloadJson}
        qualityFocus={qualityFocus}
        onLocateQuality={locateQuality}
        editingDraft={editing}
        onToggleEditingDraft={() => setEditing(v => !v)}
        draftText={draftText}
        onChangeDraftText={setDraftText}
        onSaveRawDraft={() => {
          try { void action('edit', '保存新修订', { draft: JSON.parse(draftText) }) } catch { setError('草稿 JSON 格式无效') }
        }}
        renderReviewChat={() => <ReviewChat key={project.id} project={project} visible={chatOpen} disabled={!!busy || !agentReady}
          onToggle={() => setChatOpen(v => !v)} run={work} onApply={value => { installProject(value); setChatOpen(true) }}/>}
        renderAgentPreview={kind => <AgentPreview run={project.agentRuns?.[kind]} kind={kind} project={project}
          output={kind === 'generate' ? project.agentRuns?.generate?.schemaOutput : kind === 'semantic' ? (project.terms && { terms: project.terms }) : (project.issues && { issues: project.issues })}/>}
        renderQualityFinding={(item, i) => <QualityFinding item={item} project={project} key={item.id || i}
          disabled={!!busy} onLocate={() => locateQuality(item)}
          onResolve={project.stage === 3 ? (decision => action('resolve-quality', decision === 'applied' ? '校验并采纳修正' : '记录忽略', { issueId: item.id, decision })) : undefined}/>}
        renderExpertSnapshot={() => <ExpertSnapshot project={project}/>}
        renderEditDiff={changes => <EditDiff changes={changes}/>}
        renderDocumentList={() => <DocumentList docs={docs} samples={samples} onChange={setSamples}/>}
        renderSourceDetails={ids => <SourceDetails ids={ids} chunks={project.chunks}/>}
      />}

      {page === 'dict' && <SemanticDictionary
        sub={dictSub}
        dictionary={dictionary}
        busy={busy}
        onCreate={createDictEntry}
        onUpdate={updateDictEntry}
        onDelete={deleteDictEntry}
        onPromote={promoteDomainConcept}
        onAdopt={adoptProjectSynonym}
        onOpenProject={openProject}
        onExport={() => downloadJson(dictionary, '本体智能平台-企业标准资产')}
        createSignal={dictCreateSignal}
      />}

      {page === 'apps' && appView === 'manage' && <Page>
        <AppManageGrid
          apps={apps}
          releases={releases}
          busy={busy}
          onOpenApp={chooseApp}
          onInspectOntology={pid => openProject(pid, 6)}
        />
      </Page>}

      {page === 'apps' && appView === 'build' && <AppBuilderStudio
        app={app}
        appName={appName}
        onChangeAppName={setAppName}
        releases={releases}
        releaseId={releaseId}
        onPickRelease={pickRelease}
        appActions={appActions}
        onChangeAppActions={setAppActions}
        useGlobalDictionary={useGlobalDictionary}
        onChangeUseGlobalDictionary={setUseGlobalDictionary}
        kbBindings={appKbBindings}
        onChangeKbBindings={setAppKbBindings}
        executionMode={appExecutionMode}
        onChangeExecutionMode={setAppExecutionMode}
        market={market}
        dictionary={dictionary}
        globalSynonymCount={globalSynonymCount}
        onSaveApp={saveApp}
        onInspectOntology={pid => openProject(pid, 6)}
        onOpenUnifiedSemantics={() => { setPage('dict'); setDictSub('terms') }}
        question={question}
        previous={previous}
        onChangeQuestion={text => { setQuestion(text); setPrevious('') }}
        onResetPrompt={() => {
          setPrevious('')
          setQuestion(defaultPromptForRelease(selectedRelease))
          setAnswer(null)
          setTraceIndex(0)
        }}
        onAsk={ask}
        answer={answer}
        traceIndex={traceIndex}
        onTrace={setTraceIndex}
        onExecute={executeAppActions}
        busy={busy}
        agentReady={agentReady}
        isScenarioRelease={isMbankRelease}
        renderDocRunOutput={() => <RunOutput answer={answer} traceIndex={traceIndex} onTrace={setTraceIndex} onOption={option => setQuestion(option + '主卡')}/>}
      />}

      {modal && <Modal title={{ connect: '新增知识库连接', model: '新建本体', info: '基础信息' }[modal]} busy={!!busy} onClose={() => { if (!busy) { setModal(''); setError('') } }}>
        {modal === 'connect' && <form onSubmit={connect}><div className="modal-body">
          <Field label="连接名称"><input className="input" name="name" defaultValue="本机 WeKnora" required/></Field>
          <Field label="数据源类型"><input className="input" value="WeKnora" readOnly/></Field>
          <Field label="后端地址"><input className="input mono" name="url" defaultValue={import.meta.env.VITE_WEKNORA_DEFAULT_URL || 'http://127.0.0.1:8080'} required/></Field>
          <Field label="WeKnora API Key"><input className="input" type="password" name="apiKey" autoComplete="off" placeholder="留空使用服务端凭证"/></Field>
          {error && <p className="feedback-error" role="alert">{error}</p>}
        </div><div className="modal-foot"><Button disabled={!!busy} onClick={() => { setModal(''); setError('') }}>取消</Button><Button brand type="submit" disabled={!!busy}>测试并保存连接</Button></div></form>}
        {modal === 'model' && <form onSubmit={event => {
          event.preventDefault()
          void createProject(
            newOntologyName.trim(),
            modelCreateMode === 'template' ? selectedTemplateId : '',
            newOntologyBackground.trim(),
            newOntologyDomains,
            newOntologyLayers
          )
        }}>
          <div className="modal-body">
            <div className="seg">
              <button type="button" className={`seg-btn ${modelCreateMode === 'template' ? 'active' : ''}`} onClick={() => setModelCreateMode('template')}>空白 / 业务场景模板</button>
              <button type="button" className={`seg-btn ${modelCreateMode === 'weknora' ? 'active' : ''}`} onClick={() => setModelCreateMode('weknora')}>WeKnora 知识库构建</button>
            </div>
            {modelCreateMode === 'template' && <Field label="选择业务场景模板（可选，可为空）">
              <select className="select" value={selectedTemplateId} onChange={e => handleTemplateChange(e.target.value)} disabled={!!busy}>
                <option value="">— 不使用模板（空白自定义本体） —</option>
                <option value="mbank-intent-benefits">📱 手机银行一句话办事（复合意图 + 权益最优求解）</option>
                <option value="retail-credit-risk">🏦 零贷信审智能体（红线拦截 + 反事实信审 + L0~L2 签批）</option>
                <option value="corp-supply-chain">⚡ 产业储能链拓客（多跳担保穿透 + 反向保理拓客）</option>
                <option value="credit-card-fee">💳 信用卡年费与减免智能顾问（条款溯源问答）</option>
              </select>
            </Field>}
            <Field label="本体名称">
              <input className="input" name="name" value={newOntologyName}
                onChange={e => setNewOntologyName(e.target.value)}
                placeholder="例如：对公授信审批本体、私行客户权益本体" required disabled={!!busy}/>
            </Field>
            <div className="field">
              <div className="between">
                <span className="muted-sm">所属领域（可多选，银行业十大领域）</span>
                <span className="muted-sm">已选 {newOntologyDomains.length} 项</span>
              </div>
              <div className="domain-multi-grid">
                {BANK_DOMAINS.map(dom => {
                  const checked = newOntologyDomains.includes(dom)
                  return <button key={dom} type="button" disabled={!!busy}
                    className={`domain-pill ${checked ? 'selected' : ''}`}
                    onClick={() => toggleOntologyDomain(dom)}>
                    <span>{checked ? '✓ ' : ''}{dom}</span>
                  </button>
                })}
              </div>
            </div>
            <div className="field">
              <span className="muted-sm">建模层级范围（按需勾选，业务/数据层均可不选）</span>
              <div className="layer-scope-grid">
                <label className="layer-scope-card checked locked">
                  <input type="checkbox" checked readOnly disabled/>
                  <div><strong>领域本体（必选）</strong><small className="muted-sm">事实对象 / 规则 / 词典</small></div>
                </label>
                <label className={`layer-scope-card ${newOntologyLayers.business ? 'checked' : ''}`}>
                  <input type="checkbox" checked={newOntologyLayers.business} disabled={!!busy}
                    onChange={e => setNewOntologyLayers(prev => ({ ...prev, business: e.target.checked }))}/>
                  <div><strong>业务本体（可选）</strong><small className="muted-sm">场景 / 意图 / 动作守卫</small></div>
                </label>
                <label className={`layer-scope-card ${newOntologyLayers.data ? 'checked' : ''}`}>
                  <input type="checkbox" checked={newOntologyLayers.data} disabled={!!busy}
                    onChange={e => setNewOntologyLayers(prev => ({ ...prev, data: e.target.checked }))}/>
                  <div><strong>数据本体（可选）</strong><small className="muted-sm">台账 / 实时接口 / 脱敏</small></div>
                </label>
              </div>
            </div>
            <Field label="背景简介 / 业务需求描述">
              <textarea className="textarea" rows="3" value={newOntologyBackground}
                onChange={e => setNewOntologyBackground(e.target.value)}
                placeholder="简述业务背景、核心对象与关键规则；创建后在第 1 步可直接按此描述一键自动生成本体草稿" disabled={!!busy}/>
            </Field>
            {modelCreateMode === 'template' ? <p className="muted-sm">
              {selectedTemplateId
                ? '已选模板将按所选层级自动初始化本体初稿，创建后可直接进入工作台精修与全景预览。'
                : '留空模板将创建按需自定义工作台，在第 1 步可按需求描述（及可选挂载知识库）一键自动生成本体草稿。'}
            </p> : <>
              <Field label="知识库连接"><select className="select" value={source} disabled={!!busy} onChange={event => {
                const id = event.target.value; void work('读取知识库列表', () => selectSource(id))
              }}><option value="">选择连接</option>{sources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
              <LibrarySelect collections={collections} value={collection} onChange={selectCollection} disabled={!source || !!busy}/>
              {!sources.length && <Button onClick={() => { setModal('connect'); setError('') }}>新增 WeKnora 连接</Button>}
            </>}
            {error && <p className="feedback-error" role="alert">{error}</p>}
          </div><div className="modal-foot"><Button disabled={!!busy} onClick={() => { setModal(''); setError('') }}>取消</Button>
            <Button brand type="submit" disabled={!newOntologyName.trim() || (modelCreateMode === 'weknora' && !collection) || !!busy}>创建本体</Button></div>
        </form>}
        {modal === 'info' && project && <div className="modal-body">
          <Field label="项目标识"><input className="input mono" readOnly value={project.id}/></Field>
          <Field label="所属领域">
            <div className="row wrap">{project.domains?.length ? project.domains.map(d => <Chip key={d} tone="violet">{d}</Chip>) : <span className="muted-sm">未设置</span>}</div>
          </Field>
          {project.background && <Field label="背景简介"><textarea className="textarea" rows="3" readOnly value={project.background}/></Field>}
          <Field label="知识库 / 来源"><input className="input" readOnly value={project.collectionName}/></Field>
          <Field label="当前修订"><input className="input mono" readOnly value={project.revision}/></Field>
        </div>}
      </Modal>}
    </main>
  </div>
}

function Icon({ name, size = 'sm' }) {
  return <span className={`svg-icon ${size}`} aria-hidden="true">
    <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: icons[name] || '' }}/>
  </span>
}

function Button({ icon, brand, size, tone, children, type = 'button', ...props }) {
  return <button type={type} className={['btn', size && 'btn-' + size, brand && 'btn-brand', tone && 'btn-' + tone].filter(Boolean).join(' ')} {...props}>
    {icon && <Icon name={icon}/>}{children}
  </button>
}

function Chip({ tone = 'gray', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

function Field({ label, children }) {
  return <label className="field"><span className="muted-sm">{label}</span>{children}</label>
}

function Page({ children }) {
  return <div className="page-scroll"><div className="container">{children}</div></div>
}

function Card({ title, action, className = '', children }) {
  return <section className={`card ${className}`}>
    <div className="card-head"><h2 className="card-title">{title}</h2>{action}</div>{children}
  </section>
}

function Table({ headers, empty, children }) {
  return <div className="table-scroll"><table className="tbl">
    <thead><tr>{headers.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{children?.length ? children : <tr><td colSpan={headers.length} className="muted">{empty}</td></tr>}</tbody>
  </table></div>
}

function Modal({ title, busy, onClose, children }) {
  const dialog = useRef(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog className="modal-box" aria-labelledby="modal-title" ref={dialog} onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <div className="modal-head"><strong id="modal-title">{title}</strong><Button icon="close" size="sm" tone="ghost" aria-label="关闭" disabled={busy} onClick={onClose}/></div>
    {children}
  </dialog>
}

function LibrarySelect({ collections, value, onChange, disabled }) {
  return <Field label="使用的知识空间"><select className="select" value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
    <option value="">选择知识库</option>{collections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
  </select></Field>
}

function DocumentList({ docs, samples, onChange }) {
  if (samples) return <div className="sample-list form-stack tight">
    {docs.length ? docs.map(item => <label key={item.id} className={`check-card ${samples.includes(item.id) ? 'checked' : ''}`}>
      <input type="checkbox" checked={samples.includes(item.id)} disabled={item.status !== 'completed'} onChange={event =>
        onChange(event.target.checked ? [...samples, item.id] : samples.filter(id => id !== item.id))}/>
      <span>{item.title}</span><Chip tone={item.status === 'completed' ? 'brand' : 'gray'}>{item.status === 'completed' ? '已解析' : item.status}</Chip>
    </label>) : <p className="muted">暂无文档。上传并完成解析后刷新。</p>}
  </div>
  return <Table headers={['文档名称', '解析状态']} empty="暂无文档。上传并完成解析后刷新。">{docs.map(item =>
    <tr key={item.id}><td>{item.title}</td><td><Chip tone={item.status === 'completed' ? 'brand' : 'gray'}>{item.status === 'completed' ? '已解析' : item.status}</Chip></td></tr>
  )}</Table>
}

const termKinds = { alias: '同义词', related: '近义词', ambiguous: '歧义词', term: '标准术语' }

function countRules(project) {
  return (project.draft?.cards?.length || 0) + (project.draft?.rules?.length || 0)
}

function ExpertSnapshot({ project }) {
  const entities = project.draft?.entities || []
  const relations = project.draft?.relations || []
  const terms = project.confirmedTerms || []
  const type = id => entities.find(row => row.id === id)?.name || id
  return <div className="form-stack">
    <details className="block" open><summary><strong>实体（{entities.length}）</strong></summary>
      <Table headers={['实体名称', '英文标识', '主键', '属性字段', '依据']} empty="暂无实体">
        {entities.map(item => <tr key={item.id}><td>{item.name}</td><td>{item.code}</td><td>{item.primaryKey}</td>
          <td>{item.properties.join('、')}</td><td><SourceDetails ids={item.sourceChunkIds} chunks={project.chunks}/></td></tr>)}
      </Table>
    </details>
    <details className="block" open><summary><strong>关系（{relations.length}）</strong></summary>
      <Table headers={['源实体', '关系', '目标实体', '基数', '属性字段', '依据']} empty="暂无关系">
        {relations.map(item => <tr key={item.id}><td>{type(item.sourceId)}</td><td>{item.name} · {item.code}</td>
          <td>{type(item.targetId)}</td><td>{item.cardinality}</td><td>{item.properties.join('、')}</td>
          <td><SourceDetails ids={item.sourceChunkIds} chunks={project.chunks}/></td></tr>)}
      </Table>
    </details>
    <details className="block" open><summary><strong>统一语义（{terms.length} 条已确认）</strong></summary>
      <Table headers={['术语', '类型', '标准概念或消歧目标', '说明和依据']} empty="暂无已确认术语">
        {terms.map(item => <tr key={item.term}><td>{item.term}</td><td>{termKinds[item.kind] || item.kind}</td><td>{item.targets.join('、')}</td>
          <td>{item.context}<SourceDetails ids={item.sourceChunkIds} chunks={project.chunks}/></td></tr>)}
      </Table>
    </details>
    <details className="block" open><summary><strong>规则（{countRules(project)}）</strong></summary>
      <EvidenceList project={project}/>
    </details>
    {(project.draft?.intents?.length > 0 || project.draft?.actionContracts?.length > 0) && <details className="block" open>
      <summary><strong>业务意图（{project.draft?.intents?.length || 0}）与动作契约（{project.draft?.actionContracts?.length || 0}）</strong></summary>
      <Table headers={['动作名称', '编码', '风险级别', 'Harness 守卫']} empty="暂无动作契约">
        {(project.draft?.actionContracts || []).map(c => <tr key={c.actionId}>
          <td>{c.displayName}</td><td className="mono">{c.actionId}</td><td>{c.riskLevel}</td>
          <td>{(c.harnessPreHooks || []).join('、')}</td>
        </tr>)}
      </Table>
    </details>}
  </div>
}

const changeSections = { ...qualitySections, terms: '统一语义', rules: '业务规则', workflow: '复检流程' }
const changeActions = { add: '新增', update: '修改', delete: '删除', check: '运行质检', adopt_issue: '采纳问题建议',
  ignore_issue: '忽略质检问题', submit: '提交专家复检', approve: '批准修订', return: '退回修订' }

function EditDiff({ changes }) {
  const value = item => item == null ? '空' : typeof item === 'string' ? item : JSON.stringify(item)
  return changes?.map((change, index) => {
    if (change.section === 'workflow') return <div className="block" key={`workflow-${index}`}>
      <strong>{changeActions[change.operation]}{change.summary && ` · ${change.summary}`}</strong>
      {change.changes?.reviewer && <p>审核人 · {change.changes.reviewer}</p>}
      {change.changes?.note && <p>审核意见 · {change.changes.note}</p>}
      {change.qualityProposal && <ul className="quality-changes">{change.qualityProposal.changes.map(field => <li key={field.field}>
        {field.field} · {value(field.before)} → {value(field.after)}
      </li>)}</ul>}
    </div>
    const before = change.before || {}, after = change.after || change.changes || {}
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => value(before[key]) !== value(after[key]))
    return <div className="block" key={`${change.section}-${index}`}>
      <strong>{changeSections[change.section]} · {changeActions[change.operation]} {change.identifier}</strong>
      {fields.length > 0 && <ul className="quality-changes">{fields.map(key => <li key={key}>{key} · {value(before[key])} → {value(after[key])}</li>)}</ul>}
    </div>
  })
}

function ReviewChat({ project, visible, disabled, onToggle, run, onApply }) {
  const [message, setMessage] = useState('')
  const [history, setHistory] = useState([])
  const [proposal, setProposal] = useState(null)

  function send(event) {
    event.preventDefault()
    const text = message.trim()
    if (!text) return
    void run('本体复检助手正在处理', async () => {
      const reply = await api(`/projects/${project.id}/review-chat`, { version: project.version, message: text, history })
      setHistory(rows => [...rows, { role: 'user', text }, { role: 'assistant', text: [reply.answer, reply.proposalError].filter(Boolean).join('\n') }])
      setProposal(reply.proposal || null)
      setMessage('')
    })
  }

  function apply() {
    return run('正在校验并应用提案', async () => {
      const result = await api(`/projects/${project.id}/apply-expert-proposal`, { version: project.version, proposalId: proposal.id })
      setHistory(rows => [...rows, { role: 'assistant', text: `已执行所选操作。当前为修订 ${result.revision} · ${steps[result.stage - 1]}。` }])
      setProposal(null)
      onApply(result)
    })
  }

  return <Card title="本体调试 · 专家对话" action={<Button size="sm" onClick={onToggle}>{visible ? '收起对话' : '打开对话调试'}</Button>}>
    {visible && <div className="card-body form-stack">
      <p className="muted-sm">查询当前质检和复检内容，或提出实体、关系、术语和规则的修改。对话提案提交后会由当前修订的流程校验。</p>
      {history.length > 0 && <div className="review-chat-log form-stack" aria-label="复检对话记录" role="log">
        {history.map((row, index) => <div key={index} className={`block review-message ${row.role}`}>
          <strong>{row.role === 'user' ? '专家' : '本体复检助手'}</strong><p>{row.text}</p>
        </div>)}
      </div>}
      {proposal && <div className="block form-stack" aria-label="待确认变更">
        <strong>待确认提案 · 修订 {proposal.revision}</strong><EditDiff changes={proposal.changes}/>
        {proposal.changes?.some(change => change.section !== 'workflow') && <p className="muted-sm">采纳后保存新修订，并返回质检。</p>}
        <div className="row"><Button brand disabled={disabled || proposal.projectVersion !== project.version} onClick={apply}>确认应用</Button>
          <Button disabled={disabled} onClick={() => setProposal(null)}>取消提案</Button></div>
        {proposal.projectVersion !== project.version && <p className="muted-sm">当前流程已更新，请重新提出变更。</p>}
      </div>}
      <form onSubmit={send} className="form-stack tight">
        <textarea className="textarea" rows="3" aria-label="向复检助手提问" value={message} onChange={event => setMessage(event.target.value)}
          placeholder="例如：查看当前待处理问题，或把「通用积分计划」改名为「积分计划」" maxLength={4000}/>
        <div><Button brand type="submit" disabled={disabled || !message.trim()}>发送</Button></div>
      </form>
    </div>}
  </Card>
}

function EvidenceList({ project }) {
  if (!countRules(project)) return <p className="muted">暂无规则</p>
  return <div className="form-stack tight">{project.draft.cards?.map(item => <details className="block" key={`card-${item.id}`}>
    <summary><Chip tone="blue">{item.anchor}</Chip> <strong>{item.name}</strong></summary>
    <p>{item.standardFee != null ? `标准年费 ${item.standardFee} 元/年（未区分卡角色）` :
      `主卡 ${item.primaryFee == null ? '未列明' : `${item.primaryFee} 元/年`} · 附属卡 ${item.supplementaryFee == null ? '未列明' : `${item.supplementaryFee} 元/年`}`}</p>
    <p>{item.nextYearSwipes == null ? '资料未列次数减免条件' : `刷满 ${item.nextYearSwipes} 次免次年年费`}</p>
    <div className="quote-box">{project.chunks?.find(chunk => chunk.id === item.chunkId)?.text}</div>
  </details>)}{project.draft.rules?.map(item => <details className="block" key={`rule-${item.id}`}>
    <summary><Chip tone="blue">{item.id}</Chip> <strong>{item.name}</strong></summary>
    <p>适用范围 · {item.scope}</p><p>触发条件 · {item.condition}</p><p>处理结果 · {item.outcome}</p>
    <SourceDetails ids={item.sourceChunkIds} chunks={project.chunks}/>
  </details>)}</div>
}

function SourceDetails({ ids, chunks, label = '查看依据' }) {
  const visible = new Set(ids)
  const sources = chunks?.filter(chunk => visible.has(chunk.id)) || []
  return sources.length > 0 && <details className="source-details"><summary>{label} ({sources.length})</summary>
    {sources.map(chunk => <div key={chunk.id}>
      <div className="muted-sm">{chunk.title || chunk.id}</div><div className="quote-box">{chunk.text}</div>
    </div>)}
  </details>
}

function qualityLocation(item, draft) {
  if (item.proposal) return item.proposal
  for (const section of Object.keys(qualitySections)) {
    const row = draft?.[section]?.find(value => (section === 'entities' && item.instanceTypeLabel === value.name)
      || (value.code && item.target.includes(value.code)) || (value.id && item.target.includes(value.id)))
    if (row) return { section, rowId: row.id, rowName: row.name }
  }
  return null
}

function QualityFinding({ item, project, disabled, onLocate, onResolve }) {
  const location = qualityLocation(item, project.draft)
  const status = { pending: '待处理', applied: '已采纳', ignored: '已忽略' }[item.status]
  const displayValue = value => value == null ? '空' : Array.isArray(value) ? value.join('、') || '无' : String(value)
  return <article className="issue-row form-stack tight">
    <div className="row wrap"><Chip tone="orange">{item.level === 'blocker' ? '阻断' : '提醒'}</Chip><strong>{item.target}</strong>
      {status && <Chip tone={item.status === 'applied' ? 'brand' : 'gray'}>{status}</Chip>}</div>
    <p>{item.message}</p>
    <div><strong>修正建议</strong><p>{item.suggestion || '核对下方原文，再到当前本体草稿修改相关定义或规则。'}</p></div>
    <p className="muted-sm">修改位置 · {location ? `${qualitySections[location.section]} / ${location.rowName}` : '当前本体草稿'}</p>
    {item.proposal && <ul className="quality-changes">{item.proposal.changes.map(change => <li key={change.field}>
      <strong>{change.field}</strong> · {displayValue(change.before)} → {displayValue(change.after)}
    </li>)}</ul>}
    <SourceDetails ids={item.sourceChunkIds} chunks={project.chunks}/>
    {item.status === 'pending' && onResolve && <div className="row wrap">
      <Button type="button" size="sm" brand disabled={disabled || !item.proposal} onClick={() => onResolve('applied')}>一键采纳</Button>
      <Button type="button" size="sm" disabled={disabled} onClick={() => onResolve('ignored')}>忽略</Button>
      <Button type="button" size="sm" disabled={disabled} onClick={onLocate}>前往修正</Button>
      {!item.proposal && <span className="muted-sm">需要人工核对或编辑</span>}
    </div>}
  </article>
}

function AgentPreview({ run, kind, project, output }) {
  if (!run) return output ? <p className="muted-sm">此结果生成于预览功能上线前。重新运行后可查看执行记录。</p> : null
  const generation = project.generationTrace
  const actions = {
    generate: [`读取需求书与 ${run.reviewedChunkCount} 个切片，分 ${run.batches} 批提取候选。`,
      '合并同义类型，归纳属性字段与类型关系，校验关系端点、主键及来源。',
      `产出 ${output?.vertex?.length || 0} 个实体类型、${output?.edge?.length || 0} 条关系类型。`],
    semantic: [`对照当前 schema、问答样本规则与 ${run.reviewedChunkCount} 个来源摘录。`,
      `识别别名、标准术语及有歧义的指称，输出 ${output?.terms?.length || 0} 条候选。`],
    check: [`按 ${run.batches} 批核对 ${run.reviewedChunkCount} 个切片。`,
      '检查类型抽象、适用范围、遗漏条件和证据，并标出阻断项或待核实项。',
      `输出 ${output?.issues?.filter(item => item.level === 'blocker').length || 0} 条阻断、${output?.issues?.filter(item => item.level === 'warning').length || 0} 条提醒。`],
  }
  return <section className="block form-stack agent-preview">
    <div className="between row wrap"><strong>智能体执行摘要</strong><Chip tone="blue">{run.mode}</Chip></div>
    <div className="muted-sm">{run.role} · {run.model} · 修订 {run.revision} · {run.calls} 次调用 · {new Date(run.finishedAt).toLocaleString('zh-CN')}</div>
    <ol>{actions[kind].map(action => <li key={action}>{action}</li>)}</ol>
    {kind === 'generate' && <>
      {run.abstractions?.length > 0 && <details open><summary>类型归并依据</summary>
        <ul>{run.abstractions.map((item, index) => <li key={`${item.typeCode}-${index}`}><strong>{output?.vertex?.find(type => type.code === item.typeCode)?.label || item.typeCode}</strong> · {item.summary}</li>)}</ul>
      </details>}
      {generation?.documents?.length > 0 && <details><summary>输入文档 ({generation.documentCount})</summary>
        <ul>{generation.documents.map(doc => <li key={doc.id}>{doc.title} · {doc.chunkCount} 个切片</li>)}</ul>
        <SourceDetails ids={project.chunks?.map(chunk => chunk.id)} chunks={project.chunks} label="查看样本切片"/>
      </details>}
    </>}
    {output && <details><summary>查看结构化输出 JSON</summary><pre className="code-pre">{JSON.stringify(output, null, 2)}</pre></details>}
  </section>
}

function RunOutput({ answer, traceIndex, onTrace, onOption }) {
  const nodes = [
    ['识别问题', '产品问答', answer?.question],
    ['确认卡种', answer?.decision === 'clarify' ? '待补充' : '领域语义', answer?.product || answer?.options?.join('、')],
    ['回读依据', 'WeKnora', answer?.evidence?.text],
    ['校验规则', '领域本体', answer?.ruleId && JSON.stringify({ rule: answer.ruleId, decision: answer.decision, swipes: answer.swipes, threshold: answer.threshold }, null, 2)],
    ['返回结果', '问答', answer?.answer],
  ]
  const [title, , trace] = nodes[traceIndex]
  return <>
    <div className="dag-rail">{nodes.map(([label, engine, detail], i) => <button type="button" key={label} onClick={() => onTrace(i)}
      className={`dag-card ${traceIndex === i ? 'selected' : ''} ${detail ? 'st-ok' : 'st-idle'}`}>
      <strong>{i + 1}. {label}</strong><span className="muted-sm">{engine}</span>
    </button>)}</div>
    <div className="grid-2"><Card title="运行结果">
      <div className="card-body form-stack">{answer ? <>
        <p>{answer.answer}</p>
        {answer.options && <div className="row wrap">{answer.options.map(option => <Button key={option} size="sm" onClick={() => onOption(option)}>{option}</Button>)}</div>}
        {answer.ruleId && <div className="row wrap"><Chip tone="blue">{answer.ruleId}</Chip><Chip tone="brand">{answer.releaseLabel}</Chip></div>}
        {(answer.citations || (answer.evidence ? [answer.evidence] : [])).map(item => <details key={item.id}><summary>查看 WeKnora 原文 {item.title}</summary><div className="quote-box">{item.text}</div></details>)}
      </> : <p className="muted">点击「调试」查看问答结果。</p>}</div>
    </Card><Card title={`执行报文 · ${title}`}><div className="card-body"><pre className="code-pre">{trace || '暂无报文'}</pre></div></Card></div>
  </>
}

createRoot(document.getElementById('root')).render(<App />)
