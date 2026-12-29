// Shared Rule Ontology Taxonomy & Source Provenance metadata

export const RULE_CATEGORIES = [
  { id: 'definitional', label: '定义性规则', short: '定义性', tone: 'violet', icon: '📐', desc: '指标口径、派生计算公式与结构定义（如 DTI / LTV / 连三累六）' },
  { id: 'constraint', label: '准入红线', short: '准入红线', tone: 'red', icon: '🚧', desc: '合规硬门槛、一票否决与强制准入限制（如年龄+期限≤70）' },
  { id: 'derivation', label: '推理传导', short: '推理传导', tone: 'blue', icon: '🔀', desc: '条件分支、隐式风控排查、多跳担保传导与反事实建议推导' },
  { id: 'conflict', label: '冲突与叠加', short: '冲突/叠加', tone: 'orange', icon: '⚖️', desc: '权益可叠加、跨卡互斥冲突求解与规则例外覆盖' },
  { id: 'action_guard', label: '动作守卫', short: '动作守卫', tone: 'brand', icon: '🛡️', desc: '执行前风控 Pre-Hook、L2/L3 验签、双录核验与撞单拦截' },
]

export const RULE_CATEGORY_MAP = Object.fromEntries(RULE_CATEGORIES.map(c => [c.id, c]))

export const RULE_SOURCES = [
  { id: 'requirement_doc', label: '业务需求书', short: '业务需求书', tone: 'blue', icon: '📄', desc: '来源于首页文字描述、上传需求文档或阶段 1 需求书' },
  { id: 'knowledge_base', label: '知识库抽取', short: '知识库抽取', tone: 'brand', icon: '📚', desc: '从知识工程领域制度库或 WeKnora 知识库抽取的领域规则' },
  { id: 'ea_standard', label: 'EA 通用规则', short: 'EA 通用规则', tone: 'indigo', icon: '🏛️', desc: '引用自全行统一语义「通用规则库」的企业架构标准规则' },
]

export const RULE_SOURCE_MAP = Object.fromEntries(RULE_SOURCES.map(s => [s.id, s]))

export function inferRuleCategory(item) {
  if (!item) return 'constraint'
  if (item.ruleCategory && RULE_CATEGORY_MAP[item.ruleCategory]) return item.ruleCategory
  if (item.ruleKind === 'definitional') return 'definitional'
  const hay = `${item.id || ''} ${item.axiomId || ''} ${item.ruleId || ''} ${item.name || ''} ${item.scope || ''} ${item.condition || ''} ${item.expression || ''} ${item.outcome || ''} ${item.summary || ''} ${item.description || ''}`.toLowerCase()
  if (/互斥|叠加|mutex|stackable|冲突图|最大权重独立集|择优/.test(hay)) return 'conflict'
  if (/验签|鉴权|pre-hook|prehook|session|原生页|撞单|双人复核|双录|守卫|脱敏/.test(hay)) return 'action_guard'
  if (/dti|ltv|定义|公式|口径|测算|计算|连三累六|附属卡/.test(hay)) return 'definitional'
  if (/传导|2\s*跳|分支|隐式|预警|提醒|分级|反事实|推导|缺口/.test(hay)) return 'derivation'
  return 'constraint'
}

export function getRuleCategoryMeta(item) {
  return RULE_CATEGORY_MAP[inferRuleCategory(item)] || RULE_CATEGORY_MAP.constraint
}

export function inferRuleSource(item) {
  if (!item) return 'requirement_doc'
  if (item.ruleSource && RULE_SOURCE_MAP[item.ruleSource]) return item.ruleSource
  if (item.sourceKbId || item.sourceKbName || (item.id || '').startsWith('KB_')) return 'knowledge_base'
  if (item.eaId || item.eaSourceId || (item.id || '').startsWith('EA_') || (item.id || '').startsWith('EA-') || (item.ruleId || '').startsWith('DR_') || (item.ruleId || '').startsWith('BR_')) {
    return 'ea_standard'
  }
  if (item.sourceDoc) return 'requirement_doc'
  const hay = `${item.id || ''} ${item.axiomId || ''} ${item.name || ''} ${item.scope || ''}`.toLowerCase()
  if (/外规|监管|年费|适当性|征信|保理|盗刷险|双活动/.test(hay)) return 'knowledge_base'
  return 'requirement_doc'
}

export function getRuleSourceMeta(item) {
  return RULE_SOURCE_MAP[inferRuleSource(item)] || RULE_SOURCE_MAP.requirement_doc
}
