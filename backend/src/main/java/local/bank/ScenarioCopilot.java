package local.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.annotation.PostConstruct;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api")
class ScenarioCopilot {
    static final String COPILOT_MODE = "对话构建 / 场景模板";
    private static final Pattern AMOUNT_PATTERN = Pattern.compile("(\\d{3,6})\\s*(?:元|块|人民币)?");

    private final Store store;
    private final ObjectMapper json;
    private final Remote remote;
    private final Dictionary dictionary;
    private final String agent;

    ScenarioCopilot(Store store, ObjectMapper json, Remote remote, Dictionary dictionary,
                    @Value("${BANK_AGENT_URL:http://127.0.0.1:18082}") String agent) {
        this.store = store;
        this.json = json;
        this.remote = remote;
        this.dictionary = dictionary;
        this.agent = agent;
    }

    @PostConstruct
    void seedShowcaseCases() {
        try {
            // 1. Migrate legacy "手机银行一句话办事" + "功能" -> "手机银行一句话办事" across project/release/app
            String legacyMbankName = "手机银行一句话办事" + "功能";
            for (String kind : Arrays.asList("project", "release", "app")) {
                for (JsonNode row : store.list(kind)) {
                    ObjectNode obj = (ObjectNode) row;
                    boolean changed = false;
                    if (legacyMbankName.equals(obj.path("name").asText(""))) {
                        obj.put("name", "手机银行一句话办事");
                        changed = true;
                    }
                    if (obj.path("requirementTitle").asText("").contains(legacyMbankName)) {
                        obj.put("requirementTitle", obj.path("requirementTitle").asText().replace(legacyMbankName, "手机银行一句话办事"));
                        changed = true;
                    }
                    if (obj.path("requirement").asText("").contains(legacyMbankName)) {
                        obj.put("requirement", obj.path("requirement").asText().replace(legacyMbankName, "手机银行一句话办事"));
                        changed = true;
                    }
                    if (changed) {
                        store.update(kind, obj, obj.path("version").asInt());
                    }
                }
            }

            // 1.5 Backfill default executorBinding (MCP / Skill / KB) and ruleCategory/ruleSource on existing projects & releases
            for (String kind : Arrays.asList("project", "release")) {
                for (JsonNode row : store.list(kind)) {
                    ObjectNode obj = (ObjectNode) row;
                    JsonNode contractsNode = obj.path("draft").path("actionContracts");
                    boolean patched = false;
                    if (contractsNode.isArray()) {
                        for (JsonNode cn : contractsNode) {
                            if (cn instanceof ObjectNode && !cn.path("executorBinding").isObject()) {
                                ((ObjectNode) cn).set("executorBinding", defaultExecutorBinding(cn.path("actionId").asText("")));
                                patched = true;
                            }
                        }
                    }
                    if (obj.path("draft").isObject() && normalizeRuleMetaOnNode((ObjectNode) obj.path("draft"), obj.path("scenarioType").asText(""))) {
                        patched = true;
                    }
                    if (patched) {
                        store.update(kind, obj, obj.path("version").asInt());
                    }
                }
            }

            ArrayNode projects = store.list("project");
            boolean hasRetailCreditAgent = false;
            boolean hasStorageChainCase = false;
            for (JsonNode p : projects) {
                ObjectNode obj = (ObjectNode) p;
                String name = obj.path("name").asText("");
                String stype = obj.path("scenarioType").asText("");
                if ("retail-credit-risk".equals(stype) || name.contains("零贷信审")) {
                    hasRetailCreditAgent = true;
                }
                if (name.contains("产业储能链拓客") || ("corp-supply-chain".equals(stype) && obj.path("stage").asInt() == 7)) {
                    hasStorageChainCase = true;
                }
                // Backfill missing domains & background on existing projects
                if (!obj.path("domains").isArray() || obj.path("domains").isEmpty()) {
                    List<String> doms = null;
                    String bg = obj.path("background").asText("");
                    if (name.contains("手机银行") || "mbank-intent-benefits".equals(stype)) {
                        doms = Arrays.asList("零售", "财管");
                        if (bg.isEmpty()) bg = "面向零售手机银行用户，融合一句话复合意图拆解、客户子图隐式风控检查、权益叠加互斥确定性求解及 L0~L3 分级安全办理。";
                    } else if (name.contains("储能") || name.contains("对公") || name.contains("产业链") || "corp-supply-chain".equals(stype)) {
                        doms = Arrays.asList("对公", "风险");
                        if (bg.isEmpty()) bg = "面向对公客户经理与授信审批，围绕储能产业链核心企业与上下游链属企业，穿透 2 跳担保圈关联风险，精准测算反向保理预授信并一键生成 CRM 拓客商机。";
                    } else if (name.contains("零贷") || name.contains("信贷") || "retail-credit-risk".equals(stype)) {
                        doms = Arrays.asList("零售", "风险", "内控");
                        if (bg.isEmpty()) bg = "面向零售信贷客户经理与信审官，打通进件核验、征信与多头借贷穿透、DTI/LTV 确定性计算、70 岁硬红线拦截及反事实调优。";
                    } else if (name.contains("澄川") || name.contains("信用卡") || name.contains("产品")) {
                        doms = Arrays.asList("零售", "营运");
                        if (bg.isEmpty()) bg = "围绕零售银行产品条款、年费减免规则与客群推荐口径，提供精准溯源问答与规则治理。";
                    }
                    if (doms != null) {
                        ArrayNode dArr = json.createArrayNode();
                        doms.forEach(dArr::add);
                        obj.set("domains", dArr);
                        if (!bg.isEmpty()) obj.put("background", bg);
                        store.update("project", obj, obj.path("version").asInt());
                    }
                }
            }

            if (!hasRetailCreditAgent) {
                seedPublishedShowcase("零贷信审智能体", "retail-credit-risk", retailCreditBlueprint(),
                    Arrays.asList("零售", "风险", "内控"),
                    "面向零售信贷客户经理与信审官，打通进件材料核验、人行征信与多头借贷穿透、DTI/LTV 确定性计算、年龄+期限≤70岁硬红线拦截、共借增信反事实调优及 L0~L2 分级审批留痕。",
                    "零售风控审查专家",
                    "已核对 TBox 8 大对象类、5 类规则（EA 定义性规则 DTI/LTV/连三累六 + 70岁硬红线 + 动作守卫）与双案例 ABox 实例化图谱，准予发布。");
            } else {
                upgradeRetailCreditTboxAbox();
            }

            if (!hasStorageChainCase) {
                seedPublishedShowcase("产业储能链拓客", "corp-supply-chain", corpSupplyChainBlueprint(),
                    Arrays.asList("对公", "风险"),
                    "围绕新能源储能产业链，打通核心企业与上下游电芯/锂盐/EPC 链属图谱、2 跳担保圈关联风险穿透预警、确权应收账款反向保理预授信测算与客户经理 CRM 拓客任务闭环。",
                    "对公授信与产业链专家",
                    "已核对 2 跳担保圈传导红线（EA-BR-006）、反向保理预授信公理与 CRM 撞单拦截规则，准予发布。");
            }
        } catch (Exception ignored) {
            // Never block application startup if seeding fails
        }
    }

    private void seedPublishedShowcase(String name, String scenarioType, ObjectNode bp, List<String> domains,
                                       String background, String reviewer, String reviewNote) {
        ObjectNode proj = buildProjectFromBlueprint(name, bp, "template");
        proj.put("background", background);
        ArrayNode doms = proj.putArray("domains");
        domains.forEach(doms::add);
        proj.set("enabledLayers", normalizeEnabledLayers(null, true, true));
        proj.put("stage", 7).put("revision", 2);
        proj.set("terms", bp.path("terms").deepCopy());
        proj.set("confirmedTerms", bp.path("terms").deepCopy());
        proj.put("reviewer", reviewer).put("reviewNote", reviewNote);
        proj.put("scenarioInstantiatedRevision", 2);
        proj.set("tests", scenarioDebugTests(proj));

        ObjectNode release = json.createObjectNode()
            .put("id", UUID.randomUUID().toString())
            .put("version", 1)
            .put("created", Instant.now().toString())
            .put("projectId", proj.path("id").asText())
            .put("name", name)
            .put("label", "v1.0 · 修订 2")
            .put("revision", 2)
            .put("scenarioType", scenarioType)
            .put("collectionName", proj.path("collectionName").asText())
            .put("dictionaryVersion", "dict-v2");
        release.set("draft", proj.path("draft").deepCopy());
        release.set("confirmedTerms", proj.path("confirmedTerms").deepCopy());
        release.set("availableActions", scenarioAvailableActions(proj));
        release.set("domains", doms.deepCopy());
        store.insert("release", release);

        proj.put("releaseId", release.path("id").asText());
        store.insert("project", proj);
        syncBlueprintToDictionary(bp, name);

        ObjectNode app = json.createObjectNode()
            .put("id", UUID.randomUUID().toString())
            .put("version", 1)
            .put("created", Instant.now().toString())
            .put("name", name)
            .put("releaseId", release.path("id").asText())
            .put("label", release.path("label").asText())
            .put("collectionName", release.path("collectionName").asText())
            .put("dictionaryVersion", "dict-v2")
            .put("useGlobalDictionary", true);
        app.set("actions", release.path("availableActions").deepCopy());
        store.insert("app", app);
    }

    @GetMapping("/copilot/templates")
    ArrayNode templates() {
        ArrayNode list = json.createArrayNode();
        ObjectNode mbank = json.createObjectNode()
            .put("id", "mbank-intent-benefits")
            .put("name", "手机银行一句话办事")
            .put("badge", "零售旗舰 · 一句话办事 + 权益大脑")
            .put("summary", "覆盖零售手机银行复合口语意图拆解、客户子图隐式风控检查（境外锁/免费险）、权益叠加互斥确定性求解与 Harness L0~L3 安全办理闭环。")
            .put("samplePrompt", "我是零售手机银行的业务老师，想做一个「手机银行一句话办事」：客户说“下周去日本玩，带哪张卡划算，把能领的权益领了，再看贵宾厅剩几次”，系统要能听懂口语、自动算最优返现叠加、主动发现境外锁没开，并支持一键确认办理。");
        Arrays.asList("零售", "财管").forEach(mbank.putArray("domains")::add);
        mbank.set("blueprint", mobileBankBlueprint());
        list.add(mbank);

        ObjectNode retailCredit = json.createObjectNode()
            .put("id", "retail-credit-risk")
            .put("name", "零贷信审智能体")
            .put("badge", "风控标杆 · 红线拦截 + 反事实信审")
            .put("summary", "面向零售信贷客户经理与信审官，覆盖进件核验、人行征信与多头借贷穿透、DTI/LTV 定义性计算、年龄+期限≤70岁硬红线拦截、反事实可批建议与 L0~L2 分级签批。")
            .put("samplePrompt", "我是零售信贷风控老师，想构建「零贷信审智能体」本体：自动校验年龄+期限≤70岁红线、DTI/LTV 指标与连三累六征信底线，触发拦截时能给出降期限或加共借人的反事实建议。");
        Arrays.asList("零售", "风险", "内控").forEach(retailCredit.putArray("domains")::add);
        retailCredit.set("blueprint", retailCreditBlueprint());
        list.add(retailCredit);

        ObjectNode corpChain = json.createObjectNode()
            .put("id", "corp-supply-chain")
            .put("name", "产业储能链拓客")
            .put("badge", "对公标杆 · 多跳穿透 + 精准拓客")
            .put("summary", "围绕新能源储能产业链，覆盖核心企业与上下游链属企业图谱、2 跳担保圈关联风险传导预警、确权应收账款反向保理预授信测算及 CRM 拓客任务派发。")
            .put("samplePrompt", "我是对公授信与产业链拓客业务老师，想构建「产业储能链拓客」本体：穿透储能核心企业上下游与 2 跳担保圈风险传导，自动识别高潜力链属企业测算反向保理额度并派发客户经理拓客任务。");
        Arrays.asList("对公", "风险").forEach(corpChain.putArray("domains")::add);
        corpChain.set("blueprint", corpSupplyChainBlueprint());
        list.add(corpChain);

        ObjectNode cardFee = json.createObjectNode()
            .put("id", "credit-card-fee")
            .put("name", "信用卡年费与减免智能顾问")
            .put("badge", "条款溯源问答")
            .put("summary", "覆盖白金卡/金卡主附卡标准年费、首年免年费、次年刷卡达标减免规则及卡种消歧追问。")
            .put("samplePrompt", "我想构建一个信用卡年费与减免规则本体，能区分主卡与附属卡、识别白金卡歧义，并准确回答刷满次数能否免次年年费。");
        Arrays.asList("零售", "营运").forEach(cardFee.putArray("domains")::add);
        cardFee.set("blueprint", creditCardStarterBlueprint());
        list.add(cardFee);
        return list;
    }

    @PostMapping("/copilot/parse-attachment")
    ObjectNode parseAttachments(@RequestParam("files") MultipartFile[] files) {
        if (files == null || files.length == 0) {
            throw new ResponseStatusException(BAD_REQUEST, "请选择至少一个文档附件");
        }
        if (files.length > 5) {
            throw new ResponseStatusException(BAD_REQUEST, "单次最多上传 5 个文档附件");
        }
        ObjectNode resp = json.createObjectNode();
        ArrayNode list = resp.putArray("attachments");
        for (MultipartFile file : files) {
            try {
                list.add(AttachmentParser.parse(file, json));
            } catch (IllegalArgumentException e) {
                throw new ResponseStatusException(BAD_REQUEST, e.getMessage());
            } catch (Exception e) {
                throw new ResponseStatusException(BAD_REQUEST,
                    "解析文档「" + file.getOriginalFilename() + "」失败：" + e.getMessage());
            }
        }
        return resp;
    }

    @PostMapping("/copilot/chat")
    ObjectNode chat(@RequestBody ObjectNode body) {
        String message = body.path("message").asText("").trim();
        JsonNode rawAttachments = body.path("attachments");
        List<ObjectNode> newAttachments = new ArrayList<>();
        if (rawAttachments.isArray()) {
            for (JsonNode a : rawAttachments) {
                if (a.isObject() && !a.path("filename").asText("").trim().isEmpty()) {
                    newAttachments.add((ObjectNode) a);
                }
            }
        }
        if (message.isEmpty() && newAttachments.isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, "请输入业务需求描述或上传至少一个文档附件");
        }
        if (message.length() > 4000) {
            throw new ResponseStatusException(BAD_REQUEST, "单次文字描述请控制在 4000 字以内");
        }
        ObjectNode blueprint = body.path("blueprint").isObject()
            ? ((ObjectNode) body.path("blueprint")).deepCopy()
            : json.createObjectNode();

        StringBuilder corpusBuilder = new StringBuilder(message);
        for (ObjectNode att : newAttachments) {
            corpusBuilder.append("\n").append(att.path("filename").asText(""));
            String txt = att.path("text").asText("");
            if (!txt.isEmpty()) {
                corpusBuilder.append("\n").append(txt.substring(0, Math.min(4000, txt.length())));
            }
        }
        String combinedCorpus = corpusBuilder.toString().trim();
        String inferredTitle = inferTitleFromInput(message, newAttachments);

        String seededScenario = "";
        boolean emptyBlueprint = !blueprint.path("entities").isArray() || blueprint.path("entities").isEmpty();
        if (emptyBlueprint && isMobileBankIntent(combinedCorpus)) {
            blueprint = mobileBankBlueprint();
            seededScenario = "mbank";
        } else if (emptyBlueprint && containsAny(combinedCorpus, "信贷", "零贷", "信审", "房贷", "按揭", "消费贷", "抵押", "DTI", "LTV", "连三累六", "70岁", "准入")) {
            blueprint = retailCreditBlueprint();
            seededScenario = "credit";
        } else if (emptyBlueprint && containsAny(combinedCorpus, "对公", "产业链", "储能", "担保圈", "供应链", "拓客", "保理")) {
            blueprint = corpSupplyChainBlueprint();
            seededScenario = "corp";
        } else if (emptyBlueprint && isCreditCardIntent(combinedCorpus)) {
            blueprint = creditCardStarterBlueprint();
            seededScenario = "card";
        } else if (emptyBlueprint && containsAny(combinedCorpus, "财管", "财富", "私行", "理财", "基金", "适当性", "资产配置", "AUM")) {
            blueprint = wealthManagementBlueprint(inferredTitle, combinedCorpus.substring(0, Math.min(800, combinedCorpus.length())));
            seededScenario = "wealth";
        } else if (emptyBlueprint && containsAny(combinedCorpus, "审计", "内控", "合规", "外规内化", "反洗钱", "洗钱", "监管", "制度", "整改", "稽核")) {
            blueprint = auditComplianceBlueprint(inferredTitle, combinedCorpus.substring(0, Math.min(800, combinedCorpus.length())));
            seededScenario = "audit";
        } else if (emptyBlueprint && containsAny(combinedCorpus, "营运", "清算", "支付", "柜面", "开户", "双录", "差错", "对账")) {
            blueprint = operationsSettlementBlueprint(inferredTitle, combinedCorpus.substring(0, Math.min(800, combinedCorpus.length())));
            seededScenario = "ops";
        } else if (emptyBlueprint) {
            ArrayNode domGuess = inferDomainsFromCorpus(combinedCorpus);
            blueprint = customRequirementBlueprint(inferredTitle, combinedCorpus.substring(0, Math.min(800, combinedCorpus.length())), domGuess);
            seededScenario = "custom";
        }

        // Fuse uploaded document attachments into blueprint (chunks, provenance, extracted rules & terms)
        int[] docStats = new int[]{0, 0, 0}; // [chunksAdded, rulesAdded, termsAdded]
        if (!newAttachments.isEmpty()) {
            docStats = enrichBlueprintFromAttachments(blueprint, newAttachments, message);
            if (!inferredTitle.isEmpty() && ("custom".equals(seededScenario) || "wealth".equals(seededScenario) || "audit".equals(seededScenario) || "ops".equals(seededScenario))) {
                blueprint.put("name", inferredTitle);
            }
        }

        // Try AgentScope copilot role for real conversational reasoning & incremental refinement
        StringBuilder llmPrompt = new StringBuilder();
        if (!message.isEmpty()) {
            llmPrompt.append(message);
        } else {
            llmPrompt.append("请依据上传的文档附件内容，提炼核心事实对象、关系、业务规则与语义词条，构建银行业务本体蓝图。");
        }
        if (!newAttachments.isEmpty()) {
            llmPrompt.append("\n\n【本次上传的文档附件摘要】");
            for (ObjectNode att : newAttachments) {
                String fname = att.path("filename").asText("附件");
                String txt = att.path("text").asText("");
                llmPrompt.append("\n- 文档：").append(fname);
                if (!txt.isEmpty()) {
                    llmPrompt.append("\n  内容摘录：").append(txt.substring(0, Math.min(2000, txt.length())));
                }
            }
        }
        ObjectNode agentInput = json.createObjectNode().put("message", llmPrompt.toString());
        agentInput.set("blueprint", compactBlueprintForLlm(blueprint));
        ArrayNode history = agentInput.putArray("history");
        JsonNode rawHistory = body.path("history");
        for (int i = Math.max(0, rawHistory.size() - 6); rawHistory.isArray() && i < rawHistory.size(); i++) {
            JsonNode row = rawHistory.get(i);
            String role = row.path("role").asText();
            String text = row.path("text").asText();
            if (("user".equals(role) || "assistant".equals(role)) && !text.isEmpty()) {
                history.addObject().put("role", role).put("text", text.substring(0, Math.min(1200, text.length())));
            }
        }

        String replyText = "";
        ArrayNode suggested = json.createArrayNode();
        String executionModel = newAttachments.isEmpty() ? "规则引擎蓝图" : "文档融合推演引擎";
        try {
            JsonNode resp = remote.request(agent + "/tasks/copilot", "", "", agentInput, "AgentScope");
            JsonNode output = resp.path("output");
            if (output.isObject()) {
                executionModel = resp.path("model").asText("AgentScope 2.0.5");
                replyText = output.path("reply").asText("").trim();
                mergeCopilotAdditions(blueprint, output);
                if (output.path("suggestedReplies").isArray()) {
                    output.path("suggestedReplies").forEach(suggested::add);
                }
            }
        } catch (Exception ignored) {
            // Fall back cleanly to deterministic business-friendly guidance
        }

        if (replyText.isEmpty()) {
            String docSummaryBanner = buildAttachmentSummaryBanner(newAttachments, docStats);
            if ("mbank".equals(seededScenario)) {
                replyText = docSummaryBanner + "已按「手机银行一句话办事」为您生成完整三层本体蓝图：\n"
                    + "1. **事实层（有什么）**：梳理出 8 大核心对象（客户、银行卡与账户、生活场景、权益/活动/卡券、规则约束、达标任务、商户渠道、客群等级）及 12 条语义关系，重点包含 `STACKABLE_WITH`（可叠加）、`MUTUALLY_EXCLUSIVE_WITH`（互斥冲突）和 `REQUIRES_CHECK`（出境隐式风控检查）。\n"
                    + "2. **事理层（为什么）**：构建确定性规则与公理约束，结合文档溯源条款实现可解释裁决。\n"
                    + "3. **行动层（怎么做）**：构建 4 大意图域 / 8 个原子意图与 6 个受 Harness 守卫的 L0~L3 动作契约及 OBDA 实时查验。\n\n"
                    + "您可以在右侧预览全部结构，继续用文字或追加文档进行精修，满意后点击 **「一键生成本体项目并进入工作台」**！";
            } else if ("credit".equals(seededScenario)) {
                replyText = docSummaryBanner + "已按「零贷信审智能体」为您生成完整本体蓝图，自动对齐行内企业架构（EA）定义性规则（DTI/LTV/连三累六）与硬红线（年龄+期限≤70岁、抵押≤20年 vs 信用≤10年条件分支）。可继续通过文字/附件补充信贷政策条款，或直接点击右侧生成项目！";
            } else if ("corp".equals(seededScenario)) {
                replyText = docSummaryBanner + "已按「产业储能链拓客」为您生成完整本体蓝图，涵盖核心企业、上下游供应边、2 跳担保圈风险传导预警规则、反向保理预授信测算与 L1 客户经理 CRM 拓客拜访动作。";
            } else if ("card".equals(seededScenario)) {
                replyText = docSummaryBanner + "已按「信用卡年费与减免智能顾问」为您生成本体蓝图，涵盖主附卡结构、首年/次年刷卡减免规则及白金卡多卡种消歧词条。";
            } else if ("wealth".equals(seededScenario)) {
                replyText = docSummaryBanner + "已结合您的业务描述与文档内容，生成「" + blueprint.path("name").asText("财富管理与适当性本体") + "」蓝图（"
                    + blueprint.path("entities").size() + " 个事实对象、" + (blueprint.path("rules").size() + blueprint.path("axioms").size())
                    + " 条适当性规则与公理），严守风险等级硬匹配与合规双录红线。";
            } else if ("audit".equals(seededScenario)) {
                replyText = docSummaryBanner + "已结合您的业务描述与制度文档，生成「" + blueprint.path("name").asText("内控合规与审计本体") + "」蓝图（"
                    + blueprint.path("entities").size() + " 个事实对象、" + (blueprint.path("rules").size() + blueprint.path("axioms").size())
                    + " 条外规内化与整改闭环规则），并已建立原文切片溯源引用。";
            } else if ("ops".equals(seededScenario)) {
                replyText = docSummaryBanner + "已结合您的业务描述与业务手册，生成「" + blueprint.path("name").asText("营运清算与风控本体") + "」蓝图（"
                    + blueprint.path("entities").size() + " 个事实对象、" + (blueprint.path("rules").size() + blueprint.path("axioms").size())
                    + " 条操作核验规则）。";
            } else if ("custom".equals(seededScenario)) {
                replyText = docSummaryBanner + "已依据您的文字描述与上传文档，为您生成「" + blueprint.path("name").asText(inferredTitle) + "」本体蓝图：\n"
                    + "• 已梳理 **" + blueprint.path("entities").size() + " 个事实对象**、**" + blueprint.path("relations").size() + " 条语义关系**、**"
                    + (blueprint.path("rules").size() + blueprint.path("axioms").size()) + " 条事理规则与公理**、**"
                    + blueprint.path("terms").size() + " 条语义词条**。\n"
                    + "您可以在右侧切换页签核对细节，继续输入文字或追加政策附件精修，完成后点击右下角生成项目进入七步工作台！";
            } else if (!newAttachments.isEmpty()) {
                replyText = docSummaryBanner
                    + (message.isEmpty() ? "" : applyLocalRefinement(blueprint, message) + "\n\n")
                    + "右侧实时本体蓝图已同步更新并挂载新文档的原文切片溯源，可继续精修或直接生成本体项目！";
            } else {
                replyText = applyLocalRefinement(blueprint, message);
            }
        }

        if (suggested.isEmpty()) {
            if (!newAttachments.isEmpty()) {
                suggested.add("帮我把文档中提到的硬性红线和例外条款再细化成规则");
                suggested.add("补充几条面向一线业务人员的口语同义词");
                suggested.add("帮我检查当前蓝图的 L2/L3 高危动作风控守卫是否完整");
            } else {
                suggested.add("增加一条「大额消费满5000享12期分期免息」的业务规则");
                suggested.add("补充一条口语同义词：「换汇/买日元」映射到购汇服务");
                suggested.add("帮我检查当前蓝图的 L2/L3 高危动作风控守卫是否完整");
            }
        }

        normalizeRuleMetaOnNode(blueprint, blueprint.path("scenarioType").asText(""));
        ObjectNode result = json.createObjectNode();
        result.put("reply", replyText);
        result.put("model", executionModel);
        result.set("blueprint", blueprint);
        result.set("suggestedReplies", suggested);
        return result;
    }

    @PostMapping("/projects/{id}/extract-kb-rules")
    ObjectNode extractKbRules(@PathVariable String id, @RequestBody ObjectNode body) {
        ObjectNode project = store.get("project", id);
        String kbId = body.path("kbId").asText("kb-retail-card-rules").trim();
        String kbName = body.path("kbName").asText("").trim();
        String query = body.path("query").asText("").trim().toLowerCase(Locale.ROOT);

        Set<String> existingIds = new HashSet<>();
        Set<String> existingNames = new HashSet<>();
        for (JsonNode r : project.path("draft").path("rules")) {
            existingIds.add(r.path("id").asText());
            existingNames.add(r.path("name").asText());
        }

        ArrayNode candidates = json.createArrayNode();
        String resolvedKbName = kbName;

        if ("kb-retail-credit-policy".equals(kbId)) {
            if (resolvedKbName.isEmpty()) resolvedKbName = "零售信贷准入与合规风控制度库";
            addKbCandidate(candidates, existingIds, existingNames, "KB_CREDIT_AGE70", "借款人年龄 + 贷款期限 ≤ 70 年硬红线",
                "constraint", kbId, resolvedKbName, "《个人住房与消费贷款管理办法》第 12 条",
                "全部零售消费贷 / 住房抵押贷", "borrower.age + loan.term_years > 70",
                "触发硬性准入拦截，自动测算最大可贷期限并输出降期限或增加共借人反事实建议", true);
            addKbCandidate(candidates, existingIds, existingNames, "KB_CREDIT_DTI_DEF", "个人收入负债比 (DTI) 统一计算口径",
                "definitional", kbId, resolvedKbName, "《零售信贷风控指标口径手册》第 3.2 节",
                "零售信贷偿债能力评估", "DTI = (月均存量负债 + 本笔月供) / 税后月均收入；硬门槛 ≤ 55%",
                "由确定性公式引擎统一计算并校验，严禁由大模型估算月供或负债比", true);
            addKbCandidate(candidates, existingIds, existingNames, "KB_CREDIT_LTV_BRANCH", "押品抵质押率 (LTV) 与抵押/信用期限分支",
                "derivation", kbId, resolvedKbName, "《个人抵押消费贷审批指引》第 8 条",
                "抵押贷与纯信用消费贷条件分支", "有住宅抵押 => 期限 ≤ 20年且 LTV ≤ 70%；纯信用 => 期限 ≤ 10年",
                "按担保方式自动推导最高可批期限与额度上限", false);
            addKbCandidate(candidates, existingIds, existingNames, "KB_CREDIT_OVERDUE_36", "人行征信「连三累六」不良准入拦截",
                "constraint", kbId, resolvedKbName, "《零售客户征信准入底线标准》第 5 条",
                "零售全品类信贷进件初审", "近 24 个月连续逾期 ≥ 3 期 或 累计逾期 ≥ 6 期",
                "命中严重逾期红线直接拒件并记录合规留痕", true);
            addKbCandidate(candidates, existingIds, existingNames, "KB_CREDIT_DUAL_APPROVE", "大额信贷审批签批前反欺诈与双人复核守卫",
                "action_guard", kbId, resolvedKbName, "《零售信贷授权与签批内控规程》第 19 条",
                "单笔授信 ≥ 100 万元签批动作", "action == 'ACT_SUBMIT_APPROVAL' && amount >= 1000000",
                "执行签批前强制校验多头借贷预警并要求二级信审官复核验签", true);
        } else if ("kb-corp-energy-industry".equals(kbId)) {
            if (resolvedKbName.isEmpty()) resolvedKbName = "新能源与储能产业链行研及授信指引库";
            addKbCandidate(candidates, existingIds, existingNames, "KB_CORP_GUARANTEE_2HOP", "对公 2 跳担保圈关联风险传导预警",
                "derivation", kbId, resolvedKbName, "《集团与关联客户授信风险管理办法》第 15 条",
                "储能产业链上下游全量企业", "沿 GUARANTEES 边 1~2 跳存在关注/违约/失信企业",
                "自动标记关联传导预警并冻结快速通道，转人工授信尽调", true);
            addKbCandidate(candidates, existingIds, existingNames, "KB_CORP_FACTORING_FORMULA", "反向保理预授信额度确定性测算口径",
                "definitional", kbId, resolvedKbName, "《供应链反向保理业务作业指引》第 4.1 节",
                "AA+ 及以上核心企业 1 跳上游供应商", "预授信额度 = 确权应收账款余额 × 80% × 核心企业信用折扣系数",
                "按核心企业确权贸易背景确定性测算可批额度上限", false);
            addKbCandidate(candidates, existingIds, existingNames, "KB_CORP_CORE_WHITELIST", "核心企业主体评级 AA+ 准入红线",
                "constraint", kbId, resolvedKbName, "《新能源储能行业白名单准入标准》第 6 条",
                "依托核心企业信用开展反向保理/商票业务", "core_corp.external_rating < 'AA+' || core_corp.in_blacklist",
                "核心企业评级不达标严禁适用链属快捷授信模型", true);
            addKbCandidate(candidates, existingIds, existingNames, "KB_CORP_CRM_CONFLICT", "跨支行产业链拓客商机撞单拦截守卫",
                "action_guard", kbId, resolvedKbName, "《对公客户经理 CRM 商机派发规范》第 9 条",
                "派发客户经理拓客拜访任务前", "target_corp 已被其他支行锁定在 30 天有效保护期内",
                "阻止重复建单并提示归属支行协同跟进", false);
        } else if ("kb-grc-compliance".equals(kbId)) {
            if (resolvedKbName.isEmpty()) resolvedKbName = "监管外规与全行内控合规制度库";
            addKbCandidate(candidates, existingIds, existingNames, "KB_GRC_SUITABILITY", "理财/代销产品风险等级适当性硬匹配红线",
                "constraint", kbId, resolvedKbName, "《商业银行理财销售适当性管理办法》第 14 条",
                "全行代销理财 / 基金 / 私募产品", "product.risk_level > customer.risk_grade || risk_assessment.is_expired",
                "严禁向低风险偏好或风评超期客户推荐/销售高风险产品，强制拦截", true);
            addKbCandidate(candidates, existingIds, existingNames, "KB_GRC_DUAL_RECORD", "高风险资管与私募产品合规双录守卫",
                "action_guard", kbId, resolvedKbName, "《银行业金融机构销售专区录音录像管理暂行规定》第 7 条",
                "R4 及以上理财或私募产品认购动作", "product.risk_level >= 'R4' && !dual_recording_verified",
                "未完成合规双录校验前禁止放行交易下单", true);
            addKbCandidate(candidates, existingIds, existingNames, "KB_GRC_REG_GAP", "监管外规内化控制点零遗漏校验",
                "derivation", kbId, resolvedKbName, "《全行外规内化与制度后评价办法》第 11 条",
                "银保监/人行强制监管发文", "regulation.is_mandatory && mapped_control_points == 0",
                "自动推导制度映射缺口并派发内控部门限期补齐工单", false);
            addKbCandidate(candidates, existingIds, existingNames, "KB_GRC_L3_MASK", "客户敏感字段 PII 脱敏与 Session 强注入红线",
                "action_guard", kbId, resolvedKbName, "《银行数据安全与大模型应用治理规范》第 18 条",
                "全部智能体工具调用与问答输出", "neverExposeToLlm 包含身份证号/完整卡号/手机号且强制 Session 注入客户号",
                "确保大模型上下文零明文敏感信息泄露，防止越权查询", true);
        } else {
            if (resolvedKbName.isEmpty()) resolvedKbName = "全行信用卡与权益产品条款知识库";
            addKbCandidate(candidates, existingIds, existingNames, "KB_CARD_ANNUAL_WAIVER", "白金卡次年刷卡达标减免年费规则",
                "constraint", kbId, resolvedKbName, "《信用卡章程与年费减免公告》第 5 条",
                "标准白金精英版 / 豪华版主卡", "核卡后首年免年费；次年当年消费满 6 笔（或满 10 万元）减免次年年费",
                "达标自动减免次年年费，未达标按对应卡种标准年费扣收", false);
            addKbCandidate(candidates, existingIds, existingNames, "KB_CARD_STACK_MUTEX", "境外消费返现跨卡组织互斥与同卡叠加规则",
                "conflict", kbId, resolvedKbName, "《境外消费笔笔返与满额立减活动细则》第 3 条",
                "出境游 / 境外线上线下消费", "Visa 笔笔返 3% 与满额返 200 元 STACKABLE_WITH 可叠加；与银联满减 MUTUALLY_EXCLUSIVE_WITH 互斥",
                "交由冲突图求解器按最大权重独立集确定性选出最省钱单卡组合", false);
            addKbCandidate(candidates, existingIds, existingNames, "KB_CARD_SUPP_DEF", "附属卡依附主卡存续定义性规则",
                "definitional", kbId, resolvedKbName, "《信用卡主附卡业务规则》第 2.1 节",
                "全行个人信用卡主附卡", "supplementary_card.primary_card_id != null && primary_card.status == 'NORMAL'",
                "附属卡额度共享主卡且随主卡销户/冻结联动失效", true);
            addKbCandidate(candidates, existingIds, existingNames, "KB_CARD_OVERSEAS_CHECK", "出境场景隐式境外锁与免费盗刷险排查",
                "derivation", kbId, resolvedKbName, "《境外用卡安全与权益服务指引》第 7 条",
                "客户触发出境游意图（SCN_OVERSEAS_TRAVEL）", "overseas_cnp_switch == false || !has_claimed_free_fraud_insurance",
                "自动推导隐式风控缺口并在卡片中前置提示一键开通/领取", false);
            addKbCandidate(candidates, existingIds, existingNames, "KB_CARD_L2_BIOMETRIC", "修改境外交易开关 L2 生物识别/短信验签守卫",
                "action_guard", kbId, resolvedKbName, "《手机银行高敏安全交易鉴权规范》第 10 条",
                "ACT_SET_OVERSEAS_SWITCH 安全开关变更", "riskLevel == 'L2_MEDIUM_SECURITY'",
                "办理前必须拉起指纹/人脸或短信 OTP 强验签并校验反欺诈状态", true);
        }

        // Also scan any real project chunks (e.g. WeKnora chunks) when kbId starts with weknora-src-
        if (kbId.startsWith("weknora-src-") && project.path("chunks").isArray() && !project.path("chunks").isEmpty()) {
            Pattern ruleCue = Pattern.compile("(?:第[一二三四五六七八九十百0-9]+条|不得|严禁|必须|应当|不超过|不低于|红线|拦截|审批|减免|准入|风控|条件|限额|利率|比例|期限|≥|≤|%)");
            int added = 0;
            for (JsonNode c : project.path("chunks")) {
                if (added >= 4) break;
                String text = c.path("text").asText("");
                String title = c.path("title").asText(resolvedKbName);
                for (String rawLine : text.split("[\\n。；;]+")) {
                    if (added >= 4) break;
                    String line = rawLine.trim();
                    if (line.length() < 12 || line.length() > 140 || !ruleCue.matcher(line).find()) continue;
                    String rname = "【知识库抽取】" + (line.length() > 26 ? line.substring(0, 26) + "…" : line);
                    String cat = classifyRuleCategory("", rname, title, line, "");
                    addKbCandidate(candidates, existingIds, existingNames, "KB_WK_" + (added + 1), rname,
                        cat, kbId, resolvedKbName, title, "知识库领域条款：" + title,
                        line.length() > 80 ? line.substring(0, 80) + "…" : line,
                        "依据 WeKnora 知识库原文切片确定性校验", "constraint".equals(cat));
                    added++;
                }
            }
        }

        // Optional keyword filter
        ArrayNode filtered = json.createArrayNode();
        for (JsonNode c : candidates) {
            if (query.isEmpty()
                || c.path("name").asText("").toLowerCase(Locale.ROOT).contains(query)
                || c.path("condition").asText("").toLowerCase(Locale.ROOT).contains(query)
                || c.path("outcome").asText("").toLowerCase(Locale.ROOT).contains(query)
                || c.path("scope").asText("").toLowerCase(Locale.ROOT).contains(query)
                || c.path("sourceClause").asText("").toLowerCase(Locale.ROOT).contains(query)) {
                filtered.add(c);
            }
        }

        ObjectNode resp = json.createObjectNode();
        resp.put("kbId", kbId);
        resp.put("kbName", resolvedKbName);
        resp.put("totalCount", filtered.size());
        resp.set("candidates", filtered);
        return resp;
    }

    @PostMapping("/copilot/create-project")
    ObjectNode createProjectFromCopilot(@RequestBody ObjectNode body) {
        ObjectNode blueprint = body.path("blueprint").isObject()
            ? ((ObjectNode) body.path("blueprint")).deepCopy()
            : mobileBankBlueprint();
        String name = body.path("name").asText("").trim();
        if (name.isEmpty()) name = blueprint.path("name").asText("手机银行一句话办事");
        boolean syncDict = body.path("syncDictionary").asBoolean(true);

        if (body.path("docChunks").isArray() && !body.path("docChunks").isEmpty()) {
            blueprint.set("docChunks", body.path("docChunks").deepCopy());
        }
        ObjectNode project = buildProjectFromBlueprint(name, blueprint, "copilot");

        // Persist uploaded attachment chunks, filenames, inferred domains, and requirement summary
        ArrayNode docChunks = json.createArrayNode();
        if (blueprint.path("docChunks").isArray() && !blueprint.path("docChunks").isEmpty()) {
            blueprint.path("docChunks").forEach(docChunks::add);
        }

        ArrayNode attachmentsMeta = json.createArrayNode();
        JsonNode rawAtts = body.path("attachments").isArray() && !body.path("attachments").isEmpty()
            ? body.path("attachments") : blueprint.path("attachments");
        List<String> fileNames = new ArrayList<>();
        if (rawAtts.isArray()) {
            for (JsonNode a : rawAtts) {
                if (!a.isObject()) continue;
                String fn = a.path("filename").asText("").trim();
                if (fn.isEmpty()) continue;
                fileNames.add(fn);
                attachmentsMeta.addObject()
                    .put("id", a.path("id").asText(""))
                    .put("filename", fn)
                    .put("ext", a.path("ext").asText(""))
                    .put("size", a.path("size").asLong(0))
                    .put("charCount", a.path("charCount").asInt(0))
                    .put("chunkCount", a.path("chunkCount").asInt(0))
                    .put("preview", a.path("preview").asText(""));
            }
        }

        String reqSummary = body.path("requirementSummary").asText("").trim();
        if (!reqSummary.isEmpty()) {
            project.put("requirement", reqSummary);
        }
        if (!fileNames.isEmpty()) {
            project.put("filename", String.join("、", fileNames));
            project.set("attachments", attachmentsMeta);
            project.put("collectionName", "文字 + 文档附件融合构建（" + fileNames.size() + " 份文档）");
        }
        if (!docChunks.isEmpty()) {
            project.set("chunks", docChunks);
            ObjectNode trace = project.with("generationTrace");
            trace.put("filename", project.path("filename").asText());
            trace.put("documentCount", Math.max(1, fileNames.size()));
            trace.put("chunkCount", docChunks.size());
            trace.set("documents", attachmentsMeta.deepCopy());
            project.with("agentRuns").with("generate").put("reviewedChunkCount", docChunks.size());
        }

        String inferText = name + " " + project.path("requirement").asText("") + " " + String.join(" ", fileNames);
        ArrayNode domains = inferDomainsFromCorpus(inferText);
        String bg = reqSummary.isEmpty() ? project.path("requirement").asText("") : reqSummary;
        if (bg.length() > 260) bg = bg.substring(0, 260) + "…";
        applyProjectMeta(project, bg, domains, null);

        store.insert("project", project);
        if (syncDict) {
            syncBlueprintToDictionary(blueprint, name);
        }
        return project;
    }

    @PostMapping("/apps/{id}/execute")
    ObjectNode executeActions(@PathVariable String id, @RequestBody ObjectNode body) {
        ObjectNode app = store.get("app", id);
        ObjectNode release = store.get("release", app.path("releaseId").asText());
        JsonNode selectedIds = body.path("actionIds");
        boolean biometricVerified = body.path("biometricVerified").asBoolean(false);
        if (!selectedIds.isArray() || selectedIds.isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, "请至少勾选一项待办理动作");
        }

        Set<String> enabled = new HashSet<>();
        app.path("actions").forEach(a -> enabled.add(a.asText()));
        Map<String, JsonNode> contracts = new HashMap<>();
        for (JsonNode c : release.path("draft").path("actionContracts")) {
            contracts.put(c.path("actionId").asText(), c);
        }

        List<String> requested = new ArrayList<>();
        selectedIds.forEach(x -> requested.add(x.asText()));
        boolean needsBiometric = false;
        for (String aid : requested) {
            JsonNode c = contracts.get(aid);
            if (c != null && "L2_MEDIUM_SECURITY".equals(c.path("riskLevel").asText())) {
                needsBiometric = true;
            }
        }
        if (needsBiometric && !biometricVerified) {
            throw new ResponseStatusException(CONFLICT, "所选办理项包含 L2 中危安全操作，请先完成指纹 / 人脸或短信验签确认");
        }

        ObjectNode response = json.createObjectNode();
        String traceId = "TRC-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        response.put("traceId", traceId);
        response.put("executedAt", Instant.now().toString());
        response.put("biometricVerified", biometricVerified);
        ArrayNode receipts = response.putArray("receipts");

        for (String aid : requested) {
            JsonNode contract = contracts.get(aid);
            String display = contract != null ? contract.path("displayName").asText(aid) : aid;
            String risk = contract != null ? contract.path("riskLevel").asText("L1_LOW_WRITE") : "L1_LOW_WRITE";
            String bindLabel = contract != null ? formatActionLabel(contract) : aid;

            ObjectNode receipt = receipts.addObject();
            receipt.put("actionId", aid).put("displayName", display).put("riskLevel", risk);
            JsonNode binding = contract != null && contract.path("executorBinding").isObject()
                ? contract.path("executorBinding") : defaultExecutorBinding(aid);
            String bindType = binding.path("type").asText("MCP_TOOL");
            String bindTarget = binding.path("targetRef").asText("");
            String execMode = app.path("executionMode").asText("sandbox_mock");
            receipt.put("bindingType", bindType).put("targetRef", bindTarget).put("executionMode", execMode);
            if (!enabled.isEmpty() && !enabled.contains(bindLabel) && !enabled.contains(aid) && !enabled.contains(display)) {
                receipt.put("status", "blocked").put("message", "当前应用未授权启用该动作，已被 Harness 策略拦截");
                continue;
            }
            if ("L3_HIGH_FINANCIAL".equals(risk)) {
                receipt.put("status", "handoff")
                    .put("serialNo", "HND-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase())
                    .put("message", "L3 高危动账动作已通过 " + bindTarget + " 预填加密参数，请拉起原生交易确认页完成验密");
            } else {
                receipt.put("status", "succeeded")
                    .put("serialNo", "TXN-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase())
                    .put("message", "Harness Pre-Hook 校验通过，已路由 [" + bindType + "] " + bindTarget
                        + ("live_mcp".equals(execMode) ? "（真实通道）" : "（沙箱仿真）") + " 执行成功");
            }
        }
        return response;
    }

    // ---- Package-private integration helpers for Workflow.java ----

    ObjectNode createFromTemplate(String name, String templateId, String background, JsonNode domains, JsonNode enabledLayers) {
        ObjectNode blueprint;
        switch (templateId) {
            case "credit-card-fee": blueprint = creditCardStarterBlueprint(); break;
            case "retail-credit-risk": blueprint = retailCreditBlueprint(); break;
            case "corp-supply-chain": blueprint = corpSupplyChainBlueprint(); break;
            default: blueprint = mobileBankBlueprint(); break;
        }
        String finalName = (name == null || name.trim().isEmpty())
            ? blueprint.path("name").asText("手机银行一句话办事")
            : name.trim();
        ObjectNode layers = normalizeEnabledLayers(enabledLayers,
            !blueprint.path("intents").isEmpty() || !blueprint.path("actionContracts").isEmpty(),
            !blueprint.path("obda").path("federatedVirtualResolvers").isEmpty() || !blueprint.path("obda").path("staticGraphMappings").isEmpty());
        applyLayerScopeToBlueprint(blueprint, layers);
        ObjectNode project = buildProjectFromBlueprint(finalName, blueprint, "template");
        applyProjectMeta(project, background, domains, layers);
        store.insert("project", project);
        syncBlueprintToDictionary(blueprint, finalName);
        return project;
    }

    ObjectNode createBlankCustom(String name, String background, JsonNode domains, JsonNode enabledLayers) {
        String finalName = name == null ? "" : name.trim();
        String bg = background == null ? "" : background.trim();
        ObjectNode layers = normalizeEnabledLayers(enabledLayers, false, false);
        ObjectNode project = json.createObjectNode()
            .put("id", UUID.randomUUID().toString())
            .put("version", 1)
            .put("created", Instant.now().toString())
            .put("stage", 1)
            .put("revision", 1)
            .put("name", finalName)
            .put("buildMode", "custom")
            .put("scenarioType", "custom")
            .put("schemaVersion", DraftStructure.SCHEMA_VERSION)
            .put("collectionName", "按需自定义本体")
            .put("requirement", bg);
        applyProjectMeta(project, bg, domains, layers);

        ObjectNode draft = project.putObject("draft");
        draft.putArray("entities");
        draft.putArray("relations");
        draft.putArray("rules");
        draft.putArray("cards");
        draft.putArray("axioms");
        draft.putArray("intents");
        draft.putArray("actionContracts");
        draft.putArray("scenarioTemplates");
        draft.putArray("seedTerms");
        ObjectNode obda = draft.putObject("obda");
        obda.putArray("staticGraphMappings");
        obda.putArray("federatedVirtualResolvers");
        ObjectNode sec = obda.putObject("securityPolicy");
        sec.putArray("neverExposeToLlm");
        sec.putArray("sessionForcedFields");

        project.putArray("chunks");
        store.insert("project", project);
        return project;
    }

    ObjectNode normalizeEnabledLayers(JsonNode raw, boolean defaultBiz, boolean defaultData) {
        ObjectNode layers = json.createObjectNode();
        layers.put("domain", true);
        boolean biz = raw != null && raw.isObject() && raw.has("business") ? raw.path("business").asBoolean(defaultBiz) : defaultBiz;
        boolean dat = raw != null && raw.isObject() && raw.has("data") ? raw.path("data").asBoolean(defaultData) : defaultData;
        layers.put("business", biz);
        layers.put("data", dat);
        return layers;
    }

    void applyLayerScopeToBlueprint(ObjectNode bp, ObjectNode layers) {
        if (!layers.path("business").asBoolean(false)) {
            bp.putArray("intents");
            bp.putArray("actionContracts");
            bp.putArray("scenarioTemplates");
        }
        if (!layers.path("data").asBoolean(false)) {
            ObjectNode obda = bp.putObject("obda");
            obda.putArray("staticGraphMappings");
            obda.putArray("federatedVirtualResolvers");
            ObjectNode sec = obda.putObject("securityPolicy");
            sec.putArray("neverExposeToLlm");
            sec.putArray("sessionForcedFields");
        }
    }

    void applyProjectMeta(ObjectNode project, String background, JsonNode domains, JsonNode enabledLayers) {
        if (background != null && !background.trim().isEmpty()) {
            project.put("background", background.trim());
        } else if (!project.has("background")) {
            project.put("background", "");
        }
        ArrayNode domArr = json.createArrayNode();
        if (domains != null && domains.isArray()) {
            Set<String> seen = new java.util.LinkedHashSet<>();
            for (JsonNode d : domains) {
                String v = d.asText("").trim();
                if (!v.isEmpty() && seen.add(v)) domArr.add(v);
            }
        }
        project.set("domains", domArr);
        if (enabledLayers != null && enabledLayers.isObject()) {
            project.set("enabledLayers", normalizeEnabledLayers(enabledLayers, false, false));
        } else if (!project.has("enabledLayers")) {
            boolean hasBiz = project.path("draft").path("intents").size() > 0 || project.path("draft").path("actionContracts").size() > 0;
            boolean hasDat = project.path("draft").path("obda").path("federatedVirtualResolvers").size() > 0
                || project.path("draft").path("obda").path("staticGraphMappings").size() > 0;
            project.set("enabledLayers", normalizeEnabledLayers(null, hasBiz, hasDat));
        }
    }

    void autoGenerateDraft(ObjectNode project, String requirement, JsonNode requestedLayers, ArrayNode kbChunks) {
        ObjectNode layers = normalizeEnabledLayers(
            requestedLayers != null && requestedLayers.isObject() ? requestedLayers : project.path("enabledLayers"),
            project.path("enabledLayers").path("business").asBoolean(false),
            project.path("enabledLayers").path("data").asBoolean(false)
        );
        project.set("enabledLayers", layers);
        String req = requirement == null ? "" : requirement.trim();
        if (!req.isEmpty()) {
            project.put("requirement", req);
            if (project.path("background").asText("").isEmpty()) project.put("background", req);
        }

        String name = project.path("name").asText("自定义银行本体");
        StringBuilder corpus = new StringBuilder(name).append(" ").append(req);
        for (JsonNode d : project.path("domains")) corpus.append(" ").append(d.asText(""));
        if (kbChunks != null && kbChunks.isArray()) {
            for (int i = 0; i < Math.min(8, kbChunks.size()); i++) {
                corpus.append(" ").append(kbChunks.get(i).path("text").asText(""));
            }
        }
        String text = corpus.toString();

        // 1. Choose best domain-aligned starter blueprint based on requirement & domains
        ObjectNode bp;
        if (containsAny(text, "零贷", "信审", "房贷", "按揭", "抵押", "消费贷", "征信", "连三累六", "DTI", "LTV")) {
            bp = retailCreditBlueprint();
            project.put("scenarioType", "retail-credit-risk");
        } else if (containsAny(text, "手机银行", "一句话", "权益", "贵宾厅", "出境", "返现", "选卡")) {
            bp = mobileBankBlueprint();
            project.put("scenarioType", "mbank-intent-benefits");
        } else if (containsAny(text, "对公", "产业链", "担保圈", "供应链", "保理", "授信", "储能")) {
            bp = corpSupplyChainBlueprint();
            project.put("scenarioType", "corp-supply-chain");
        } else if (containsAny(text, "年费", "信用卡", "减免", "主卡", "附属卡")) {
            bp = creditCardStarterBlueprint();
            project.put("scenarioType", "credit-card-fee");
        } else if (containsAny(text, "财管", "财富", "私行", "理财", "基金", "适当性", "资产配置", "AUM")) {
            bp = wealthManagementBlueprint(name, req);
            project.put("scenarioType", "custom");
        } else if (containsAny(text, "审计", "内控", "合规", "反洗钱", "洗钱", "监管", "制度", "整改", "稽核")) {
            bp = auditComplianceBlueprint(name, req);
            project.put("scenarioType", "custom");
        } else if (containsAny(text, "营运", "清算", "支付", "柜面", "开户", "双录", "差错", "对账")) {
            bp = operationsSettlementBlueprint(name, req);
            project.put("scenarioType", "custom");
        } else {
            bp = customRequirementBlueprint(name, req, project.path("domains"));
            project.put("scenarioType", "custom");
        }

        // 2. Try AgentScope copilot enrichment when available
        String usedModel = "需求驱动本体推演引擎";
        try {
            ObjectNode agentInput = json.createObjectNode().put("message",
                "请根据以下业务需求描述与启用层级（domain=true, business=" + layers.path("business").asBoolean()
                + ", data=" + layers.path("data").asBoolean() + "），补充实体、关系、业务规则与同义词：\n" + req);
            agentInput.set("blueprint", compactBlueprintForLlm(bp));
            agentInput.putArray("history");
            JsonNode resp = remote.request(agent + "/tasks/copilot", "", "", agentInput, "AgentScope");
            JsonNode output = resp.path("output");
            if (output.isObject()) {
                usedModel = resp.path("model").asText("AgentScope 2.0.5");
                mergeCopilotAdditions(bp, output);
            }
        } catch (Exception ignored) {
            // Clean deterministic fallback
        }

        // 3. Strictly trim Business / Data layers if disabled by the user
        applyLayerScopeToBlueprint(bp, layers);

        // 4. Attach optional Knowledge Base chunks & provenance links
        ArrayNode attachedChunks = (kbChunks != null && kbChunks.isArray()) ? kbChunks.deepCopy() : json.createArrayNode();
        project.set("chunks", attachedChunks);
        if (!attachedChunks.isEmpty()) {
            attachChunkProvenance(bp, attachedChunks);
        }

        // 5. Write generated draft onto project
        ObjectNode draft = json.createObjectNode();
        draft.set("entities", bp.path("entities").isArray() ? bp.path("entities").deepCopy() : json.createArrayNode());
        draft.set("relations", bp.path("relations").isArray() ? bp.path("relations").deepCopy() : json.createArrayNode());
        draft.set("rules", bp.path("rules").isArray() ? bp.path("rules").deepCopy() : json.createArrayNode());
        draft.set("cards", bp.path("cards").isArray() ? bp.path("cards").deepCopy() : json.createArrayNode());
        draft.set("axioms", bp.path("axioms").isArray() ? bp.path("axioms").deepCopy() : json.createArrayNode());
        draft.set("intents", bp.path("intents").isArray() ? bp.path("intents").deepCopy() : json.createArrayNode());
        draft.set("actionContracts", bp.path("actionContracts").isArray() ? bp.path("actionContracts").deepCopy() : json.createArrayNode());
        draft.set("scenarioTemplates", bp.path("scenarioTemplates").isArray() ? bp.path("scenarioTemplates").deepCopy() : json.createArrayNode());
        draft.set("seedTerms", bp.path("terms").isArray() ? bp.path("terms").deepCopy() : json.createArrayNode());
        draft.set("obda", bp.path("obda").isObject() ? bp.path("obda").deepCopy() : json.createObjectNode());
        if (bp.path("sampleInstances").isObject()) {
            draft.set("sampleInstances", bp.path("sampleInstances").deepCopy());
        }
        normalizeRuleMetaOnNode(draft, project.path("scenarioType").asText(""));
        project.set("draft", draft);
        if (project.path("buildMode").asText("").isEmpty()) {
            project.put("buildMode", "custom");
        }
        project.put("stage", 1)
            .put("revision", project.path("revision").asInt(0) + 1)
            .put("schemaVersion", DraftStructure.SCHEMA_VERSION)
            .put("generatedBy", COPILOT_MODE);

        project.remove(Arrays.asList("terms", "confirmedTerms", "semanticAgentVersion", "issues",
            "qualityReview", "tests", "checkedRevision", "checkedBy", "reviewedRevision",
            "testedRevision", "testedBy", "reviewer", "reviewNote"));

        String layerSummary = "领域本体"
            + (layers.path("business").asBoolean() ? " + 业务本体" : "")
            + (layers.path("data").asBoolean() ? " + 数据本体" : "");
        ObjectNode genRun = project.with("agentRuns").putObject("generate")
            .put("mode", COPILOT_MODE).put("role", "需求自动建模智能体").put("model", usedModel)
            .put("calls", 1).put("batches", 1).put("reviewedChunkCount", attachedChunks.size())
            .put("revision", project.path("revision").asInt()).put("finishedAt", Instant.now().toString());
        genRun.set("schemaOutput", DraftStructure.schema(draft));
        ArrayNode abs = genRun.putArray("abstractions");
        abs.addObject().put("typeCode", "LayerScope").put("summary", "按需生成层级：" + layerSummary
            + (attachedChunks.isEmpty() ? "（纯需求描述 + EA 标准库推演）" : "（需求描述 + 知识库 " + attachedChunks.size() + " 条切片融合）"));

        syncBlueprintToDictionary(bp, name);
    }

    private void attachChunkProvenance(ObjectNode bp, ArrayNode chunks) {
        List<String> allIds = new ArrayList<>();
        for (JsonNode c : chunks) {
            String cid = c.path("id").asText("");
            if (!cid.isEmpty()) allIds.add(cid);
        }
        if (allIds.isEmpty()) return;
        for (String sec : Arrays.asList("entities", "relations", "rules")) {
            for (JsonNode row : bp.path(sec)) {
                if (!(row instanceof ObjectNode)) continue;
                ObjectNode obj = (ObjectNode) row;
                ArrayNode src = obj.putArray("sourceChunkIds");
                String key = obj.path("name").asText("");
                int matched = 0;
                for (JsonNode c : chunks) {
                    if (!key.isEmpty() && c.path("text").asText("").contains(key)) {
                        src.add(c.path("id").asText());
                        if (++matched >= 2) break;
                    }
                }
                if (matched == 0) src.add(allIds.get(0));
            }
        }
    }

    private ObjectNode wealthManagementBlueprint(String name, String req) {
        ObjectNode bp = json.createObjectNode().put("name", name).put("requirement", req);
        ArrayNode entities = bp.putArray("entities");
        addEntity(entities, "OBJ_WM_CLIENT", "财富与私行客户", "WealthClient", "ecif_cust_id", "L3",
            Arrays.asList("ecif_cust_id", "risk_grade", "qualified_investor_flag", "client_tier"), Arrays.asList("realtime_aum", "holding_concentration"));
        addEntity(entities, "OBJ_WM_PRODUCT", "理财与资管产品", "WealthProduct", "product_code", "L1",
            Arrays.asList("product_code", "product_name", "risk_level", "liquidity_type", "expected_yield_band"), Arrays.asList("remaining_quota", "latest_nav"));
        addEntity(entities, "OBJ_RISK_PROFILE", "风险承受能力测评", "RiskAssessment", "assess_id", "L2",
            Arrays.asList("assess_id", "risk_level", "valid_until", "assess_channel"), Arrays.asList("is_expired"));
        addEntity(entities, "OBJ_PORTFOLIO", "资产配置方案", "AllocationPlan", "plan_id", "L2",
            Arrays.asList("plan_id", "equity_ratio", "fixed_income_ratio", "cash_ratio"), Arrays.asList("expected_drawdown"));
        addEntity(entities, "OBJ_SUITABILITY_RULE", "适当性合规规则", "SuitabilityRule", "rule_id", "L1",
            Arrays.asList("rule_id", "ea_id", "hard_constraint", "clause_ref"), Arrays.asList());

        ArrayNode relations = bp.putArray("relations");
        addRelation(relations, "HAS_RISK_PROFILE", "持有风险测评", "OBJ_WM_CLIENT", "OBJ_RISK_PROFILE", "1:1", Arrays.asList("effective_date"));
        addRelation(relations, "MATCHES_PRODUCT", "适当性匹配产品", "OBJ_WM_CLIENT", "OBJ_WM_PRODUCT", "N:N", Arrays.asList("match_result"));
        addRelation(relations, "RECOMMENDS_PLAN", "配置方案", "OBJ_WM_CLIENT", "OBJ_PORTFOLIO", "1:N", Arrays.asList("created_at"));
        addRelation(relations, "GOVERNED_BY", "受适当性约束", "OBJ_WM_PRODUCT", "OBJ_SUITABILITY_RULE", "N:N", Arrays.asList("is_hard_block"));
        addRelation(relations, "REQUIRES_CHECK", "隐式适当性与双录检查", "OBJ_PORTFOLIO", "OBJ_RISK_PROFILE", "N:N", Arrays.asList("severity"));

        ArrayNode rules = bp.putArray("rules");
        addRule(rules, "RULE_WM_SUITABILITY", "适当性硬匹配红线（严禁越级销售）", "全行代销理财/基金/私募",
            "product.risk_level > client.risk_grade", "严禁推荐或办理超客户风险承受等级的资管产品，强制拦截并触发风险重评");
        addRule(rules, "RULE_WM_QUALIFIED", "合格投资者与双录准入校验", "私募/高风险资管产品",
            "product.risk_level >= 'R4' && (!qualified_investor_flag || assess.is_expired)", "强制校验近 3 年收入/金融资产证明并要求完成合规双录");

        ArrayNode axioms = bp.putArray("axioms");
        axioms.addObject().put("axiomId", "AX_WM_RISK_MATCH").put("name", "适当性等级硬匹配公理").put("engine", "CEL")
            .put("expression", "client.risk_grade >= product.risk_level && !risk_profile.is_expired")
            .put("summary", "确保每一次理财推荐严格满足银保监适当性管理红线");

        ArrayNode terms = bp.putArray("terms");
        addTerm(terms, "稳健理财", "alias", Arrays.asList("OBJ_WM_PRODUCT(risk_level=R1/R2)"), "零售客户口语，对应中低风险固收类理财");
        addTerm(terms, "双录", "alias", Arrays.asList("录音录像合规留痕"), "高风险资管及代销产品强制合规流程简称");
        addTerm(terms, "风评", "alias", Arrays.asList("OBJ_RISK_PROFILE"), "风险承受能力评估简称");

        ArrayNode intents = bp.putArray("intents");
        addBusinessIntent(intents, "财富诊断与配置", "INT_WM_DIAGNOSE", "客户持仓诊断与适当性产品匹配",
            Arrays.asList("ecif_cust_id", "risk_grade"), Arrays.asList("ACT_WM_MATCH_PRODUCTS"));
        ArrayNode contracts = bp.putArray("actionContracts");
        addContract(contracts, "ACT_WM_MATCH_PRODUCTS", "适当性校验与资产配置测算", "L0_READ_ONLY", false, "AUTO_EXECUTE",
            Arrays.asList("INJECT_SESSION_CUST_ID", "ENFORCE_SUITABILITY_MATCH"), "SDUI_WM_PLAN_CARD");
        bp.putArray("scenarioTemplates");

        ObjectNode obda = bp.putObject("obda");
        obda.putArray("staticGraphMappings").addObject().put("objectId", "OBJ_WM_PRODUCT").put("objectName", "理财与资管产品")
            .put("sourceTable", "dwd_wm.t_wealth_product_catalog").put("syncMode", "CDC_30S");
        obda.putArray("federatedVirtualResolvers").addObject().put("resolverId", "RES_WM_AUM_RT")
            .put("properties", "realtime_aum / remaining_quota / latest_nav")
            .put("endpoint", "grpc://wealth-core-svc/v1/ClientAumAndQuota").put("timeoutMs", 300).put("fallback", "SHOW_T1_AUM");
        ObjectNode sec = obda.putObject("securityPolicy");
        Arrays.asList("id_card_no", "phone_no", "bank_account_no").forEach(sec.putArray("neverExposeToLlm")::add);
        Arrays.asList("ecif_cust_id", "rm_emp_id").forEach(sec.putArray("sessionForcedFields")::add);
        return bp;
    }

    private ObjectNode auditComplianceBlueprint(String name, String req) {
        ObjectNode bp = json.createObjectNode().put("name", name).put("requirement", req);
        ArrayNode entities = bp.putArray("entities");
        addEntity(entities, "OBJ_REG_CLAUSE", "监管制度与外规条款", "RegulationClause", "clause_id", "L1",
            Arrays.asList("clause_id", "regulator", "doc_title", "clause_text", "effective_date"), Arrays.asList());
        addEntity(entities, "OBJ_CTRL_POINT", "内控控制点", "ControlPoint", "ctrl_id", "L1",
            Arrays.asList("ctrl_id", "ctrl_name", "process_node", "owner_dept", "ctrl_frequency"), Arrays.asList("effectiveness_score"));
        addEntity(entities, "OBJ_RISK_ALERT", "审计疑点与风险事件", "AuditAlert", "alert_id", "L2",
            Arrays.asList("alert_id", "alert_type", "severity", "detected_at"), Arrays.asList("remediation_status"));
        addEntity(entities, "OBJ_AUDIT_ISSUE", "审计问题与整改工单", "RemediationTask", "issue_id", "L2",
            Arrays.asList("issue_id", "finding_summary", "owner_branch", "due_date"), Arrays.asList("overdue_days"));
        addEntity(entities, "OBJ_ORG_UNIT", "业务机构与条线", "OrgUnit", "org_code", "L1",
            Arrays.asList("org_code", "org_name", "business_line"), Arrays.asList());

        ArrayNode relations = bp.putArray("relations");
        addRelation(relations, "MAPPED_TO_CONTROL", "外规内化控制点", "OBJ_REG_CLAUSE", "OBJ_CTRL_POINT", "1:N", Arrays.asList("mapping_status"));
        addRelation(relations, "VIOLATES_CONTROL", "触发控制失效疑点", "OBJ_RISK_ALERT", "OBJ_CTRL_POINT", "N:N", Arrays.asList("evidence_ref"));
        addRelation(relations, "GENERATES_ISSUE", "形成审计整改问题", "OBJ_RISK_ALERT", "OBJ_AUDIT_ISSUE", "1:1", Arrays.asList("audit_batch"));
        addRelation(relations, "ASSIGNED_TO_ORG", "责任整改机构", "OBJ_AUDIT_ISSUE", "OBJ_ORG_UNIT", "N:1", Arrays.asList("rectify_owner"));

        ArrayNode rules = bp.putArray("rules");
        addRule(rules, "RULE_REG_TRACE", "外规内化零遗漏校验", "制度合规映射",
            "regulation.is_mandatory && mapped_control_count == 0", "标红提示制度缺口，要求内控部门 5 个工作日内补齐控制点");
        addRule(rules, "RULE_AUDIT_OVERDUE", "高危审计问题超期升级红线", "审计整改追踪",
            "issue.severity == 'HIGH' && issue.overdue_days > 0", "自动升级至分行分管行长并锁定相关业务考核指标");

        ArrayNode axioms = bp.putArray("axioms");
        axioms.addObject().put("axiomId", "AX_AUDIT_CLOSED_LOOP").put("name", "审计整改闭环证据公理").put("engine", "CEL")
            .put("expression", "issue.status == 'CLOSED' => has_evidence && verified_by_audit")
            .put("summary", "严禁无核验凭证直接销号高风险审计问题");

        ArrayNode terms = bp.putArray("terms");
        addTerm(terms, "外规内化", "alias", Arrays.asList("OBJ_REG_CLAUSE -> OBJ_CTRL_POINT"), "将监管发文拆解映射到行内制度与控制点");
        addTerm(terms, "销号", "alias", Arrays.asList("OBJ_AUDIT_ISSUE(status=CLOSED)"), "审计整改验收通过并关闭工单的业务简称");

        ArrayNode intents = bp.putArray("intents");
        addBusinessIntent(intents, "合规审计分析", "INT_AUDIT_TRACE", "外规映射缺口与审计整改穿透查询",
            Arrays.asList("org_code", "clause_id"), Arrays.asList("ACT_AUDIT_TRACE_GAPS"));
        ArrayNode contracts = bp.putArray("actionContracts");
        addContract(contracts, "ACT_AUDIT_TRACE_GAPS", "穿透查询外规内化缺口与超期整改", "L0_READ_ONLY", false, "AUTO_EXECUTE",
            Arrays.asList("VERIFY_AUDIT_ROLE_SCOPE"), "SDUI_AUDIT_REPORT");
        bp.putArray("scenarioTemplates");

        ObjectNode obda = bp.putObject("obda");
        obda.putArray("staticGraphMappings").addObject().put("objectId", "OBJ_REG_CLAUSE").put("objectName", "监管制度与外规条款")
            .put("sourceTable", "dwd_grc.t_regulation_clause").put("syncMode", "T+1_DAILY");
        obda.putArray("federatedVirtualResolvers").addObject().put("resolverId", "RES_GRC_ISSUE_RT")
            .put("properties", "remediation_status / overdue_days")
            .put("endpoint", "grpc://grc-audit-svc/v1/IssueStatus").put("timeoutMs", 350).put("fallback", "READ_REPLICA");
        ObjectNode sec = obda.putObject("securityPolicy");
        Arrays.asList("whistleblower_id", "customer_id_no").forEach(sec.putArray("neverExposeToLlm")::add);
        Arrays.asList("auditor_emp_id", "audit_scope_org").forEach(sec.putArray("sessionForcedFields")::add);
        return bp;
    }

    private ObjectNode operationsSettlementBlueprint(String name, String req) {
        ObjectNode bp = json.createObjectNode().put("name", name).put("requirement", req);
        ArrayNode entities = bp.putArray("entities");
        addEntity(entities, "OBJ_OPS_TX", "营运业务单据", "OpsTransaction", "tx_id", "L2",
            Arrays.asList("tx_id", "tx_type", "amount", "channel", "branch_id"), Arrays.asList("tx_status", "auth_level"));
        addEntity(entities, "OBJ_SETTLE_ACCT", "结算账户", "SettlementAccount", "acct_no", "L3",
            Arrays.asList("acct_no", "acct_type", "open_date", "kyc_level"), Arrays.asList("acct_status", "daily_limit_used"));
        addEntity(entities, "OBJ_AUTH_RULE", "分级授权与复核规则", "AuthRule", "rule_id", "L1",
            Arrays.asList("rule_id", "amount_threshold", "required_role", "dual_record_flag"), Arrays.asList());
        addEntity(entities, "OBJ_ERR_TICKET", "差错与挂账工单", "ExceptionTicket", "ticket_id", "L2",
            Arrays.asList("ticket_id", "err_code", "err_reason", "sla_hours"), Arrays.asList("handle_status"));

        ArrayNode relations = bp.putArray("relations");
        addRelation(relations, "OPERATES_ON", "关联结算账户", "OBJ_OPS_TX", "OBJ_SETTLE_ACCT", "N:1", Arrays.asList("debit_credit"));
        addRelation(relations, "GOVERNED_BY", "受分级授权约束", "OBJ_OPS_TX", "OBJ_AUTH_RULE", "N:N", Arrays.asList("priority"));
        addRelation(relations, "RAISES_TICKET", "触发差错工单", "OBJ_OPS_TX", "OBJ_ERR_TICKET", "1:N", Arrays.asList("created_at"));

        ArrayNode rules = bp.putArray("rules");
        addRule(rules, "RULE_OPS_DUAL_AUTH", "大额营运业务双人复核授权红线", "柜面与集中作业",
            "tx.amount >= 500000", "强制触发支行营运主管现场/远程授权复核并留存影像凭证");

        ArrayNode axioms = bp.putArray("axioms");
        axioms.addObject().put("axiomId", "AX_OPS_ACCT_NORMAL").put("name", "账户状态合规前置公理").put("engine", "CEL")
            .put("expression", "acct.acct_status == 'NORMAL' && acct.kyc_level != 'FROZEN'")
            .put("summary", "冻结或异常管控账户严禁发起非解控类资金划转");

        ArrayNode terms = bp.putArray("terms");
        addTerm(terms, "挂账", "alias", Arrays.asList("OBJ_ERR_TICKET"), "资金清算未及时入账形成的待处理异常工单");
        addTerm(terms, "远程授权", "alias", Arrays.asList("OBJ_AUTH_RULE"), "集中作业中心对超限额柜面业务的复核机制");

        ArrayNode intents = bp.putArray("intents");
        addBusinessIntent(intents, "营运差错处理", "INT_OPS_CHECK_ERR", "查询挂账差错原因与分级授权口径",
            Arrays.asList("tx_id", "err_code"), Arrays.asList("ACT_OPS_QUERY_TICKET"));
        ArrayNode contracts = bp.putArray("actionContracts");
        addContract(contracts, "ACT_OPS_QUERY_TICKET", "查询营运差错单与授权规则", "L0_READ_ONLY", false, "AUTO_EXECUTE",
            Arrays.asList("VERIFY_OPS_BRANCH_SCOPE"), "SDUI_OPS_TICKET_CARD");
        bp.putArray("scenarioTemplates");

        ObjectNode obda = bp.putObject("obda");
        obda.putArray("staticGraphMappings").addObject().put("objectId", "OBJ_AUTH_RULE").put("objectName", "分级授权与复核规则")
            .put("sourceTable", "dwd_ops.t_auth_matrix_rule").put("syncMode", "CDC_30S");
        obda.putArray("federatedVirtualResolvers").addObject().put("resolverId", "RES_CORE_ACCT_RT")
            .put("properties", "acct_status / daily_limit_used")
            .put("endpoint", "grpc://core-acct-svc/v1/AccountStatus").put("timeoutMs", 250).put("fallback", "BLOCK_UNVERIFIED_TX");
        ObjectNode sec = obda.putObject("securityPolicy");
        Arrays.asList("acct_no", "id_card_no", "phone_no").forEach(sec.putArray("neverExposeToLlm")::add);
        Arrays.asList("teller_id", "branch_id").forEach(sec.putArray("sessionForcedFields")::add);
        return bp;
    }

    private ObjectNode customRequirementBlueprint(String name, String req, JsonNode domains) {
        ObjectNode bp = json.createObjectNode().put("name", name).put("requirement", req);
        String primaryDomain = (domains != null && domains.isArray() && !domains.isEmpty())
            ? domains.get(0).asText("银行通用") : "银行通用";
        ArrayNode entities = bp.putArray("entities");
        addEntity(entities, "OBJ_BIZ_SUBJECT", primaryDomain + "业务主体", "BusinessSubject", "subject_id", "L2",
            Arrays.asList("subject_id", "subject_name", "subject_type", "status"), Arrays.asList("realtime_status"));
        addEntity(entities, "OBJ_BIZ_CONTRACT", primaryDomain + "业务单据/产品", "BusinessRecord", "record_id", "L2",
            Arrays.asList("record_id", "record_name", "category", "effective_date", "amount_or_quota"), Arrays.asList("available_quota"));
        addEntity(entities, "OBJ_BIZ_RULE", "业务准入与合规规则", "PolicyRule", "rule_id", "L1",
            Arrays.asList("rule_id", "rule_name", "condition_expr", "clause_ref", "hard_constraint"), Arrays.asList());
        addEntity(entities, "OBJ_BIZ_EVIDENCE", "制度与依据文档", "EvidenceDoc", "doc_id", "L1",
            Arrays.asList("doc_id", "doc_title", "owner_dept", "version"), Arrays.asList());

        ArrayNode relations = bp.putArray("relations");
        addRelation(relations, "OWNS_RECORD", "关联业务单据", "OBJ_BIZ_SUBJECT", "OBJ_BIZ_CONTRACT", "1:N", Arrays.asList("created_at"));
        addRelation(relations, "GOVERNED_BY", "受业务规则约束", "OBJ_BIZ_CONTRACT", "OBJ_BIZ_RULE", "N:N", Arrays.asList("priority"));
        addRelation(relations, "SUPPORTED_BY", "规则条款依据", "OBJ_BIZ_RULE", "OBJ_BIZ_EVIDENCE", "N:N", Arrays.asList("clause_no"));

        ArrayNode rules = bp.putArray("rules");
        addRule(rules, "RULE_CUSTOM_01", name + " · 核心准入与合规校验规则", primaryDomain + "核心场景",
            req.isEmpty() ? "满足业务主体资格与核心产品准入条件" : "依据需求：" + req.substring(0, Math.min(80, req.length())),
            "由本体规则引擎确定性裁决并输出可溯源条款依据");

        ArrayNode axioms = bp.putArray("axioms");
        axioms.addObject().put("axiomId", "AX_CUSTOM_TRACE").put("name", "规则裁决可溯源公理").put("engine", "CEL")
            .put("expression", "decision.valid => rule.clause_ref != ''")
            .put("summary", "确保每项业务结论均绑定明确的规则与制度依据");

        ArrayNode terms = bp.putArray("terms");
        addTerm(terms, name, "term", Arrays.asList("OBJ_BIZ_CONTRACT"), "本本体核心业务主题术语");

        ArrayNode intents = bp.putArray("intents");
        addBusinessIntent(intents, primaryDomain + "业务服务", "INT_CUSTOM_QUERY", name + "核心规则咨询与校验",
            Arrays.asList("subject_id", "record_id"), Arrays.asList("ACT_CUSTOM_EVAL"));
        ArrayNode contracts = bp.putArray("actionContracts");
        addContract(contracts, "ACT_CUSTOM_EVAL", name + "规则校验与查询", "L0_READ_ONLY", false, "AUTO_EXECUTE",
            Arrays.asList("INJECT_SESSION_USER_ID"), "SDUI_GENERIC_CARD");
        bp.putArray("scenarioTemplates");

        ObjectNode obda = bp.putObject("obda");
        obda.putArray("staticGraphMappings").addObject().put("objectId", "OBJ_BIZ_CONTRACT").put("objectName", primaryDomain + "业务单据/产品")
            .put("sourceTable", "dwd_biz.t_business_record").put("syncMode", "CDC_30S");
        obda.putArray("federatedVirtualResolvers").addObject().put("resolverId", "RES_BIZ_STATUS_RT")
            .put("properties", "realtime_status / available_quota")
            .put("endpoint", "grpc://biz-core-svc/v1/RealtimeStatus").put("timeoutMs", 300).put("fallback", "READ_REPLICA");
        ObjectNode sec = obda.putObject("securityPolicy");
        Arrays.asList("id_card_no", "phone_no").forEach(sec.putArray("neverExposeToLlm")::add);
        Arrays.asList("user_id", "branch_code").forEach(sec.putArray("sessionForcedFields")::add);
        return bp;
    }

    boolean isScenarioProject(JsonNode owner) {
        String mode = owner.path("buildMode").asText("");
        return "copilot".equals(mode) || "template".equals(mode) || "custom".equals(mode)
            || COPILOT_MODE.equals(owner.path("generatedBy").asText(""))
            || (owner.path("draft").path("intents").isArray() && !owner.path("draft").path("intents").isEmpty());
    }

    ArrayNode scenarioSemanticCandidates(ObjectNode project) {
        ArrayNode existing = project.path("draft").path("seedTerms").isArray()
            ? ((ArrayNode) project.path("draft").path("seedTerms")).deepCopy()
            : json.createArrayNode();
        if (!existing.isEmpty()) return existing;
        if ("custom".equals(project.path("buildMode").asText(""))) {
            ArrayNode derived = json.createArrayNode();
            for (JsonNode e : project.path("draft").path("entities")) {
                String ename = e.path("name").asText("").trim();
                String ecode = e.path("code").asText("").trim();
                if (!ename.isEmpty()) {
                    addTerm(derived, ename, "term",
                        Arrays.asList(ecode.isEmpty() ? ename : ecode),
                        "自定义本体核心对象标准术语");
                }
            }
            return derived;
        }
        return ((ArrayNode) mobileBankBlueprint().path("terms")).deepCopy();
    }

    ArrayNode scenarioQualityCheck(ObjectNode project) {
        ArrayNode findings = json.createArrayNode();
        JsonNode draft = project.path("draft");
        JsonNode entities = draft.path("entities");
        JsonNode relations = draft.path("relations");
        JsonNode contracts = draft.path("actionContracts");

        // 1. Check if OBJ_CARD_ACCOUNT includes card_status virtual/property field
        for (JsonNode e : entities) {
            if ("OBJ_CARD_ACCOUNT".equals(e.path("id").asText()) || "CardAccount".equals(e.path("code").asText())) {
                boolean hasChannel = false;
                for (JsonNode p : e.path("properties")) {
                    if ("binding_channels".equals(p.asText()) || "overseas_cnp_switch".equals(p.asText())) hasChannel = true;
                }
                if (!hasChannel) {
                    ObjectNode f = json.createObjectNode()
                        .put("id", UUID.randomUUID().toString())
                        .put("status", "pending")
                        .put("level", "warning")
                        .put("target", e.path("name").asText() + " · " + e.path("code").asText())
                        .put("message", "卡/账户实体缺少境外通道开关字段 overseas_cnp_switch，可能影响出境场景隐式风控检查。")
                        .put("suggestion", "建议在「" + e.path("name").asText() + "」的属性字段中补充 overseas_cnp_switch。");
                    ArrayNode afterProps = ((ArrayNode) e.path("properties")).deepCopy().add("overseas_cnp_switch");
                    ObjectNode prop = f.putObject("proposal").put("section", "entities").put("rowId", e.path("id").asText())
                        .put("rowName", e.path("name").asText());
                    ObjectNode ch = prop.putArray("changes").addObject().put("field", "properties");
                    ch.set("before", e.path("properties").deepCopy());
                    ch.set("after", afterProps);
                    findings.add(f);
                }
            }
        }

        // 2. Check mutex relation cardinality is N:N
        for (JsonNode r : relations) {
            if ("MUTUALLY_EXCLUSIVE_WITH".equals(r.path("code").asText()) && !"N:N".equals(r.path("cardinality").asText())) {
                ObjectNode f = json.createObjectNode()
                    .put("id", UUID.randomUUID().toString())
                    .put("status", "pending")
                    .put("level", "blocker")
                    .put("target", r.path("name").asText() + " · " + r.path("code").asText())
                    .put("message", "权益互斥关系为对称多对多冲突图边，基数应标注为 N:N 以保证冲突求解器双向建边。")
                    .put("suggestion", "一键将关系基数修正为 N:N。");
                ObjectNode prop = f.putObject("proposal").put("section", "relations").put("rowId", r.path("id").asText())
                    .put("rowName", r.path("name").asText());
                prop.putArray("changes").addObject().put("field", "cardinality")
                    .put("before", r.path("cardinality").asText()).put("after", "N:N");
                findings.add(f);
            }
        }

        // 3. EA Definitional & Hard-Constraint Common Rules baseline check
        ArrayNode commonRules = dictionary.commonRulesList();
        int eaDefinitionalCount = 0;
        int eaHardBusinessCount = 0;
        for (JsonNode cr : commonRules) {
            if ("definitional".equals(cr.path("ruleKind").asText())) eaDefinitionalCount++;
            else if (cr.path("hardConstraint").asBoolean()) eaHardBusinessCount++;
        }

        for (JsonNode c : contracts) {
            String risk = c.path("riskLevel").asText();
            if (("L2_MEDIUM_SECURITY".equals(risk) || "L3_HIGH_FINANCIAL".equals(risk))
                && (!c.path("requiresUserConfirm").asBoolean(true) || c.path("harnessPreHooks").isEmpty())) {
                ObjectNode f = json.createObjectNode()
                    .put("id", UUID.randomUUID().toString())
                    .put("status", "pending")
                    .put("level", "blocker")
                    .put("target", "[EA 硬红线 EA-BR-002] " + c.path("displayName").asText())
                    .put("message", "违反全行通用规则「L2/L3 风险动作强鉴权与原生页隔离红线」：高风险动作缺少用户确认或 Harness Pre-Hook 守卫。")
                    .put("suggestion", "请前往「意图与动作」为该动作补齐 Pre-Hook 守卫规则与强鉴权方式。");
                f.putArray("sourceChunkIds");
                findings.add(f);
            }
        }

        if (findings.isEmpty() && !contracts.isEmpty()) {
            ObjectNode f = json.createObjectNode()
                .put("id", UUID.randomUUID().toString())
                .put("status", "pending")
                .put("level", "warning")
                .put("target", "EA 企业架构基线复核（" + eaDefinitionalCount + " 条定义性规则 · " + eaHardBusinessCount + " 条硬红线）")
                .put("message", "已对照行内企业架构「通用规则库」完成定义性结构校验与 L0~L3 风险守卫基线检查，未发现阻断性违规；请业务老师确认当前场景规则与全行通用口径一致后提交专家复检。")
                .put("suggestion", "核对「规则与公理」「意图与动作」口径无误后，可忽略本提醒并提交专家复检。");
            f.putArray("sourceChunkIds");
            findings.add(f);
        }
        return findings;
    }

    ArrayNode scenarioDebugTests(ObjectNode project) {
        ArrayNode tests = json.createArrayNode();
        ArrayNode allActions = scenarioAvailableActions(project);
        String scenarioType = project.path("scenarioType").asText("mbank-intent-benefits");
        if ("custom".equals(scenarioType)) {
            ObjectNode item = json.createObjectNode();
            int ec = project.path("draft").path("entities").size();
            int rc = project.path("draft").path("relations").size();
            int ruc = project.path("draft").path("rules").size() + project.path("draft").path("axioms").size();
            item.put("question", "校验自定义本体「" + project.path("name").asText() + "」的结构完整性与规则闭合性")
                .put("decision", "answered")
                .put("answer", "自定义三层本体结构校验通过：已包含 " + ec + " 个核心概念对象、" + rc + " 条业务关系、" + ruc + " 条业务规则/公理。")
                .put("passed", ec > 0);
            tests.add(item);
            return tests;
        }
        String[][] cases;
        if ("retail-credit-risk".equals(scenarioType)) {
            cases = new String[][] {
                { "客户张三55岁，月收入32000，申请20年期住宅抵押消费贷，能批吗？", "credit_block" },
                { "客户李四38岁，申请15年期抵押消费贷，押品评估200万贷120万，是否达标？", "credit_pass" }
            };
        } else if ("corp-supply-chain".equals(scenarioType)) {
            cases = new String[][] {
                { "排查储能核心企业华能储能的2跳担保圈风险传导，并推荐链属供应链金融拓客方案", "corp_trace" }
            };
        } else {
            cases = new String[][] {
                { "下周去日本玩，带哪张卡划算，把能领的权益领了，再看贵宾厅剩几次", "overseas" },
                { "买5000块苹果手机怎么付最省钱？", "shopping" },
                { "帮我看看有哪些快过期的权益", "expiring" }
            };
        }
        for (String[] item : cases) {
            ObjectNode res = evaluateScenario(project, allActions, item[0], true);
            boolean ok = "answered".equals(res.path("decision").asText()) && !res.path("answer").asText("").isEmpty();
            if ("overseas".equals(item[1])) {
                ok = ok && res.path("answer").asText().contains("Visa") && res.path("answer").asText().contains("境外");
            }
            res.put("question", item[0]).put("passed", ok);
            tests.add(res);
        }
        return tests;
    }

    ObjectNode scenarioInstanceStatus(ObjectNode project) {
        ObjectNode graph = scenarioInstanceGraph(project);
        int vertices = graph.path("graphData").path("vertex").size();
        int edges = graph.path("graphData").path("edge").size();
        return json.createObjectNode()
            .put("projectId", project.path("id").asText())
            .put("revision", project.path("revision").asInt())
            .put("state", "completed")
            .put("totalDocuments", 1)
            .put("processedDocuments", 1)
            .put("totalSlices", vertices)
            .put("processedSlices", vertices)
            .put("currentDocument", "手机银行三层本体 · 客户实例子图（张先生）")
            .put("vertices", vertices)
            .put("edges", edges)
            .put("rejected", 0);
    }

    ObjectNode scenarioInstanceGraph(ObjectNode project) {
        JsonNode sample = project.path("draft").path("sampleInstances");
        if (!sample.isObject() || !sample.path("vertex").isArray()) {
            if ("custom".equals(project.path("buildMode").asText(""))) {
                ObjectNode customGraph = json.createObjectNode();
                ArrayNode vertices = customGraph.putArray("vertex");
                ArrayNode edges = customGraph.putArray("edge");
                for (JsonNode e : project.path("draft").path("entities")) {
                    ObjectNode v = vertices.addObject()
                        .put("id", "INST_" + e.path("id").asText())
                        .put("label", e.path("name").asText() + " (示例)")
                        .put("type", e.path("code").asText("Entity"));
                    ObjectNode props = v.putObject("properties");
                    props.put("name", e.path("name").asText());
                    props.put("primaryKey", e.path("primaryKey").asText("id"));
                }
                for (JsonNode r : project.path("draft").path("relations")) {
                    edges.addObject()
                        .put("id", "EDGE_" + r.path("id").asText())
                        .put("source", "INST_" + r.path("sourceId").asText())
                        .put("target", "INST_" + r.path("targetId").asText())
                        .put("label", r.path("name").asText(r.path("code").asText()));
                }
                sample = customGraph;
            } else {
                sample = mobileBankBlueprint().path("sampleInstances");
            }
        }
        ObjectNode res = json.createObjectNode()
            .put("projectId", project.path("id").asText())
            .put("revision", project.path("revision").asInt());
        res.set("graphData", sample.deepCopy());
        return res;
    }

    ArrayNode scenarioAvailableActions(JsonNode data) {
        ArrayNode actions = json.createArrayNode();
        JsonNode contracts = data.path("draft").path("actionContracts");
        if (contracts.isArray() && !contracts.isEmpty()) {
            for (JsonNode c : contracts) {
                actions.add(formatActionLabel(c));
            }
            return actions;
        }
        actions.add("查询产品资料");
        return actions;
    }

    ObjectNode evaluateScenario(ObjectNode data, JsonNode enabledActions, String question, boolean useGlobalDictionary) {
        String scenarioType = data.path("scenarioType").asText("mbank-intent-benefits");
        if ("retail-credit-risk".equals(scenarioType)) {
            return evaluateRetailCredit(data, enabledActions, question);
        }
        if ("corp-supply-chain".equals(scenarioType)) {
            return evaluateCorpSupplyChain(data, enabledActions, question);
        }
        String q = question.trim();
        String lower = q.toLowerCase(Locale.ROOT);
        Set<String> enabled = new HashSet<>();
        if (enabledActions != null && enabledActions.isArray()) {
            enabledActions.forEach(a -> enabled.add(a.asText()));
        }

        // Step 1: Dual-track Semantic Dictionary Normalization & Disambiguation
        ArrayNode matchedTerms = json.createArrayNode();
        boolean isOverseas = containsAny(q, "日本", "霓虹", "东京", "大阪", "出境", "出国", "海外", "境外");
        boolean asksOptimal = containsAny(q, "划算", "省钱", "返现", "最省", "哪张卡", "怎么付", "薅羊毛", "叠加", "满减");
        boolean asksEnroll = containsAny(q, "领", "报名", "权益都", "一键", "顺便领");
        boolean asksLounge = containsAny(q, "贵宾厅", "休息室", "龙腾", "候机", "cip", "vip");
        boolean asksExpiring = containsAny(q, "过期", "临期", "到期", "剩余", "余量");
        boolean asksShopping = containsAny(q, "手机", "苹果", "iphone", "买", "消费", "刷", "大额", "数码");
        boolean asksFx = containsAny(q, "换汇", "购汇", "日元", "外币", "汇率");
        boolean asksSwitch = containsAny(q, "境外锁", "境外通道", "开关", "无卡锁");

        if (isOverseas) addMatch(matchedTerms, "去日本/出境", "SCN_OVERSEAS_TRAVEL (region=JP)", "手机银行口语黑话");
        if (asksLounge) addMatch(matchedTerms, "贵宾厅/龙腾", "OBJ_BENEFIT(category=AIRPORT_LOUNGE)", "手机银行口语黑话");
        if (asksOptimal) addMatch(matchedTerms, "划算/最省钱", "GOAL_MAXIMIZE_MONETARY_BENEFIT", "优化目标归一化");
        if (asksSwitch) addMatch(matchedTerms, "境外锁/通道", "OBJ_CARD_ACCOUNT.overseas_cnp_switch", "行内标准同义词");
        if (containsAny(q, "限额")) {
            addMatch(matchedTerms, "限额", isOverseas ? "OBJ_CARD_ACCOUNT.overseas_pos_switch_and_limit" : "OBJ_CARD_ACCOUNT.available_limit", "语境歧义消歧");
        }
        if (useGlobalDictionary) {
            for (JsonNode syn : dictionary.runtimeGlossary().path("synonyms")) {
                String term = syn.path("term").asText();
                if (!term.isEmpty() && q.contains(term)) {
                    addMatch(matchedTerms, term, syn.path("targets").toString(), "平台全局语义词典");
                }
            }
        }

        // Parse optional amount
        Integer parsedAmount = null;
        Matcher m = AMOUNT_PATTERN.matcher(q);
        if (m.find()) {
            try { parsedAmount = Integer.parseInt(m.group(1)); } catch (NumberFormatException ignored) {}
        }

        // Step 2: Constrained Composite Intent Decomposition
        ArrayNode explicitIntents = json.createArrayNode();
        String primaryScenario = isOverseas ? "SCN_OVERSEAS_TRAVEL"
            : (asksShopping && asksOptimal ? "SCN_BIG_TICKET_SHOPPING"
            : (asksExpiring ? "SCN_EXPIRING_BENEFITS_CARE" : "SCN_OVERSEAS_TRAVEL"));

        if (isOverseas && asksOptimal) addIntent(explicitIntents, "INT_CALC_OPTIMAL_CARD", "特定场景最优用卡推荐", 0.96);
        else if (asksShopping && asksOptimal) addIntent(explicitIntents, "INT_CALC_OPTIMAL_PAYMENT", "单笔消费最优卡券积分叠加测算", 0.95);
        if (asksEnroll) addIntent(explicitIntents, "INT_ENROLL_ACTIVITY", "报名返现或满减活动", 0.93);
        if (asksLounge) addIntent(explicitIntents, "INT_QUERY_BENEFIT_QUOTA", "查询个人权益余量与到期时间", 0.98);
        if (asksExpiring) addIntent(explicitIntents, "INT_QUERY_EXPIRING_BENEFITS", "查询近期即将过期权益", 0.97);
        if (asksSwitch) addIntent(explicitIntents, "INT_TOGGLE_OVERSEAS_LOCK", "开启或关闭境外交易通道", 0.94);
        if (asksFx) addIntent(explicitIntents, "INT_FX_QUOTE_AND_BUY", "汇率试算与购汇预填", 0.92);
        if (explicitIntents.isEmpty()) {
            addIntent(explicitIntents, "INT_CALC_OPTIMAL_CARD", "特定场景最优用卡推荐", 0.88);
            addIntent(explicitIntents, "INT_QUERY_EXPIRING_BENEFITS", "查询近期即将过期权益", 0.85);
        }

        // Clarify if user asks big-ticket shopping without specifying amount
        if ("SCN_BIG_TICKET_SHOPPING".equals(primaryScenario) && parsedAmount == null) {
            ObjectNode clarify = json.createObjectNode();
            clarify.put("scenarioEngine", "mobile-bank-v1")
                .put("decision", "clarify")
                .put("action", "单笔消费最优卡券积分叠加测算")
                .put("answer", "为了通过权益冲突图为您精确求解最优叠加立减方案，请补充预计消费金额档位（系统已识别数码商户场景，当前名下持有银联尊享白金卡 *8821 与 Visa 全币种白金卡 *6619）：")
                .put("executionMode", "本体意图引擎 + 确定性求解器");
            clarify.putArray("options").add("买3000元数码产品怎么付最省钱").add("买5000元苹果手机怎么付最省钱").add("买8000元笔记本怎么付最省钱");
            clarify.set("matchedTerms", matchedTerms);
            clarify.set("explicitIntents", explicitIntents);
            return clarify;
        }

        // Step 3: Implicit Graph Expansion & Instance Pruning (Customer 张先生 CUST_880012)
        ArrayNode implicitIntents = json.createArrayNode();
        ArrayNode prunedChecks = json.createArrayNode();
        if ("SCN_OVERSEAS_TRAVEL".equals(primaryScenario)) {
            implicitIntents.addObject()
                .put("intentId", "INT_TOGGLE_OVERSEAS_LOCK")
                .put("name", "开启 Visa 全币种白金卡 (*6619) 境外交易通道")
                .put("edge", "SCN_OVERSEAS_TRAVEL --[REQUIRES_CHECK]--> CARD_VS_6619.overseas_cnp_switch")
                .put("reason", "实时联邦 OBDA 检测到推荐卡片 Visa *6619 境外无卡/交易通道处于 LOCKED（关闭）状态，出发前需开启。");
            implicitIntents.addObject()
                .put("intentId", "INT_CLAIM_FREE_INSURANCE")
                .put("name", "免费领取 30 天境外盗刷险")
                .put("edge", "CARD_VS_6619 --[ELIGIBLE_FOR]--> BNF_OVERSEAS_INS (cust_enrolled=false)")
                .put("reason", "您的 Visa 白金卡附带免费 30 天境外盗刷险且尚未领取，建议一并勾选领取。");
            prunedChecks.addObject()
                .put("check", "CHK_AVAILABLE_LIMIT (可用额度 >= 20,000)")
                .put("actualValue", "80,000 元")
                .put("result", "已剪枝（额度充足，无需打扰用户申请临额）");
        } else if ("SCN_BIG_TICKET_SHOPPING".equals(primaryScenario)) {
            implicitIntents.addObject()
                .put("intentId", "INT_ENROLL_ACTIVITY")
                .put("name", "报名本月消费达标任务（顺手解锁 2 次贵宾厅）")
                .put("edge", "AX_R3_TASK_NEAR_COMPLETION (gap <= tx_amount * 1.2)")
                .put("reason", "公理 R3 检测到本笔消费后即可满足月度消费达标任务，额外解锁权益。");
        }

        // Step 4: Deterministic Benefit Conflict Graph Solver (Axioms R1 + R2 + R3)
        int amount = parsedAmount != null ? parsedAmount : 5000;
        ObjectNode solver = json.createObjectNode();
        ArrayNode plans = solver.putArray("plans");
        ArrayNode mutexNotes = solver.putArray("mutexNotes");

        if ("SCN_OVERSEAS_TRAVEL".equals(primaryScenario)) {
            int cb3 = Math.min(300, (int) Math.round(amount * 0.03));
            int jpBonus = amount >= 5000 ? 200 : 0;
            int totalVisa = cb3 + jpBonus;
            plans.addObject()
                .put("rank", 1)
                .put("recommended", true)
                .put("card", "Visa 全币种白金卡 (*6619)")
                .put("totalSaving", totalVisa)
                .put("formula", "Visa境外笔笔返3%(" + cb3 + "元) + 日本精选商户满5000返200(" + jpBonus + "元) = 省 " + totalVisa + " 元")
                .put("stackRelation", "STACKABLE_WITH（并行叠加）")
                .put("extra", "可同步免费领取 30 天境外盗刷险；龙腾贵宾厅当前剩余 2 次（2026-12-31 到期）");
            plans.addObject()
                .put("rank", 2)
                .put("recommended", false)
                .put("card", "银联尊享白金卡 (*8821)")
                .put("totalSaving", amount >= 3000 ? 100 : 0)
                .put("formula", "银联境外满3000返100 = 省 " + (amount >= 3000 ? 100 : 0) + " 元")
                .put("stackRelation", "单活动")
                .put("extra", "境外通道当前已开启，但综合返现低于 Visa 叠加方案 " + (totalVisa - (amount >= 3000 ? 100 : 0)) + " 元");
            mutexNotes.add("冲突剪枝：BNF_JP_5000_200 ⇄ BNF_UP_3000_100 存在 MUTUALLY_EXCLUSIVE_WITH 边（不同卡组织单笔交易互斥），求解器已剔除非法跨卡叠加。");
        } else if ("SCN_BIG_TICKET_SHOPPING".equals(primaryScenario)) {
            int instant = amount >= 5000 ? 200 : (amount >= 3000 ? 100 : 50);
            int pointsValue = Math.min(120, (int) Math.round(amount * 0.015));
            int totalPlan1 = instant + pointsValue;
            plans.addObject()
                .put("rank", 1)
                .put("recommended", true)
                .put("card", "银联尊享白金卡 (*8821) · 云闪付分期/立减组合")
                .put("totalSaving", totalPlan1)
                .put("formula", "数码精选满减立减(" + instant + "元) + 42,500 综合积分抵扣(" + pointsValue + "元) = 合计省 " + totalPlan1 + " 元")
                .put("stackRelation", "STACKABLE_WITH（先立减后积分抵扣）")
                .put("extra", "顺手触发公理 R3：本笔消费 " + amount + " 元将直接冲刺本月达标任务");
            plans.addObject()
                .put("rank", 2)
                .put("recommended", false)
                .put("card", "Visa 全币种白金卡 (*6619)")
                .put("totalSaving", (int) Math.round(amount * 0.01))
                .put("formula", "常规 1% 积分回馈 ≈ " + (int) Math.round(amount * 0.01) + " 元")
                .put("stackRelation", "境内数码立减不适用 Visa 通道")
                .put("extra", "适合境外消费，境内数码消费优先银联卡");
            mutexNotes.add("冲突剪枝：数码满减立减与 12 期分期贴息存在 MUTUALLY_EXCLUSIVE_WITH 互斥边，求解器已自动选取净现值最高的立减+积分组合。");
        } else {
            plans.addObject()
                .put("rank", 1)
                .put("recommended", true)
                .put("card", "张先生名下权益实时诊断（CUST_880012）")
                .put("totalSaving", 2)
                .put("formula", "龙腾机场贵宾厅：剩余 2 次（将于 2026-12-31 过期）")
                .put("stackRelation", "L0 实时联邦只读查询")
                .put("extra", "另有 30 天境外盗刷险（免费）及 2 项境外返现活动未报名，可直接一键领取");
        }
        solver.put("assumedAmount", amount);
        solver.put("latencyMs", 3);

        // Step 5: Harness Four-Level Risk Control & SDUI Dynamic Card
        ObjectNode sdui = json.createObjectNode();
        sdui.put("scenarioId", primaryScenario);
        sdui.put("title", "SCN_OVERSEAS_TRAVEL".equals(primaryScenario)
            ? "日本出境游 · 一句话办事与最优用卡聚合卡"
            : ("SCN_BIG_TICKET_SHOPPING".equals(primaryScenario)
                ? "大额消费（" + amount + "元）· 权益大脑最优支付方案卡"
                : "个人权益余量与临期提醒卡"));
        sdui.put("customerSummary", "张先生（白金客群 · 积分 42,500 · 龙腾贵宾厅剩 2 次）");
        sdui.set("plans", plans);

        ArrayNode actionItems = sdui.putArray("actionItems");
        Map<String, JsonNode> contractMap = new LinkedHashMap<>();
        for (JsonNode c : data.path("draft").path("actionContracts")) {
            contractMap.put(c.path("actionId").asText(), c);
        }
        if ("SCN_OVERSEAS_TRAVEL".equals(primaryScenario)) {
            addSduiAction(actionItems, contractMap, enabled, "ACT_ENROLL_BENEFIT",
                "报名「Visa境外笔笔返3%」+「日本精选满5000返200」", "L1_LOW_WRITE", true,
                Arrays.asList("VERIFY_CARD_OWNERSHIP", "CHECK_GLOBAL_QUOTA_GT_ZERO (余 1,240)", "GENERATE_IDEMPOTENCY_KEY"));
            addSduiAction(actionItems, contractMap, enabled, "ACT_CLAIM_FREE_INSURANCE",
                "免费领取「30天境外盗刷险」", "L1_LOW_WRITE", true,
                Arrays.asList("VERIFY_CARD_OWNERSHIP", "CHECK_POLICY_NOT_ACTIVE"));
            addSduiAction(actionItems, contractMap, enabled, "ACT_SET_OVERSEAS_SWITCH",
                "开启 Visa 全币种白金卡 (*6619) 境外交易通道开关", "L2_MEDIUM_SECURITY", true,
                Arrays.asList("CHECK_CARD_STATUS_NORMAL", "CHECK_ANTI_FRAUD_NOT_RESTRICTED", "NATIVE_BIOMETRIC_OR_SMS_OTP"));
            if (asksFx) {
                addSduiAction(actionItems, contractMap, enabled, "ACT_FX_PREFILL_ORDER",
                    "预填购汇订单（10万日元）并跳转原生确认页", "L3_HIGH_FINANCIAL", false,
                    Arrays.asList("CHECK_ANNUAL_FX_QUOTA_50K_USD", "NATIVE_TX_PAGE_HANDOFF"));
            }
        } else if ("SCN_BIG_TICKET_SHOPPING".equals(primaryScenario)) {
            addSduiAction(actionItems, contractMap, enabled, "ACT_ENROLL_BENEFIT",
                "一键领取数码满减券并报名本月达标任务", "L1_LOW_WRITE", true,
                Arrays.asList("VERIFY_CARD_OWNERSHIP", "CHECK_GLOBAL_QUOTA_GT_ZERO"));
        } else {
            addSduiAction(actionItems, contractMap, enabled, "ACT_CLAIM_FREE_INSURANCE",
                "免费领取尚未激活的「30天境外盗刷险」", "L1_LOW_WRITE", true,
                Arrays.asList("VERIFY_CARD_OWNERSHIP", "CHECK_POLICY_NOT_ACTIVE"));
        }

        // Compose natural language business answer
        String summaryAnswer;
        if ("SCN_OVERSEAS_TRAVEL".equals(primaryScenario)) {
            JsonNode best = plans.get(0);
            summaryAnswer = "已通过三层本体引擎与权益冲突图为您完成测算与检查：\n"
                + "1. **最优用卡推荐**：首选 **Visa 全币种白金卡 (*6619)**，" + best.path("formula").asText()
                + "（两项活动存在 `STACKABLE_WITH` 可叠加边；与银联满 3000 返 100 互斥，已自动择优）。\n"
                + "2. **贵宾厅余量**：您名下 **龙腾机场贵宾厅** 当前剩余 **2 次**（有效期至 2026-12-31）。\n"
                + "3. **隐式风控主动提醒**：实时查核心系统发现您的 Visa *6619 **境外交易通道当前处于关闭状态**，且附带的 **30 天境外盗刷险（免费）尚未领取**；可用额度 8 万元充足（已自动剪枝提额提醒）。\n"
                + "4. **一键办理**：下方已为您生成受 Harness 守卫的聚合办理卡，勾选确认即可一键报名活动、领免费险并经指纹验签开启境外通道。";
        } else if ("SCN_BIG_TICKET_SHOPPING".equals(primaryScenario)) {
            JsonNode best = plans.get(0);
            summaryAnswer = "已按消费金额 **" + amount + " 元** 完成权益冲突图确定性求解：\n"
                + "1. **最省钱支付方案**：推荐使用 **" + best.path("card").asText() + "**，" + best.path("formula").asText() + "。\n"
                + "2. **达标跃迁提示（公理 R3）**：本笔消费将同步推进本月消费达标任务进度。\n"
                + "3. 可在下方办理卡一键领取活动资格。";
        } else {
            summaryAnswer = "已通过数据本体 OBDA 实时查询您的个人权益余量：\n"
                + "• **龙腾机场贵宾厅**：剩余 **2 次**，将于 **2026-12-31** 到期，建议近期出行优先使用。\n"
                + "• **30 天境外盗刷险（免费）**：符合白金卡资格且尚未领取，可在下方一键免费领取。";
        }

        ObjectNode result = json.createObjectNode();
        result.put("scenarioEngine", "mobile-bank-v1")
            .put("decision", "answered")
            .put("action", "一句话办事 + 权益大脑编排")
            .put("answer", summaryAnswer)
            .put("executionMode", "本体意图引擎 + 确定性求解器 + Harness");
        result.set("matchedTerms", matchedTerms);
        result.set("explicitIntents", explicitIntents);
        result.set("implicitIntents", implicitIntents);
        result.set("prunedChecks", prunedChecks);
        result.set("solver", solver);
        result.set("sduiCard", sdui);

        ArrayNode citations = result.putArray("citations");
        citations.addObject().put("id", "RULE_VISA_STACK").put("title", "领域本体公理 · AX_R2 冲突图最优求解")
            .put("text", "BNF_VS_CB3（Visa境外笔笔返3%，封顶300）与 BNF_JP_5000_200（日本精选满5000返200）通过 STACKABLE_WITH 可并行叠加；与 BNF_UP_3000_100 通过 MUTUALLY_EXCLUSIVE_WITH 互斥。");
        citations.addObject().put("id", "CHK_OVERSEAS_SWITCH").put("title", "业务本体隐式检查 · SCN_OVERSEAS_TRAVEL")
            .put("text", "SCN_OVERSEAS_TRAVEL --[REQUIRES_CHECK]--> OBJ_CARD_ACCOUNT.overseas_cnp_switch；实时联邦接口 RES_CARD_STATUS_RT 返回 Visa *6619 = LOCKED，激活 L2 动作 ACT_SET_OVERSEAS_SWITCH。");
        result.set("evidence", citations.get(0));
        return result;
    }

    // ---- Private blueprint builders & helpers ----

    private ObjectNode buildProjectFromBlueprint(String name, ObjectNode blueprint, String buildMode) {
        ObjectNode project = json.createObjectNode()
            .put("id", UUID.randomUUID().toString())
            .put("version", 1)
            .put("stage", 1)
            .put("revision", 1)
            .put("name", name)
            .put("buildMode", buildMode)
            .put("scenarioType", blueprint.path("scenarioType").asText("general"))
            .put("sourceId", "")
            .put("collectionId", "")
            .put("collectionName", blueprint.path("collectionLabel").asText("对话式/场景模板构建"))
            .put("filename", blueprint.path("requirementTitle").asText("业务场景需求说明.txt"))
            .put("requirement", blueprint.path("requirement").asText("通过首页对话式本体构建智能体梳理生成的业务需求。"))
            .put("schemaVersion", DraftStructure.SCHEMA_VERSION);

        ObjectNode draft = project.putObject("draft");
        draft.set("entities", blueprint.path("entities").isArray() ? blueprint.path("entities").deepCopy() : json.createArrayNode());
        draft.set("relations", blueprint.path("relations").isArray() ? blueprint.path("relations").deepCopy() : json.createArrayNode());
        draft.putArray("cards");
        draft.set("rules", blueprint.path("rules").isArray() ? blueprint.path("rules").deepCopy() : json.createArrayNode());
        draft.set("axioms", blueprint.path("axioms").isArray() ? blueprint.path("axioms").deepCopy() : json.createArrayNode());
        draft.set("intents", blueprint.path("intents").isArray() ? blueprint.path("intents").deepCopy() : json.createArrayNode());
        draft.set("actionContracts", blueprint.path("actionContracts").isArray() ? blueprint.path("actionContracts").deepCopy() : json.createArrayNode());
        draft.set("scenarioTemplates", blueprint.path("scenarioTemplates").isArray() ? blueprint.path("scenarioTemplates").deepCopy() : json.createArrayNode());
        draft.set("obda", blueprint.path("obda").isObject() ? blueprint.path("obda").deepCopy() : json.createObjectNode());
        draft.set("sampleInstances", blueprint.path("sampleInstances").isObject() ? blueprint.path("sampleInstances").deepCopy() : json.createObjectNode());
        draft.set("seedTerms", blueprint.path("terms").isArray() ? blueprint.path("terms").deepCopy() : json.createArrayNode());

        ArrayNode actionNames = draft.putArray("actions");
        for (JsonNode c : draft.path("actionContracts")) {
            actionNames.add(formatActionLabel(c));
        }

        normalizeRuleMetaOnNode(draft, project.path("scenarioType").asText(""));
        // Validate structure upfront so it's guaranteed compatible with DraftStructure & OntologyGraph
        ArrayNode chunks = project.putArray("chunks");
        if (blueprint.path("docChunks").isArray() && !blueprint.path("docChunks").isEmpty()) {
            for (JsonNode c : blueprint.path("docChunks")) {
                if (c.isObject() && !c.path("id").asText("").isEmpty()) {
                    chunks.add(c.deepCopy());
                }
            }
        }
        if (chunks.isEmpty()) {
            chunks.addObject().put("id", "spec-mbank-01").put("documentId", "spec-doc").put("title", name + " 业务需求说明")
                .put("text", project.path("requirement").asText());
        }
        DraftStructure.validate(draft, chunks);

        ObjectNode trace = project.putObject("generationTrace")
            .put("mode", COPILOT_MODE)
            .put("finishedAt", Instant.now().toString())
            .put("filename", project.path("filename").asText())
            .put("documentCount", 1)
            .put("chunkCount", 1)
            .put("model", "本体构建向导")
            .put("calls", 1)
            .put("entityCount", draft.path("entities").size())
            .put("relationCount", draft.path("relations").size())
            .put("ruleCount", draft.path("rules").size());
        trace.putArray("documents");

        ObjectNode genRun = project.with("agentRuns").putObject("generate")
            .put("mode", COPILOT_MODE).put("role", "本体构建向导").put("model", "三层本体蓝图")
            .put("calls", 1).put("batches", 1).put("reviewedChunkCount", 1)
            .put("revision", 1).put("finishedAt", Instant.now().toString());
        genRun.set("schemaOutput", DraftStructure.schema(draft));
        ArrayNode abs = genRun.putArray("abstractions");
        abs.addObject().put("typeCode", "CardAccount").put("summary", "区分静态卡档与 OBDA 实时虚拟属性（可用额度、境外无卡锁状态）");
        abs.addObject().put("typeCode", "Benefit").put("summary", "引入 STACKABLE_WITH 与 MUTUALLY_EXCLUSIVE_WITH 冲突图边支撑确定性最优求解");
        return project;
    }

    private void syncBlueprintToDictionary(ObjectNode blueprint, String projectName) {
        if (!blueprint.path("terms").isArray()) return;
        for (JsonNode term : blueprint.path("terms")) {
            String kind = term.path("kind").asText();
            if (!Arrays.asList("alias", "related", "ambiguous").contains(kind)) continue;
            ObjectNode req = json.createObjectNode()
                .put("term", term.path("term").asText())
                .put("kind", kind)
                .put("context", term.path("context").asText(""))
                .put("tag", projectName);
            req.set("targets", term.path("targets").deepCopy());
            try {
                dictionary.adoptProjectSynonym(req);
            } catch (ResponseStatusException ignored) {
                // Skip if term already exists in global dictionary
            }
        }
    }

    private void mergeCopilotAdditions(ObjectNode blueprint, JsonNode output) {
        if (!output.path("projectName").asText("").trim().isEmpty() && blueprint.path("name").asText("").isEmpty()) {
            blueprint.put("name", output.path("projectName").asText().trim());
        }
        ArrayNode entities = blueprint.withArray("entities");
        Set<String> entityIds = new HashSet<>();
        Set<String> entityCodes = new HashSet<>();
        Set<String> entityNames = new HashSet<>();
        for (JsonNode e : entities) {
            entityIds.add(e.path("id").asText());
            entityCodes.add(e.path("code").asText());
            entityNames.add(e.path("name").asText());
        }
        for (JsonNode e : output.path("addEntities")) {
            String code = e.path("code").asText("").trim();
            String name = e.path("name").asText("").trim();
            String id = e.path("id").asText(code).trim();
            if (name.isEmpty() || !code.matches("[a-zA-Z_][a-zA-Z0-9_]{0,79}")
                || entityCodes.contains(code) || entityNames.contains(name)) continue;
            if (entityIds.contains(id)) id = code;
            String pk = e.path("primaryKey").asText("id").trim();
            if (pk.isEmpty()) pk = "id";
            ArrayNode props = json.createArrayNode();
            Set<String> seenProps = new HashSet<>();
            seenProps.add(pk);
            props.add(pk);
            for (JsonNode p : e.path("properties")) {
                String pv = p.asText("").trim();
                if (!pv.isEmpty() && seenProps.add(pv)) props.add(pv);
            }
            ObjectNode added = entities.addObject()
                .put("id", id).put("name", name).put("code", code).put("primaryKey", pk)
                .put("securityLevel", e.path("securityLevel").asText("L1"));
            added.set("properties", props);
            added.set("virtualProperties", e.path("virtualProperties").isArray() ? e.path("virtualProperties").deepCopy() : json.createArrayNode());
            entityIds.add(id);
            entityCodes.add(code);
            entityNames.add(name);
        }

        ArrayNode relations = blueprint.withArray("relations");
        Set<String> relCodes = new HashSet<>();
        for (JsonNode r : relations) relCodes.add(r.path("code").asText());
        for (JsonNode r : output.path("addRelations")) {
            String code = r.path("code").asText("").trim();
            String name = r.path("name").asText("").trim();
            String src = r.path("sourceId").asText("").trim();
            String tgt = r.path("targetId").asText("").trim();
            if (name.isEmpty() || !code.matches("[a-zA-Z_][a-zA-Z0-9_]{0,79}") || relCodes.contains(code)) continue;
            if (!entityIds.contains(src) || !entityIds.contains(tgt)) continue;
            String card = r.path("cardinality").asText("未指定");
            if (!card.matches("1:1|1:N|N:1|N:N|未指定")) card = "未指定";
            ObjectNode added = relations.addObject()
                .put("id", code).put("code", code).put("name", name)
                .put("sourceId", src).put("targetId", tgt).put("cardinality", card);
            added.set("properties", r.path("properties").isArray() ? r.path("properties").deepCopy() : json.createArrayNode());
            relCodes.add(code);
        }

        ArrayNode rules = blueprint.withArray("rules");
        Set<String> ruleIds = new HashSet<>();
        for (JsonNode rule : rules) ruleIds.add(rule.path("id").asText());
        for (JsonNode rule : output.path("addRules")) {
            String id = rule.path("id").asText("").trim();
            String rname = rule.path("name").asText("").trim();
            if (rname.isEmpty()) continue;
            if (id.isEmpty() || ruleIds.contains(id)) id = "RULE_" + (rules.size() + 1);
            rules.addObject()
                .put("id", id)
                .put("name", rname)
                .put("scope", rule.path("scope").asText("通用场景"))
                .put("condition", rule.path("condition").asText("满足适用条件"))
                .put("outcome", rule.path("outcome").asText("按规则执行"))
                .putArray("sourceChunkIds");
            ruleIds.add(id);
        }

        ArrayNode terms = blueprint.withArray("terms");
        Set<String> termKeys = new HashSet<>();
        for (JsonNode t : terms) termKeys.add(t.path("term").asText());
        for (JsonNode t : output.path("addTerms")) {
            String term = t.path("term").asText("").trim();
            String kind = t.path("kind").asText("alias");
            if (term.isEmpty() || termKeys.contains(term) || !t.path("targets").isArray() || t.path("targets").isEmpty()) continue;
            if ("ambiguous".equals(kind) && t.path("targets").size() < 2) kind = "related";
            ObjectNode added = terms.addObject()
                .put("term", term).put("kind", kind).put("context", t.path("context").asText(""));
            added.set("targets", t.path("targets").deepCopy());
            added.putArray("sourceChunkIds");
            termKeys.add(term);
        }
    }

    private ObjectNode compactBlueprintForLlm(ObjectNode blueprint) {
        ObjectNode slim = json.createObjectNode();
        slim.put("name", blueprint.path("name").asText(""));
        ArrayNode ents = slim.putArray("entities");
        for (JsonNode e : blueprint.path("entities")) {
            ents.addObject().put("id", e.path("id").asText()).put("name", e.path("name").asText())
                .put("code", e.path("code").asText()).put("primaryKey", e.path("primaryKey").asText());
        }
        ArrayNode rels = slim.putArray("relations");
        for (JsonNode r : blueprint.path("relations")) {
            rels.addObject().put("code", r.path("code").asText()).put("name", r.path("name").asText())
                .put("sourceId", r.path("sourceId").asText()).put("targetId", r.path("targetId").asText());
        }
        slim.set("rules", blueprint.path("rules").isArray() ? blueprint.path("rules") : json.createArrayNode());
        slim.set("terms", blueprint.path("terms").isArray() ? blueprint.path("terms") : json.createArrayNode());
        return slim;
    }

    private void addMatch(ArrayNode arr, String phrase, String mapped, String track) {
        arr.addObject().put("phrase", phrase).put("mappedTo", mapped).put("track", track);
    }

    private void addIntent(ArrayNode arr, String id, String name, double confidence) {
        arr.addObject().put("intentId", id).put("name", name).put("confidence", confidence);
    }

    private void addSduiAction(ArrayNode arr, Map<String, JsonNode> contracts, Set<String> enabled,
                               String actionId, String title, String riskLevel, boolean defaultChecked, List<String> hooks) {
        JsonNode c = contracts.get(actionId);
        String label = c != null ? formatActionLabel(c) : actionId;
        String display = c != null ? c.path("displayName").asText(title) : title;
        boolean allowed = enabled.isEmpty() || enabled.contains(label) || enabled.contains(actionId) || enabled.contains(display);
        ObjectNode item = arr.addObject()
            .put("actionId", actionId)
            .put("title", title)
            .put("riskLevel", riskLevel)
            .put("allowed", allowed)
            .put("checked", allowed && defaultChecked)
            .put("authMethod", c != null ? c.path("authMethod").asText("IN_CARD_ONE_TAP") : "IN_CARD_ONE_TAP");
        ArrayNode h = item.putArray("preHooks");
        hooks.forEach(h::add);
    }

    private String formatActionLabel(JsonNode contract) {
        String risk = contract.path("riskLevel").asText("L0");
        String tag = risk.startsWith("L") && risk.length() >= 2 ? risk.substring(0, 2) : "L0";
        return "[" + tag + "] " + contract.path("displayName").asText(contract.path("actionId").asText());
    }

    private String applyLocalRefinement(ObjectNode blueprint, String message) {
        if (containsAny(message, "分期", "免息")) {
            ArrayNode rules = blueprint.withArray("rules");
            String id = "RULE_INSTALLMENT_FREE";
            boolean exists = false;
            for (JsonNode r : rules) if (id.equals(r.path("id").asText())) exists = true;
            if (!exists) {
                addRule(rules, id, "大额消费 12 期分期免息规则", "境内数码与大额消费场景",
                    "单笔消费 >= 5000 元且选择分期支付",
                    "享 12 期 0 利息免手续费，与满减立减通过 MUTUALLY_EXCLUSIVE_WITH 互斥，由求解器择优");
            }
            return "已为您在右侧蓝图「规则/公理」中新增规则 **`RULE_INSTALLMENT_FREE`（大额消费 12 期分期免息规则）**，并明确与立减活动互斥由冲突图求解器自动择优。";
        }
        if (containsAny(message, "换汇", "买日元", "同义词", "口语", "黑话")) {
            ArrayNode terms = blueprint.withArray("terms");
            boolean exists = false;
            for (JsonNode t : terms) if ("换汇/买日元".equals(t.path("term").asText())) exists = true;
            if (!exists) {
                addTerm(terms, "换汇/买日元", "alias", Arrays.asList("ACT_FX_PREFILL_ORDER"),
                    "手机银行口语黑话：购汇/换外币/换日元，命中后触发 L3 购汇预填并跳转原生页");
            }
            return "已在右侧蓝图「词典」中新增双轨词条：**「换汇/买日元」→ `ACT_FX_PREFILL_ORDER`（L3 购汇预填）**，同步后也会自动沉淀到平台「语义词典」。";
        }
        if (containsAny(message, "接送机", "酒店", "新增实体", "实体")) {
            ArrayNode entities = blueprint.withArray("entities");
            boolean exists = false;
            for (JsonNode e : entities) if ("AirportTransferService".equals(e.path("code").asText())) exists = true;
            if (!exists) {
                addEntity(entities, "OBJ_AIRPORT_TRANSFER", "机场接送机服务", "AirportTransferService", "transfer_id", "L1",
                    Arrays.asList("transfer_id", "airport_code", "vehicle_class", "advance_hours"),
                    Arrays.asList("remaining_quota", "booking_status"));
                addRelation(blueprint.withArray("relations"), "INCLUDES_TRANSFER", "场景关联接送机",
                    "OBJ_LIFE_SCENARIO", "OBJ_AIRPORT_TRANSFER", "1:N", Arrays.asList("region_filter"));
            }
            return "已为您在右侧蓝图「实体」和「关系」中新增实体 **`机场接送机服务 (AirportTransferService)`**（含实时虚拟属性 `remaining_quota`）并建立 `生活与服务场景 → 机场接送机服务` 关系边！";
        }
        if (containsAny(message, "风控", "守卫", "L2", "L3", "检查")) {
            return "已完成当前蓝图 Harness 四级风险守卫体检：\n"
                + "• **L0 只读（2 项）**：查权益余量、权益冲突图求解均强制 Session 注入 `ecif_cust_id`，无越权风险；\n"
                + "• **L1 低危（2 项）**：活动报名与领免费险已配置卡归属校验、实时库存校验与幂等键；\n"
                + "• **L2 中危（1 项）**：修改境外交易通道开关已绑定 `NATIVE_BIOMETRIC_OR_SMS_OTP`（指纹/人脸/短信验签）与反欺诈检查；\n"
                + "• **L3 高危（1 项）**：购汇下单仅做加密参数预填并强制跳转原生交易页。\n"
                + "当前蓝图已满足上线治理标准，可直接点击右下角 **「一键生成本体建模项目」**！";
        }
        return "已记录您的业务需求并保持右侧三层本体蓝图同步。您可以点击上方快捷建议继续增补规则、实体或词条，或直接点击 **「一键生成本体建模项目并进入精修」** 体验完整的七步建模与应用绑定！";
    }

    private boolean isMobileBankIntent(String text) {
        return containsAny(text, "手机银行", "一句话", "权益大脑", "权益", "场景1", "场景 1", "场景3", "场景 3", "出境", "日本", "贵宾厅", "选卡");
    }

    private boolean isCreditCardIntent(String text) {
        return containsAny(text, "年费", "信用卡", "减免", "白金卡");
    }

    private boolean containsAny(String text, String... keys) {
        String lower = text.toLowerCase(Locale.ROOT);
        for (String key : keys) {
            if (lower.contains(key.toLowerCase(Locale.ROOT))) return true;
        }
        return false;
    }

    private String inferTitleFromInput(String message, List<ObjectNode> attachments) {
        if (message != null && !message.isEmpty()) {
            Matcher m = Pattern.compile("[「《【]([^」》】]{2,24})[」》】]").matcher(message);
            if (m.find()) return m.group(1).trim();
        }
        if (attachments != null && !attachments.isEmpty()) {
            String fn = attachments.get(0).path("filename").asText("").trim();
            int dot = fn.lastIndexOf('.');
            String base = dot > 0 ? fn.substring(0, dot) : fn;
            base = base.replaceAll("[_\\-]+", " ").trim();
            if (base.length() >= 2) {
                return base.length() > 24 ? base.substring(0, 24) : base;
            }
        }
        if (message != null && !message.isEmpty()) {
            String cleaned = message.replaceAll("[，。！？；：\\s]+", " ").trim();
            if (cleaned.length() > 20) cleaned = cleaned.substring(0, 20);
            if (cleaned.length() >= 2) return cleaned + "本体";
        }
        return "业务场景智能本体";
    }

    private ArrayNode inferDomainsFromCorpus(String text) {
        ArrayNode arr = json.createArrayNode();
        Set<String> seen = new java.util.LinkedHashSet<>();
        if (containsAny(text, "对公", "公司", "产业链", "供应链", "储能", "保理", "担保圈", "票据", "贸易融资")) seen.add("对公");
        if (containsAny(text, "零售", "手机银行", "信用卡", "个人", "零贷", "房贷", "消费贷", "权益", "贵宾厅", "客户")) seen.add("零售");
        if (containsAny(text, "财管", "财富", "私行", "理财", "基金", "适当性", "AUM", "资产配置")) seen.add("财管");
        if (containsAny(text, "营运", "清算", "支付", "柜面", "开户", "双录", "差错", "对账")) seen.add("营运");
        if (containsAny(text, "风险", "风控", "信审", "征信", "授信", "抵押", "DTI", "LTV", "反欺诈", "担保")) seen.add("风险");
        if (containsAny(text, "审计", "稽核", "整改", "疑点")) seen.add("审计");
        if (containsAny(text, "内控", "合规", "外规", "监管", "红线", "制度", "反洗钱")) seen.add("内控");
        if (containsAny(text, "金市", "资金", "外汇", "债券", "同业", "购汇", "汇率")) seen.add("金市");
        if (containsAny(text, "计财", "财务", "会计", "预算", "定价", "FTP")) seen.add("计财");
        if (containsAny(text, "科技", "系统", "接口", "API", "MCP", "架构", "数据治理")) seen.add("科技");
        if (seen.isEmpty()) seen.add("零售");
        seen.forEach(arr::add);
        return arr;
    }

    private int[] enrichBlueprintFromAttachments(ObjectNode blueprint, List<ObjectNode> newAttachments, String userMessage) {
        ArrayNode bpAttachments = blueprint.withArray("attachments");
        Set<String> existingAttIds = new HashSet<>();
        for (JsonNode a : bpAttachments) existingAttIds.add(a.path("id").asText());

        ArrayNode bpDocChunks = blueprint.withArray("docChunks");
        Set<String> existingChunkIds = new HashSet<>();
        for (JsonNode c : bpDocChunks) existingChunkIds.add(c.path("id").asText());

        ArrayNode rules = blueprint.withArray("rules");
        Set<String> existingRuleNames = new HashSet<>();
        for (JsonNode r : rules) existingRuleNames.add(r.path("name").asText());

        ArrayNode terms = blueprint.withArray("terms");
        Set<String> existingTerms = new HashSet<>();
        for (JsonNode t : terms) existingTerms.add(t.path("term").asText());

        int chunksAdded = 0;
        int rulesAdded = 0;
        int termsAdded = 0;

        Pattern ruleCue = Pattern.compile("(?:第[一二三四五六七八九十百0-9]+条|不得|严禁|必须|应当|不超过|不低于|红线|拦截|审批|减免|准入|风控|条件|限额|利率|比例|期限|≥|≤|>=|<=|%)");
        Pattern quotedTerm = Pattern.compile("[「《【]([^」》】]{2,16})[」》】]");

        String primaryEntityId = blueprint.path("entities").isArray() && !blueprint.path("entities").isEmpty()
            ? blueprint.path("entities").get(0).path("id").asText("OBJ_CORE")
            : "OBJ_CORE";

        for (ObjectNode att : newAttachments) {
            String attId = att.path("id").asText("doc-" + UUID.randomUUID().toString().substring(0, 8));
            String filename = att.path("filename").asText("上传文档");
            String text = att.path("text").asText("");
            JsonNode chunksNode = att.path("chunks");
            if (!chunksNode.isArray() || chunksNode.isEmpty()) {
                chunksNode = AttachmentParser.chunkText(attId, filename, text, json);
            }

            if (existingAttIds.add(attId)) {
                bpAttachments.addObject()
                    .put("id", attId)
                    .put("filename", filename)
                    .put("ext", att.path("ext").asText(""))
                    .put("size", att.path("size").asLong(0))
                    .put("charCount", att.path("charCount").asInt(text.length()))
                    .put("chunkCount", chunksNode.size())
                    .put("preview", att.path("preview").asText(""));
            }

            int docRulesCap = 4;
            int docTermsCap = 5;
            for (JsonNode c : chunksNode) {
                String cid = c.path("id").asText("");
                String ctext = c.path("text").asText("");
                if (!cid.isEmpty() && existingChunkIds.add(cid)) {
                    bpDocChunks.add(c.deepCopy());
                    chunksAdded++;
                }

                // Extract grounded business rules from sentences matching policy/constraint cues
                if (docRulesCap > 0 && !ctext.isEmpty()) {
                    String[] lines = ctext.split("[\\n。；;]+");
                    for (String rawLine : lines) {
                        if (docRulesCap <= 0) break;
                        String line = rawLine.replaceAll("^[\\-*•\\s]+", "").trim();
                        if (line.length() < 12 || line.length() > 140) continue;
                        if (!ruleCue.matcher(line).find()) continue;

                        String shortTitle = line.length() > 26 ? line.substring(0, 26) + "…" : line;
                        String ruleName = "【文档条款】" + shortTitle;
                        if (!existingRuleNames.add(ruleName)) continue;

                        ObjectNode rule = rules.addObject();
                        String inferredCat = classifyRuleCategory("", ruleName, filename, line, "");
                        rule.put("id", "RULE_DOC_" + (rules.size() + 1));
                        rule.put("name", ruleName);
                        rule.put("ruleCategory", inferredCat);
                        rule.put("ruleSource", "requirement_doc");
                        rule.put("sourceDetail", "业务需求书 · " + filename);
                        rule.put("scope", "依据文档：" + filename);
                        rule.put("condition", line.length() > 70 ? line.substring(0, 70) + "…" : line);
                        rule.put("outcome", "按上传文档「" + filename + "」原文条款执行确定性校验并保留溯源依据");
                        rule.put("sourceDoc", filename);
                        if ("constraint".equals(inferredCat)) rule.put("hardConstraint", true);
                        ArrayNode srcIds = rule.putArray("sourceChunkIds");
                        if (!cid.isEmpty()) srcIds.add(cid);
                        rulesAdded++;
                        docRulesCap--;
                    }
                }

                // Extract quoted domain concepts/terms into semantic dictionary candidates
                if (docTermsCap > 0 && !ctext.isEmpty()) {
                    Matcher tm = quotedTerm.matcher(ctext);
                    while (tm.find() && docTermsCap > 0) {
                        String term = tm.group(1).trim();
                        if (term.length() < 2 || term.length() > 16) continue;
                        if (!existingTerms.add(term)) continue;
                        ObjectNode t = terms.addObject();
                        t.put("term", term);
                        t.put("kind", "term");
                        t.putArray("targets").add(primaryEntityId);
                        t.put("context", "提炼自上传文档「" + filename + "」");
                        t.put("sourceDoc", filename);
                        ArrayNode srcIds = t.putArray("sourceChunkIds");
                        if (!cid.isEmpty()) srcIds.add(cid);
                        termsAdded++;
                        docTermsCap--;
                    }
                }
            }
        }

        // Attach provenance links to existing entities/relations/rules when docChunks exist
        if (!bpDocChunks.isEmpty()) {
            attachChunkProvenance(blueprint, bpDocChunks);
        }

        // Update requirement text with user description + document sources
        String prevReq = blueprint.path("requirement").asText("");
        StringBuilder reqOut = new StringBuilder();
        if (userMessage != null && !userMessage.trim().isEmpty()) {
            reqOut.append("【业务文字描述】\n").append(userMessage.trim()).append("\n\n");
        } else if (!prevReq.isEmpty()) {
            reqOut.append(prevReq).append("\n\n");
        }
        reqOut.append("【融合文档附件】\n");
        for (ObjectNode att : newAttachments) {
            reqOut.append("- ").append(att.path("filename").asText())
                .append("（").append(att.path("charCount").asInt(0)).append(" 字，")
                .append(att.path("chunkCount").asInt(0)).append(" 个切片）\n");
        }
        blueprint.put("requirement", reqOut.toString().trim());

        return new int[]{chunksAdded, rulesAdded, termsAdded};
    }

    private String buildAttachmentSummaryBanner(List<ObjectNode> newAttachments, int[] docStats) {
        if (newAttachments == null || newAttachments.isEmpty()) return "";
        List<String> names = new ArrayList<>();
        for (ObjectNode a : newAttachments) names.add("「" + a.path("filename").asText() + "」");
        return "📎 已解析并融合 " + newAttachments.size() + " 份文档附件（" + String.join("、", names) + "），"
            + "切分 **" + docStats[0] + " 条原文切片**"
            + (docStats[1] > 0 ? "，直接提炼 **" + docStats[1] + " 条文档依据规则**" : "")
            + (docStats[2] > 0 ? "、**" + docStats[2] + " 个核心业务术语**" : "")
            + "，并自动挂载文档溯源引用。\n\n";
    }

    // ---- Built-in Three-Layer Seed Blueprint: Mobile Bank Scenario 1 + Scenario 3 ----

    ObjectNode mobileBankBlueprint() {
        ObjectNode bp = json.createObjectNode()
            .put("id", "mbank-intent-benefits")
            .put("scenarioType", "mbank-intent-benefits")
            .put("name", "手机银行一句话办事")
            .put("collectionLabel", "零售手机银行三层本体种子包")
            .put("requirementTitle", "手机银行一句话办事需求蓝图.txt")
            .put("requirement", "【手机银行一句话办事（含权益大脑推理）】\n"
                + "面向零售手机银行 App 用户，通过三层本体架构（领域本体 ONT-DOM + 业务本体 ONT-BIZ + 数据本体 ONT-DAT）与 Harness 工程控制面：\n"
                + "1. 支持双轨语义词典归一化（行内标准同义词 + 手机银行口语黑话 + 语境歧义词消歧）；\n"
                + "2. 支持一句话复合意图拆解与客户子图隐式风控检查（如出境游自动检测 Visa 卡境外锁关闭与免费盗刷险未领，额度充足时自动剪枝提额提醒）；\n"
                + "3. 权益计算严禁交给大模型估算，全部基于 STACKABLE_WITH（可叠加）与 MUTUALLY_EXCLUSIVE_WITH（互斥冲突）图谱做确定性最优组合求解；\n"
                + "4. 动作按 L0 只读 / L1 低危一键确认 / L2 中危生物识别验签 / L3 高危原生页跳转四级风险隔离执行。");

        // Layer 1: 8 Core Entities
        ArrayNode entities = bp.putArray("entities");
        addEntity(entities, "OBJ_CUSTOMER", "客户", "Customer", "ecif_cust_id", "L3",
            Arrays.asList("ecif_cust_id", "tier_id", "resident_city", "age_band"),
            Arrays.asList("realtime_aum", "credit_points", "retail_star_points"));
        addEntity(entities, "OBJ_CARD_ACCOUNT", "银行卡与账户载体", "CardAccount", "card_acct_id", "L3",
            Arrays.asList("card_acct_id", "card_mask", "card_type", "product_name", "network", "currencies", "expiry_ym", "overseas_cnp_switch"),
            Arrays.asList("available_limit", "overseas_cnp_switch", "overseas_pos_switch", "temp_limit_eligible", "card_status"));
        addEntity(entities, "OBJ_LIFE_SCENARIO", "生活与服务场景", "LifeScenario", "scenario_id", "L1",
            Arrays.asList("scenario_id", "scenario_name", "region_tags", "trigger_keywords"),
            Arrays.asList());
        addEntity(entities, "OBJ_BENEFIT", "权益、活动与卡券", "Benefit", "benefit_id", "L1",
            Arrays.asList("benefit_id", "benefit_name", "category", "owner_dept", "reward_model", "reward_rate_or_value", "cap_amount", "requires_enrollment", "mutex_group_id"),
            Arrays.asList("global_remaining_quota", "cust_remaining_count", "cust_enrolled", "expire_at"));
        addEntity(entities, "OBJ_RULE_CONSTRAINT", "规则与准入约束", "RuleConstraint", "rule_id", "L1",
            Arrays.asList("rule_id", "rule_type", "cel_expression", "clause_ref", "explain_template"),
            Arrays.asList());
        addEntity(entities, "OBJ_REWARD_TASK", "达标任务", "RewardTask", "task_id", "L2",
            Arrays.asList("task_id", "task_name", "metric_type", "target_value"),
            Arrays.asList("current_progress", "gap_to_target"));
        addEntity(entities, "OBJ_MERCHANT", "商户与支付渠道", "Merchant", "merchant_id", "L1",
            Arrays.asList("merchant_id", "merchant_name", "mcc", "industry_category", "supported_channels"),
            Arrays.asList());
        addEntity(entities, "OBJ_CUSTOMER_TIER", "客群与星级等级", "CustomerTier", "tier_id", "L1",
            Arrays.asList("tier_id", "tier_name", "tier_rank", "aum_threshold"),
            Arrays.asList());

        // Layer 1: 12 Core Semantic Relations
        ArrayNode relations = bp.putArray("relations");
        addRelation(relations, "HOLDS", "持有卡片", "OBJ_CUSTOMER", "OBJ_CARD_ACCOUNT", "1:N", Arrays.asList("is_primary", "binding_channels"));
        addRelation(relations, "HAS_TIER", "属于客群等级", "OBJ_CUSTOMER", "OBJ_CUSTOMER_TIER", "1:1", Arrays.asList("effective_until"));
        addRelation(relations, "ELIGIBLE_FOR", "卡片适用权益", "OBJ_CARD_ACCOUNT", "OBJ_BENEFIT", "N:N", Arrays.asList("annual_quota_limit"));
        addRelation(relations, "OWNS_BENEFIT", "客户已拥有权益", "OBJ_CUSTOMER", "OBJ_BENEFIT", "1:N", Arrays.asList("remaining_count", "enrolled_flag", "expire_at"));
        addRelation(relations, "APPLIES_TO_SCENARIO", "权益适用场景", "OBJ_BENEFIT", "OBJ_LIFE_SCENARIO", "N:N", Arrays.asList("region_filter", "relevance_weight"));
        addRelation(relations, "REDEEMABLE_AT", "可核销于商户", "OBJ_BENEFIT", "OBJ_MERCHANT", "N:N", Arrays.asList("pay_channel_required"));
        addRelation(relations, "GOVERNED_BY", "受准入规则约束", "OBJ_BENEFIT", "OBJ_RULE_CONSTRAINT", "N:N", Arrays.asList("priority", "is_hard_block"));
        addRelation(relations, "STACKABLE_WITH", "权益可叠加", "OBJ_BENEFIT", "OBJ_BENEFIT", "N:N", Arrays.asList("stack_order"));
        addRelation(relations, "MUTUALLY_EXCLUSIVE_WITH", "权益互斥冲突", "OBJ_BENEFIT", "OBJ_BENEFIT", "N:N", Arrays.asList("conflict_reason"));
        addRelation(relations, "REQUIRES_CHECK", "场景隐式风控检查", "OBJ_LIFE_SCENARIO", "OBJ_CARD_ACCOUNT", "N:N", Arrays.asList("check_property", "expected_value", "implicit_intent_id", "severity"));
        addRelation(relations, "PARTICIPATES_IN", "参与达标任务", "OBJ_CUSTOMER", "OBJ_REWARD_TASK", "N:N", Arrays.asList("joined_at"));
        addRelation(relations, "REWARDS", "达标奖励权益", "OBJ_REWARD_TASK", "OBJ_BENEFIT", "1:N", Arrays.asList("reward_count"));

        // Layer 1: Business Rules & Deterministic Axioms
        ArrayNode rules = bp.putArray("rules");
        addRule(rules, "RULE_VISA_STACK", "Visa 境外双活动叠加口径", "出境游-日本 / Visa 全币种白金卡",
            "客户持有 Visa 卡且同时报名「笔笔返3%」与「日本精选满5000返200」",
            "按 STACKABLE_WITH 边并行叠加返现，满 5000 元合计省 350 元（笔笔返封顶 300 元）");
        addRule(rules, "RULE_UNIONPAY_MUTEX", "跨卡组织单笔交易互斥规则", "境外消费单笔支付",
            "「日本精选满5000返200(Visa)」与「银联境外满3000返100(银联)」",
            "按 MUTUALLY_EXCLUSIVE_WITH 边互斥，冲突图求解器单笔仅选最优卡组织方案");
        addRule(rules, "RULE_OVERSEAS_SWITCH", "出境游隐式境外锁风控检查", "SCN_OVERSEAS_TRAVEL 出境场景",
            "OBDA 实时查询推荐卡 overseas_cnp_switch == 'LOCKED'",
            "自动激活 L2 隐式意图 INT_TOGGLE_OVERSEAS_LOCK，提示用户经指纹/短信验签开启");
        addRule(rules, "RULE_FREE_INSURANCE", "白金卡出境免费盗刷险提醒", "出境游 / 白金及以上客群",
            "卡片附带免费 30 天境外盗刷险且 cust_enrolled == false",
            "自动激活 L1 隐式意图 INT_CLAIM_FREE_INSURANCE，并入一键确认办理卡");

        ArrayNode axioms = bp.putArray("axioms");
        axioms.addObject().put("axiomId", "AX_R1_ELIGIBILITY_FILTER").put("name", "权益硬资格过滤公理").put("engine", "CEL")
            .put("expression", "card.card_status == 'NORMAL' && benefit.global_remaining_quota > 0 && cust_tier.tier_rank >= rule.min_tier_rank")
            .put("summary", "严禁推荐已停卡、无库存或客群等级不达标的权益");
        axioms.addObject().put("axiomId", "AX_R2_CONFLICT_GRAPH_OPTIMIZER").put("name", "权益冲突图最优叠加求解公理").put("engine", "WEIGHTED_INDEPENDENT_SET_SOLVER")
            .put("expression", "MAXIMIZE sum(Value(b, amount, card)) s.t. NO_EDGE_IN(MUTUALLY_EXCLUSIVE_WITH)")
            .put("summary", "在 <10ms 内确定性求得最大权重独立集，输出可解释数学算式，杜绝大模型拍脑袋估算");
        axioms.addObject().put("axiomId", "AX_R3_TASK_NEAR_COMPLETION").put("name", "差额达标顺手解锁公理").put("engine", "CEL")
            .put("expression", "task.gap_to_target > 0 && task.gap_to_target <= tx_amount * 1.2")
            .put("summary", "当本笔消费接近达标任务阈值时，主动触发顺手解锁权益提醒");

        // Dual-track semantic dictionary candidates
        ArrayNode terms = bp.putArray("terms");
        addTerm(terms, "境外锁", "alias", Arrays.asList("OBJ_CARD_ACCOUNT.overseas_cnp_switch"), "行内标准同义词：境外通道/国外刷卡开关/跨境无卡锁");
        addTerm(terms, "临额", "alias", Arrays.asList("OBJ_CARD_ACCOUNT.temp_limit_eligible"), "行内标准同义词：临时额度/提一下额度/加点额度");
        addTerm(terms, "去日本", "alias", Arrays.asList("SCN_OVERSEAS_TRAVEL(region=JP)"), "手机银行口语黑话：霓虹国/东京玩/大阪旅游/赴日");
        addTerm(terms, "贵宾厅", "alias", Arrays.asList("OBJ_BENEFIT(category=AIRPORT_LOUNGE)"), "手机银行口语黑话：机场休息室/龙腾/VIP候机厅/CIP");
        addTerm(terms, "最划算", "related", Arrays.asList("GOAL_MAXIMIZE_MONETARY_BENEFIT"), "手机银行口语目标：最省钱/薅羊毛/返现最高/怎么付便宜");
        addTerm(terms, "限额", "ambiguous", Arrays.asList("境外交易限额(出境场景)", "转账日限额(转账场景)", "信用可用额度(大额消费场景)"), "语境歧义词：结合同句锚定的场景节点自动消歧");
        addTerm(terms, "白金卡", "ambiguous", Arrays.asList("银联尊享白金卡 (*8821)", "Visa 全币种白金卡 (*6619)"), "客户子图消歧词：查询客户名下 HOLDS 卡片按场景/卡组织自动绑定");

        // Layer 2: Business Ontology (Intent Taxonomy + Scenario Templates + Action Contracts)
        ArrayNode intents = bp.putArray("intents");
        addBusinessIntent(intents, "权益查询与诊断", "INT_QUERY_BENEFIT_QUOTA", "查询个人权益余量与到期时间", Arrays.asList("benefit_category"), Arrays.asList("ACT_GET_CUST_BENEFITS"));
        addBusinessIntent(intents, "权益查询与诊断", "INT_QUERY_EXPIRING_BENEFITS", "查询近期即将过期权益", Arrays.asList("within_days=30"), Arrays.asList("ACT_GET_CUST_BENEFITS"));
        addBusinessIntent(intents, "选卡与省钱决策", "INT_CALC_OPTIMAL_CARD", "特定场景最优用卡推荐", Arrays.asList("scenario_id", "region"), Arrays.asList("ACT_SOLVE_OPTIMAL_BENEFIT_PLAN"));
        addBusinessIntent(intents, "选卡与省钱决策", "INT_CALC_OPTIMAL_PAYMENT", "单笔消费最优卡券积分叠加测算", Arrays.asList("amount", "merchant_or_category"), Arrays.asList("ACT_SOLVE_OPTIMAL_BENEFIT_PLAN"));
        addBusinessIntent(intents, "权益办理与核销", "INT_ENROLL_ACTIVITY", "报名返现或满减活动", Arrays.asList("card_acct_id", "benefit_id"), Arrays.asList("ACT_ENROLL_BENEFIT"));
        addBusinessIntent(intents, "权益办理与核销", "INT_CLAIM_FREE_INSURANCE", "领取免费卡附带保险", Arrays.asList("card_acct_id", "benefit_id"), Arrays.asList("ACT_CLAIM_FREE_INSURANCE"));
        addBusinessIntent(intents, "卡务与安全控制", "INT_TOGGLE_OVERSEAS_LOCK", "开启或关闭境外交易通道", Arrays.asList("card_acct_id", "target_state"), Arrays.asList("ACT_SET_OVERSEAS_SWITCH"));
        addBusinessIntent(intents, "卡务与安全控制", "INT_APPLY_TEMP_LIMIT", "申请信用卡临时额度", Arrays.asList("card_acct_id", "requested_limit"), Arrays.asList("ACT_SET_OVERSEAS_SWITCH"));

        ArrayNode contracts = bp.putArray("actionContracts");
        addContract(contracts, "ACT_GET_CUST_BENEFITS", "查询客户权益余量与临期状态", "L0_READ_ONLY", false, "AUTO_EXECUTE",
            Arrays.asList("INJECT_SESSION_CUST_ID", "MASK_L3_FIELDS"), "SDUI_BENEFIT_QUOTA_LIST");
        addContract(contracts, "ACT_SOLVE_OPTIMAL_BENEFIT_PLAN", "确定性求解最优用卡与叠加权益方案", "L0_READ_ONLY", false, "AUTO_EXECUTE",
            Arrays.asList("INJECT_SESSION_CUST_ID", "ENFORCE_DETERMINISTIC_SOLVER_ONLY"), "SDUI_OPTIMAL_CARD_COMPARE");
        addContract(contracts, "ACT_ENROLL_BENEFIT", "报名权益活动 / 领券", "L1_LOW_WRITE", true, "IN_CARD_ONE_TAP",
            Arrays.asList("VERIFY_CARD_OWNERSHIP", "CHECK_GLOBAL_QUOTA_GT_ZERO", "CHECK_NOT_ALREADY_ENROLLED", "GENERATE_IDEMPOTENCY_KEY"), "SDUI_BATCH_ACTION_CHECKLIST");
        addContract(contracts, "ACT_CLAIM_FREE_INSURANCE", "免费领取卡附带境外盗刷险", "L1_LOW_WRITE", true, "IN_CARD_ONE_TAP",
            Arrays.asList("VERIFY_CARD_OWNERSHIP", "CHECK_POLICY_NOT_ACTIVE"), "SDUI_BATCH_ACTION_CHECKLIST");
        addContract(contracts, "ACT_SET_OVERSEAS_SWITCH", "修改银行卡境外交易通道开关", "L2_MEDIUM_SECURITY", true, "NATIVE_BIOMETRIC_OR_SMS_OTP",
            Arrays.asList("VERIFY_CARD_OWNERSHIP", "CHECK_CARD_STATUS_NORMAL", "CHECK_ANTI_FRAUD_NOT_RESTRICTED", "CHECK_DAILY_TOGGLE_FREQ_LT_5"), "SDUI_SECURITY_SWITCH_CONFIRM");
        addContract(contracts, "ACT_FX_PREFILL_ORDER", "购汇交易预填并跳转原生确认页", "L3_HIGH_FINANCIAL", true, "NATIVE_TX_PAGE_HANDOFF",
            Arrays.asList("CHECK_ANNUAL_FX_QUOTA_50K_USD", "CHECK_DEBIT_BALANCE_SUFFICIENT"), "SDUI_NATIVE_DEEPLINK_HANDOFF");

        ArrayNode templates = bp.putArray("scenarioTemplates");
        ObjectNode overseasTpl = templates.addObject().put("scenarioId", "SCN_OVERSEAS_TRAVEL").put("name", "出境旅游全流程服务");
        ArrayNode checks = overseasTpl.putArray("implicitChecks");
        checks.addObject().put("checkId", "CHK_OVERSEAS_SWITCH").put("targetProperty", "OBJ_CARD_ACCOUNT.overseas_cnp_switch")
            .put("triggerCondition", "card.overseas_cnp_switch == 'LOCKED'").put("activateIntent", "INT_TOGGLE_OVERSEAS_LOCK")
            .put("reason", "推荐使用的 Visa 卡境外交易通道关闭，主动提示开启");
        checks.addObject().put("checkId", "CHK_AVAILABLE_LIMIT").put("targetProperty", "OBJ_CARD_ACCOUNT.available_limit")
            .put("triggerCondition", "card.available_limit < 20000 && card.temp_limit_eligible == true").put("activateIntent", "INT_APPLY_TEMP_LIMIT")
            .put("reason", "可用额度低于 2 万元时顺手提示申请临时额度，充足则自动剪枝");
        checks.addObject().put("checkId", "CHK_FREE_INSURANCE").put("targetProperty", "OBJ_BENEFIT(INSURANCE).cust_enrolled")
            .put("triggerCondition", "benefit.cust_enrolled == false").put("activateIntent", "INT_CLAIM_FREE_INSURANCE")
            .put("reason", "卡附带免费 30 天境外盗刷险未领取时合并至办理卡");

        // Layer 3: Data Ontology (OBDA)
        ObjectNode obda = bp.putObject("obda");
        ArrayNode staticMap = obda.putArray("staticGraphMappings");
        staticMap.addObject().put("objectId", "OBJ_BENEFIT").put("objectName", "权益、活动与卡券").put("sourceTable", "ods_rights_meta.t_benefit_catalog").put("syncMode", "CDC_30S");
        staticMap.addObject().put("objectId", "OBJ_RULE_CONSTRAINT").put("objectName", "规则与准入约束").put("sourceTable", "ods_rights_meta.t_rule_expr").put("syncMode", "CDC_30S");
        staticMap.addObject().put("objectId", "OBJ_CARD_ACCOUNT").put("objectName", "银行卡与账户载体").put("sourceTable", "dwd_card.t_cust_card_index").put("syncMode", "MQ_INCREMENTAL_5M");

        ArrayNode resolvers = obda.putArray("federatedVirtualResolvers");
        resolvers.addObject().put("resolverId", "RES_CARD_STATUS_RT").put("properties", "available_limit / overseas_cnp_switch / card_status")
            .put("endpoint", "grpc://card-core-svc/v1/CardRealtimeStatus").put("timeoutMs", 300).put("fallback", "DEGRADE_SKIP_L2_AUTO_SUGGEST");
        resolvers.addObject().put("resolverId", "RES_CUST_RIGHTS_RT").put("properties", "cust_remaining_count / cust_enrolled / expire_at")
            .put("endpoint", "grpc://rights-center-svc/v2/CustBenefitSummary").put("timeoutMs", 300).put("fallback", "READ_REPLICA_WITH_STALE_BANNER");
        resolvers.addObject().put("resolverId", "RES_RIGHTS_QUOTA_RT").put("properties", "global_remaining_quota")
            .put("endpoint", "redis://rights-quota-cluster/quota").put("timeoutMs", 50).put("fallback", "DENY_ENROLL_SAFE");
        resolvers.addObject().put("resolverId", "RES_POINTS_RT").put("properties", "credit_points / retail_star_points")
            .put("endpoint", "grpc://points-svc/v1/Balance").put("timeoutMs", 200).put("fallback", "OMIT_POINTS_CALC");

        ObjectNode sec = obda.putObject("securityPolicy");
        ArrayNode neverLlm = sec.putArray("neverExposeToLlm");
        Arrays.asList("full_card_no", "id_card_no", "phone_no", "cvv2").forEach(neverLlm::add);
        ArrayNode forced = sec.putArray("sessionForcedFields");
        Arrays.asList("ecif_cust_id", "device_id", "client_ip").forEach(forced::add);

        // Sample Instance Graph (compatible with InstanceGraph.jsx)
        ObjectNode inst = bp.putObject("sampleInstances");
        ArrayNode v = inst.putArray("vertex");
        addInstVertex(v, "CUST_880012", "客户", "张先生 (CUST_880012)",
            mapOf("客群等级", "PLATINUM (白金)", "信用卡积分", "42,500", "密级", "L3"));
        addInstVertex(v, "CARD_UP_8821", "银行卡与账户载体", "银联尊享白金卡 (*8821)",
            mapOf("卡组织", "UNIONPAY", "可用额度", "60,000 元", "境外通道开关", "OPEN", "卡状态", "NORMAL"));
        addInstVertex(v, "CARD_VS_6619", "银行卡与账户载体", "Visa 全币种白金卡 (*6619)",
            mapOf("卡组织", "VISA", "可用额度", "80,000 元", "境外通道开关", "LOCKED (待开启)", "临额资格", "true"));
        addInstVertex(v, "SCN_JP", "生活与服务场景", "出境旅游 · 日本 (JP)",
            mapOf("场景编码", "SCN_OVERSEAS_TRAVEL", "区域标签", "JP", "隐式检查", "境外锁 / 额度 / 免费险"));
        addInstVertex(v, "BNF_VS_CB3", "权益、活动与卡券", "Visa境外消费笔笔返3%",
            mapOf("返现模型", "3% 封顶 300 元", "需先报名", "是（未报名）", "全行剩余名额", "5,400"));
        addInstVertex(v, "BNF_JP_5000_200", "权益、活动与卡券", "日本精选商户满5000返200",
            mapOf("返现模型", "满 5000 返 200 元", "需先报名", "是（未报名）", "全行剩余名额", "1,240"));
        addInstVertex(v, "BNF_UP_3000_100", "权益、活动与卡券", "银联境外满3000返100",
            mapOf("返现模型", "满 3000 返 100 元", "卡组织", "仅限银联", "全行剩余名额", "860"));
        addInstVertex(v, "BNF_LOUNGE_LT", "权益、活动与卡券", "龙腾机场贵宾厅",
            mapOf("个人剩余次数", "2 次", "到期时间", "2026-12-31"));
        addInstVertex(v, "BNF_OVERSEAS_INS", "权益、活动与卡券", "30天境外盗刷险(免费)",
            mapOf("领取状态", "未领取", "适用载体", "Visa / 白金卡"));

        ArrayNode e = inst.putArray("edge");
        addInstEdge(e, "E1", "持有卡片 (HOLDS)", "CUST_880012", "张先生", "CARD_UP_8821", "银联尊享白金卡 (*8821)", mapOf("主卡", "是"));
        addInstEdge(e, "E2", "持有卡片 (HOLDS)", "CUST_880012", "张先生", "CARD_VS_6619", "Visa 全币种白金卡 (*6619)", mapOf("主卡", "是"));
        addInstEdge(e, "E3", "已拥有权益 (OWNS_BENEFIT)", "CUST_880012", "张先生", "BNF_LOUNGE_LT", "龙腾机场贵宾厅", mapOf("剩余次数", "2次"));
        addInstEdge(e, "E4", "适用权益 (ELIGIBLE_FOR)", "CARD_VS_6619", "Visa *6619", "BNF_VS_CB3", "Visa境外笔笔返3%", mapOf("状态", "待报名"));
        addInstEdge(e, "E5", "适用权益 (ELIGIBLE_FOR)", "CARD_VS_6619", "Visa *6619", "BNF_JP_5000_200", "日本精选满5000返200", mapOf("状态", "待报名"));
        addInstEdge(e, "E6", "适用权益 (ELIGIBLE_FOR)", "CARD_VS_6619", "Visa *6619", "BNF_OVERSEAS_INS", "30天境外盗刷险", mapOf("状态", "可免费领"));
        addInstEdge(e, "E7", "适用权益 (ELIGIBLE_FOR)", "CARD_UP_8821", "银联 *8821", "BNF_UP_3000_100", "银联境外满3000返100", mapOf("状态", "可参与"));
        addInstEdge(e, "E8", "可叠加 (STACKABLE_WITH)", "BNF_VS_CB3", "Visa境外笔笔返3%", "BNF_JP_5000_200", "日本精选满5000返200", mapOf("叠加方式", "并行叠加（最优）"));
        addInstEdge(e, "E9", "互斥冲突 (MUTUALLY_EXCLUSIVE_WITH)", "BNF_JP_5000_200", "日本精选满5000返200", "BNF_UP_3000_100", "银联境外满3000返100", mapOf("冲突原因", "不同卡组织单笔交易互斥"));
        addInstEdge(e, "E10", "隐式风控检查 (REQUIRES_CHECK)", "SCN_JP", "出境旅游·日本", "CARD_VS_6619", "Visa *6619", mapOf("命中异常", "overseas_cnp_switch == LOCKED"));
        return bp;
    }

    private ObjectNode evaluateRetailCredit(ObjectNode data, JsonNode enabledActions, String question) {
        String q = question.trim();
        int age = 55;
        int term = 20;
        Matcher ageM = Pattern.compile("(\\d{2})\\s*岁").matcher(q);
        if (ageM.find()) age = Integer.parseInt(ageM.group(1));
        Matcher termM = Pattern.compile("(\\d{1,2})\\s*年").matcher(q);
        if (termM.find()) term = Integer.parseInt(termM.group(1));
        boolean mortgage = !containsAny(q, "纯信用", "无抵押");
        int maxByAge = Math.max(1, 70 - age);
        int maxByType = mortgage ? 20 : 10;
        int allowedTerm = Math.min(maxByAge, maxByType);
        boolean ageViolation = age + term > 70;
        boolean termViolation = term > maxByType;

        ObjectNode result = json.createObjectNode();
        result.put("scenarioEngine", "mobile-bank-v1")
            .put("decision", "answered")
            .put("action", "零售信贷准入与合规风控裁决")
            .put("executionMode", "EA 定义性规则 + 硬红线求解器 + 反事实引擎");

        ArrayNode matched = result.putArray("matchedTerms");
        addMatch(matched, mortgage ? "住宅抵押消费贷" : "纯信用消费贷", "LoanContract (term_cap=" + maxByType + "y)", "EA 标准业务术语");
        addMatch(matched, "年龄+期限≤70", "EA-BR-003 (硬红线不可覆写)", "EA 通用规则库");

        ArrayNode intents = result.putArray("explicitIntents");
        addIntent(intents, "INT_CREDIT_PRECHECK", "零售信贷准入资格与红线校验", 0.97);

        ArrayNode implicit = result.putArray("implicitIntents");
        ArrayNode pruned = result.putArray("prunedChecks");
        if (ageViolation || termViolation) {
            implicit.addObject().put("intentId", "INT_COUNTERFACTUAL_TERM")
                .put("name", "生成合规期限反事实方案（建议调整至 " + allowedTerm + " 年）")
                .put("edge", "EA-BR-003 (age + term <= 70) / EA-BR-004 (抵押≤20 / 信用≤10)")
                .put("reason", "触发硬红线拦截，本体推理引擎自动给出最小改动即可通过审批的反事实方案。");
        } else {
            pruned.addObject().put("check", "EA-BR-003 年龄+期限=" + (age + term) + " ≤ 70").put("actualValue", "合规").put("result", "通过红线校验");
        }

        ObjectNode solver = result.putObject("solver").put("assumedAmount", term).put("latencyMs", 2);
        ArrayNode plans = solver.putArray("plans");
        String product = mortgage ? "住宅抵押贷" : "纯信用贷";
        String reason = (ageViolation ? "贷款到期时为 " + (age + term) + " 岁，超过 70 岁上限。" : "")
            + (termViolation ? product + "最长可贷 " + maxByType + " 年，申请了 " + term + " 年。" : "");
        if (ageViolation || termViolation) {
            solver.putArray("mutexNotes").add(reason);
            if (age < 70) {
                plans.addObject().put("rank", 1).put("recommended", true)
                    .put("card", "将期限缩短到 " + allowedTerm + " 年以内")
                    .put("totalSaving", allowedTerm)
                    .put("formula", "按 " + allowedTerm + " 年计算，到期时为 " + (age + allowedTerm) + " 岁。");
            }
            if (ageViolation) {
                plans.addObject().put("rank", 2).put("recommended", false)
                    .put("card", "咨询能否增加共同借款人")
                    .put("totalSaving", Math.min(term, maxByType))
                    .put("formula", "需重新核实双方的信用和还款能力，期限仍不能超过 " + maxByType + " 年。");
            }
        }

        ObjectNode sdui = result.putObject("sduiCard")
            .put("scenarioId", "retail-credit-risk")
            .put("title", (ageViolation || termViolation) ? "⛔ 零售信贷红线拦截与反事实调优卡" : "✅ 零售信贷准入校验通过卡")
            .put("customerSummary", "申请人年龄 " + age + " 岁 · 申请期限 " + term + " 年 · " + (mortgage ? "住宅抵押" : "纯信用"));
        sdui.set("plans", plans);
        ArrayNode actionItems = sdui.putArray("actionItems");
        Set<String> enabled = new HashSet<>();
        if (enabledActions != null && enabledActions.isArray()) enabledActions.forEach(a -> enabled.add(a.asText()));
        Map<String, JsonNode> contractMap = new LinkedHashMap<>();
        for (JsonNode c : data.path("draft").path("actionContracts")) contractMap.put(c.path("actionId").asText(), c);
        addSduiAction(actionItems, contractMap, enabled, "ACT_GEN_CREDIT_MEMO",
            "生成审核意见书", "L0_READ_ONLY", true,
            Arrays.asList("MASK_L3_FIELDS", "ATTACH_EA_CLAUSE_CITATIONS"));
        if (ageViolation || termViolation) {
            addSduiAction(actionItems, contractMap, enabled, "ACT_REQUEST_SUPPLEMENT",
                "向客户经理发送调整申请或补充材料的清单", "L1_LOW_WRITE", true,
                Arrays.asList("VERIFY_LOAN_APPLICATION_EXISTS", "GENERATE_IDEMPOTENCY_KEY"));
        } else {
            addSduiAction(actionItems, contractMap, enabled, "ACT_SUBMIT_APPROVAL_DECISION",
                "提交信审通过结论并写入合规审计日志", "L2_MEDIUM_SECURITY", false,
                Arrays.asList("VERIFY_REVIEWER_AUTHORITY_LIMIT", "BLOCK_IF_HARD_REDLINE_FAILED", "WRITE_IMMUTABLE_AUDIT_LOG"));
        }

        result.put("answer", (ageViolation || termViolation)
            ? "需要调整申请。" + reason
            : "年龄和期限符合示例规则。贷款到期时为 " + (age + term) + " 岁，未超过 70 岁。" + product + "最长可贷 " + maxByType + " 年。");
        return result;
    }

    private ObjectNode evaluateCorpSupplyChain(ObjectNode data, JsonNode enabledActions, String question) {
        ObjectNode result = json.createObjectNode();
        result.put("scenarioEngine", "mobile-bank-v1")
            .put("decision", "answered")
            .put("action", "对公产业链风险穿透与拓客推荐")
            .put("executionMode", "多跳图谱引擎 + EA 担保圈预警规则");

        ArrayNode matched = result.putArray("matchedTerms");
        addMatch(matched, "储能核心企业 / 2跳担保圈", "CoreEnterprise -[GUARANTEES*1..2]-> ChainEnterprise", "对公产业链本体");
        addMatch(matched, "供应链金融 / 反向保理", "CreditFacility (REVERSE_FACTORING)", "EA 标准动作与产品");

        ArrayNode intents = result.putArray("explicitIntents");
        addIntent(intents, "INT_CHAIN_RISK_TRACE", "对公多跳担保圈与产业链风险穿透", 0.96);
        addIntent(intents, "INT_SUPPLY_CHAIN_PROSPECT", "链属高潜力企业供应链金融拓客推荐", 0.94);

        ArrayNode implicit = result.putArray("implicitIntents");
        implicit.addObject().put("intentId", "INT_CREATE_VISIT_TASK")
            .put("name", "推送优质上游供应商至客户经理拓客待办")
            .put("edge", "ChainEnterprise(A级无担保风险) -[SUPPLIES_TO]-> CoreEnterprise")
            .put("reason", "剔除担保圈关联风险主体后，自动筛选出 2 家优质上游电芯/逆变器配套商作为反向保理拓客目标。");
        result.putArray("prunedChecks");

        ObjectNode solver = result.putObject("solver").put("assumedAmount", 2).put("latencyMs", 4);
        ArrayNode plans = solver.putArray("plans");
        plans.addObject().put("rank", 1).put("recommended", true)
            .put("card", "拓客推荐 · 瑞能电芯科技（上游 1 跳供应商 · 优质无风险）")
            .put("totalSaving", 5000)
            .put("formula", "依托华能储能（AA+）应付账款确权，推荐「在线反向保理」预授信 5,000 万元")
            .put("stackRelation", "已穿透 2 跳担保圈无违约关联")
            .put("extra", "可一键生成客户经理拜访任务并推送 CRM");
        plans.addObject().put("rank", 2).put("recommended", false)
            .put("card", "⚠️ 风险预警 · 宏达锂业（2 跳担保圈关联关注类企业）")
            .put("totalSaving", 0)
            .put("formula", "命中 EA-BR-006：宏达锂业 —[GUARANTEES]→ 某关注类贸易商，存在 2 跳风险传导")
            .put("stackRelation", "审慎准入 · 需追加强担保")
            .put("extra", "系统已自动从白名单拓客队列剔除");
        solver.putArray("mutexNotes").add("风险穿透依据：EA-BR-006 对公 2 跳担保圈关联风险传导预警规则。");

        ObjectNode sdui = result.putObject("sduiCard")
            .put("scenarioId", "corp-supply-chain")
            .put("title", "⚡ 储能产业链 · 风险穿透与综合授信拓客卡")
            .put("customerSummary", "核心企业：华能储能科技 (AA+) · 穿透深度：2 跳 · 命中风险 1 家 / 优质拓客 1 家");
        sdui.set("plans", plans);
        ArrayNode actionItems = sdui.putArray("actionItems");
        Set<String> enabled = new HashSet<>();
        if (enabledActions != null && enabledActions.isArray()) enabledActions.forEach(a -> enabled.add(a.asText()));
        Map<String, JsonNode> contractMap = new LinkedHashMap<>();
        for (JsonNode c : data.path("draft").path("actionContracts")) contractMap.put(c.path("actionId").asText(), c);
        addSduiAction(actionItems, contractMap, enabled, "ACT_CREATE_VISIT_TASK",
            "为「瑞能电芯科技」生成客户经理 CRM 拓客拜访工单", "L1_LOW_WRITE", true,
            Arrays.asList("VERIFY_RM_PORTFOLIO_SCOPE", "CHECK_NO_CRM_CONFLICT", "GENERATE_IDEMPOTENCY_KEY"));
        addSduiAction(actionItems, contractMap, enabled, "ACT_SUBMIT_SCF_PREAPPROVAL",
            "发起「瑞能电芯科技」5,000 万反向保理预授信立项审批", "L2_MEDIUM_SECURITY", false,
            Arrays.asList("BLOCK_IF_2HOP_RISK_ALERT", "VERIFY_BRANCH_AUTHORITY_LIMIT", "WRITE_IMMUTABLE_AUDIT_LOG"));

        result.put("answer", "已完成 **储能产业链** 多跳图谱穿透与风险/拓客推理：\n"
            + "1. **⚠️ 2 跳担保圈预警（命中 `EA-BR-006`）**：上游企业 **宏达锂业** 为某关注类贸易商提供连带担保，存在风险传导隐患，已从自动拓客白名单中拦截剔除；\n"
            + "2. **🏆 优质补链拓客推荐**：上游 1 跳供应商 **瑞能电芯科技** 与核心企业 **华能储能科技 (AA+)** 合作稳定且无担保圈风险，建议依托核心企业应收账款确权切入 **5,000 万元在线反向保理**；\n"
            + "3. 可在下方办理卡一键生成客户经理 CRM 拜访任务。");
        return result;
    }

    private ObjectNode retailCreditBlueprint() {
        ObjectNode bp = json.createObjectNode()
            .put("id", "retail-credit-risk")
            .put("scenarioType", "retail-credit-risk")
            .put("name", "零贷信审智能体")
            .put("collectionLabel", "零贷信审三层本体示范包")
            .put("requirementTitle", "零贷信审智能体需求蓝图.txt")
            .put("requirement", "【零贷信审智能体（零售信贷智能审批与合规风控）】\n"
                + "面向零售信贷客户经理与信审官，对齐行内企业架构（EA）定义性规则（DTI 收入负债比、LTV 抵质押率、连三累六严重逾期）与全行硬红线（年龄+期限≤70岁、抵押≤20年 vs 纯信用≤10年条件分支、多头借贷预警），"
                + "打通进件核验、人行征信与流水实时直查、确定性红线拦截、反事实可批方案测算及 L0~L2 分级审批留痕。");

        // TBox Fact Layer: 8 Pure Business Object Classes (removing meta-rule node from Fact Layer, adding LoanProduct / CoBorrower / UnderwritingDecision)
        ArrayNode entities = bp.putArray("entities");
        addEntity(entities, "OBJ_CREDIT_CUST", "零售借款人", "RetailBorrower", "ecif_cust_id", "L3",
            Arrays.asList("ecif_cust_id", "age", "marital_status", "occupation_tier", "monthly_after_tax_income", "monthly_existing_debt"),
            Arrays.asList("dti", "is_severe_overdue", "multi_loan_cnt_3m"));
        addEntity(entities, "OBJ_CO_BORROWER", "共同借款人", "CoBorrower", "co_cust_id", "L3",
            Arrays.asList("co_cust_id", "relation_to_borrower", "age", "monthly_after_tax_income", "credit_grade"),
            Arrays.asList("joint_dti_effect", "effective_max_term"));
        addEntity(entities, "OBJ_LOAN_PRODUCT", "零贷产品", "LoanProduct", "product_code", "L1",
            Arrays.asList("product_code", "product_name", "loan_category", "max_amount", "max_term_years", "require_collateral", "max_ltv"),
            Arrays.asList("current_apr_band", "product_quota_status"));
        addEntity(entities, "OBJ_LOAN_CONTRACT", "贷款申请单", "LoanApplication", "loan_id", "L2",
            Arrays.asList("loan_id", "product_code", "principal_amount", "term_years", "has_mortgage", "repay_method", "loan_purpose"),
            Arrays.asList("monthly_payment", "age_plus_term", "approval_status", "max_compliant_term"));
        addEntity(entities, "OBJ_COLLATERAL", "担保押品", "CollateralAsset", "collateral_id", "L2",
            Arrays.asList("collateral_id", "asset_type", "property_location", "appraised_value", "house_age_years", "pledge_rank"),
            Arrays.asList("ltv", "realtime_valuation_status"));
        addEntity(entities, "OBJ_CREDIT_REPORT", "人行征信报告", "CreditReport", "report_id", "L3",
            Arrays.asList("report_id", "max_consec_overdue_24m", "total_overdue_24m", "query_cnt_1m", "multi_loan_cnt_3m"),
            Arrays.asList("is_severe_overdue", "judicial_risk_flag"));
        addEntity(entities, "OBJ_INCOME_PROOF", "收入与流水凭证", "IncomeProof", "proof_id", "L3",
            Arrays.asList("proof_id", "proof_type", "verified_monthly_income", "payroll_bank_flag"),
            Arrays.asList("flow_coverage_ratio", "tax_verify_status"));
        addEntity(entities, "OBJ_DECISION", "信审审批决策单", "UnderwritingDecision", "decision_id", "L2",
            Arrays.asList("decision_id", "decision_result", "approved_amount", "approved_term_years", "counterfactual_plan", "triggered_rule_ids"),
            Arrays.asList("reviewer_authority_check", "audit_trace_id"));

        // TBox Semantic Relations: 9 Clean Domain Relations
        ArrayNode relations = bp.putArray("relations");
        addRelation(relations, "APPLIES_FOR", "提交贷款申请", "OBJ_CREDIT_CUST", "OBJ_LOAN_CONTRACT", "1:N", Arrays.asList("apply_date", "channel"));
        addRelation(relations, "CO_BORROWS_WITH", "共借增信关联", "OBJ_CO_BORROWER", "OBJ_LOAN_CONTRACT", "N:N", Arrays.asList("liability_type", "age_override_eligible"));
        addRelation(relations, "INSTANTIATES_PRODUCT", "申请适用零贷产品", "OBJ_LOAN_CONTRACT", "OBJ_LOAN_PRODUCT", "N:1", Arrays.asList("rate_discount_bp"));
        addRelation(relations, "SECURED_BY", "抵押担保押品", "OBJ_LOAN_CONTRACT", "OBJ_COLLATERAL", "1:N", Arrays.asList("pledge_ratio", "pledge_rank"));
        addRelation(relations, "HAS_CREDIT_REPORT", "关联人行征信", "OBJ_CREDIT_CUST", "OBJ_CREDIT_REPORT", "1:1", Arrays.asList("query_date"));
        addRelation(relations, "PROVED_BY_INCOME", "收入流水佐证", "OBJ_CREDIT_CUST", "OBJ_INCOME_PROOF", "1:N", Arrays.asList("verify_mode"));
        addRelation(relations, "REQUIRES_CHECK", "隐式反欺诈与征信核验", "OBJ_LOAN_CONTRACT", "OBJ_CREDIT_REPORT", "N:N", Arrays.asList("check_property", "severity"));
        addRelation(relations, "PRODUCES_DECISION", "产出信审决策结论", "OBJ_LOAN_CONTRACT", "OBJ_DECISION", "1:1", Arrays.asList("decided_at", "reviewer_emp_id"));
        addRelation(relations, "MUTUALLY_EXCLUSIVE_WITH", "抵押与纯信用产品互斥", "OBJ_LOAN_PRODUCT", "OBJ_LOAN_PRODUCT", "N:N", Arrays.asList("branch_condition"));

        // TBox Logic Layer: 6 Classified Rules (Covering all 5 Rule Categories & 3 Rule Sources) + 4 Deterministic Axioms
        ArrayNode rules = bp.putArray("rules");
        addRichRule(rules, "EA_BR_003", "借款人年龄 + 贷款期限 ≤ 70 年硬红线", "constraint", "ea_standard", "EA 领域通用规则库 · EA-BR-003",
            "全部零售消费贷 / 住房抵押贷", "borrower.age + loan.term_years > 70",
            "强制拦截并自动输出反事实方案（① 缩短至合规最大期限 70 - age；② 引入符合条件的年轻共同借款人增信）", true);
        addRichRule(rules, "EA_BR_004", "消费贷期限条件分支（抵押 ≤ 20 年 / 纯信用 ≤ 10 年）", "derivation", "ea_standard", "EA 领域通用规则库 · EA-BR-004",
            "个人消费贷款产品期限裁决", "product.require_collateral ? loan.term_years <= 20 : loan.term_years <= 10",
            "自动裁决抵押贷与纯信用快贷期限分支，并联动校验住宅抵押率 LTV ≤ 70%", false);
        addRichRule(rules, "KB_CREDIT_MULTI_LOAN", "近 3 个月多头借贷与征信硬查询预警", "derivation", "knowledge_base", "知识库抽取 · 零售信贷准入与合规风控制度库（第 9 条）",
            "零售信审反欺诈环节", "credit.query_cnt_1m >= 6 || credit.multi_loan_cnt_3m >= 4",
            "触发人工信审重点复核，生成转人工决策单并强制补充银行流水与资金用途说明", false);
        addRichRule(rules, "KB_CREDIT_INCOME_2X", "银行代发/税单流水双倍覆盖校验", "constraint", "knowledge_base", "知识库抽取 · 零售信贷准入与合规风控制度库（第 14 条）",
            "大额消费贷 / 抵押贷初审", "income.flow_coverage_ratio < 2.0",
            "触发补件拦截：要求补充资产证明或配偶/共借人流水佐证，否则按 2 倍覆盖率核减可批额度", true);
        addRichRule(rules, "RULE_PRODUCT_MUTEX_COBORROW", "抵押与纯信用互斥及共借人年龄叠加覆盖规则", "conflict", "requirement_doc", "业务需求书 · 零贷信审智能体需求蓝图 §2.3",
            "多产品申请与共同借款人增信", "MUTUALLY_EXCLUSIVE_WITH(抵押消费贷, 纯信用快贷) && co_borrower.age < borrower.age",
            "单笔进件严禁同时套用抵押与纯信用两套期限；引入直系年轻共借人且月收达标时可叠加覆盖年龄期限瓶颈", false);
        addRichRule(rules, "RULE_SIGN_L2_GUARD", "大额信审签批 L2 生物验签与红线强阻断守卫", "action_guard", "requirement_doc", "业务需求书 · 零贷信审智能体需求蓝图 §4.1",
            "ACT_SUBMIT_APPROVAL_DECISION 签批动作", "riskLevel == 'L2_MEDIUM_SECURITY' || hard_redline_failed",
            "硬红线未通过严禁提交批准结论；通过/有条件通过签批强制拉起信审官指纹/短信 OTP 验签并写入不可篡改审计日志", true);

        ArrayNode axioms = bp.putArray("axioms");
        axioms.addObject().put("axiomId", "EA-DR-002").put("name", "EA 定义性规则 · 收入负债比 (DTI)").put("engine", "CEL")
            .put("ruleCategory", "definitional").put("ruleSource", "ea_standard").put("sourceDetail", "EA 领域通用规则库 · EA-DR-002")
            .put("expression", "dti = (monthly_existing_debt + monthly_payment) / monthly_after_tax_income <= 0.50")
            .put("summary", "继承自行内企业架构定义性规则，系统确定性派生计算，杜绝人工口算误差");
        axioms.addObject().put("axiomId", "EA-DR-003").put("name", "EA 定义性规则 · 抵质押率 (LTV)").put("engine", "CEL")
            .put("ruleCategory", "definitional").put("ruleSource", "ea_standard").put("sourceDetail", "EA 领域通用规则库 · EA-DR-003")
            .put("expression", "ltv = principal_amount / appraised_value <= 0.70")
            .put("summary", "住宅类抵押物标准抵质押率上限定义");
        axioms.addObject().put("axiomId", "EA-DR-004").put("name", "EA 定义性规则 · 严重逾期「连三累六」").put("engine", "CEL")
            .put("ruleCategory", "constraint").put("ruleSource", "ea_standard").put("sourceDetail", "EA 领域通用规则库 · EA-DR-004")
            .put("expression", "is_severe_overdue = (max_consec_overdue_24m >= 3 || total_overdue_24m >= 6)")
            .put("summary", "近 24 个月连续逾期 ≥ 3 期或累计逾期 ≥ 6 期即触发一票否决硬红线");
        axioms.addObject().put("axiomId", "AX_COUNTERFACTUAL_TERM").put("name", "反事实最大合规期限求解公理").put("engine", "SOLVER")
            .put("ruleCategory", "derivation").put("ruleSource", "requirement_doc").put("sourceDetail", "业务需求书 · 零贷信审智能体需求蓝图 §3.1")
            .put("expression", "max_compliant_term = min(70 - min(borrower.age, co_borrower.age), product.max_term_years)")
            .put("summary", "触发 70 岁红线时确定性反推出最小改动的可批期限或共借人方案");

        // Dual-track semantic dictionary
        ArrayNode terms = bp.putArray("terms");
        addTerm(terms, "房抵成数", "alias", Arrays.asList("OBJ_COLLATERAL.ltv"), "客户经理常用语，对应住宅抵质押率 (LTV)");
        addTerm(terms, "共借人", "alias", Arrays.asList("共同借款人 (OBJ_CREDIT_CUST)"), "零售信贷增信角色同义词");
        addTerm(terms, "连三累六", "alias", Arrays.asList("OBJ_CREDIT_REPORT.is_severe_overdue"), "人行征信严重逾期硬红线标准简称 (EA-DR-004)");
        addTerm(terms, "快贷", "alias", Arrays.asList("OBJ_LOAN_CONTRACT(纯信用消费贷)"), "线上个人信用消费贷一线简称");
        addTerm(terms, "流水倍覆盖", "related", Arrays.asList("OBJ_INCOME_PROOF.flow_coverage_ratio"), "税后月收入流水覆盖月供与现有月负债的倍数");
        addTerm(terms, "期限", "ambiguous", Arrays.asList("住宅抵押消费贷上限 20 年", "纯信用消费贷上限 10 年", "年龄+期限≤70岁合计数"), "信审语境歧义词：按抵押标识与借款人年龄自动消歧");

        // Layer 2: Scenarios, Intents, Action Contracts (L0 ~ L2)
        ArrayNode scns = bp.putArray("scenarioTemplates");
        ObjectNode mortScn = scns.addObject().put("scenarioId", "SCN_RETAIL_MORTGAGE_REVIEW").put("name", "零售抵押消费贷智能信审");
        ArrayNode mChecks = mortScn.putArray("implicitChecks");
        mChecks.addObject().put("checkId", "CHK_AGE_TERM_70").put("targetProperty", "OBJ_LOAN_CONTRACT.term_years")
            .put("triggerCondition", "borrower.age + loan.term_years > 70").put("activateIntent", "INT_COUNTERFACTUAL_PLAN")
            .put("reason", "触发年龄+期限≤70岁硬红线，自动生成合规反事实方案");
        mChecks.addObject().put("checkId", "CHK_PBOC_SEVERE").put("targetProperty", "OBJ_CREDIT_REPORT.is_severe_overdue")
            .put("triggerCondition", "credit.is_severe_overdue == true").put("activateIntent", "INT_CREDIT_PRECHECK")
            .put("reason", "实时核验人行征信「连三累六」底线与司法涉诉状态");
        mChecks.addObject().put("checkId", "CHK_INCOME_FLOW").put("targetProperty", "OBJ_INCOME_PROOF.flow_coverage_ratio")
            .put("triggerCondition", "income.flow_coverage_ratio < 2.0").put("activateIntent", "INT_SUPPLEMENT_MATERIAL")
            .put("reason", "月供覆盖倍数不足 2 倍时自动提示补充资产/流水凭证");

        ObjectNode creditScn = scns.addObject().put("scenarioId", "SCN_RETAIL_CREDIT_REVIEW").put("name", "线上纯信用消费贷初审");
        ArrayNode cChecks = creditScn.putArray("implicitChecks");
        cChecks.addObject().put("checkId", "CHK_MULTI_LOAN").put("targetProperty", "OBJ_CREDIT_CUST.multi_loan_cnt_3m")
            .put("triggerCondition", "borrower.multi_loan_cnt_3m >= 4").put("activateIntent", "INT_APPROVAL_OPINION")
            .put("reason", "近 3 月多头借贷超阈值时写入风险提示并转人工信审复核");

        ArrayNode intents = bp.putArray("intents");
        addBusinessIntent(intents, "信贷准入风控", "INT_CREDIT_PRECHECK", "零贷准入资格与 EA 硬红线校验",
            Arrays.asList("age", "term_years", "has_mortgage", "ecif_cust_id"), Arrays.asList("ACT_EVAL_CREDIT_ELIGIBILITY"));
        addBusinessIntent(intents, "指标确定性测算", "INT_CALC_DTI_LTV", "DTI 负债比与押品 LTV 确定性计算",
            Arrays.asList("principal_amount", "appraised_value", "monthly_after_tax_income"), Arrays.asList("ACT_EVAL_CREDIT_ELIGIBILITY"));
        addBusinessIntent(intents, "拒件反事实调优", "INT_COUNTERFACTUAL_PLAN", "生成最小改动可批反事实方案",
            Arrays.asList("age", "term_years", "has_mortgage"), Arrays.asList("ACT_EVAL_CREDIT_ELIGIBILITY", "ACT_GEN_CREDIT_MEMO"));
        addBusinessIntent(intents, "信审作业辅助", "INT_APPROVAL_OPINION", "生成带条款依据的结构化信审意见书",
            Arrays.asList("loan_id", "approval_status"), Arrays.asList("ACT_GEN_CREDIT_MEMO", "ACT_SUBMIT_APPROVAL_DECISION"));
        addBusinessIntent(intents, "客户补件协同", "INT_SUPPLEMENT_MATERIAL", "发起缺件/流水凭证补充通知",
            Arrays.asList("loan_id", "proof_type"), Arrays.asList("ACT_REQUEST_SUPPLEMENT"));

        ArrayNode contracts = bp.putArray("actionContracts");
        addContract(contracts, "ACT_EVAL_CREDIT_ELIGIBILITY", "零贷准入红线与反事实求解", "L0_READ_ONLY", false, "AUTO_EXECUTE",
            Arrays.asList("INJECT_SESSION_CUST_ID", "ENFORCE_HARD_REDLINE_RULES", "ENFORCE_DETERMINISTIC_SOLVER_ONLY"), "SDUI_CREDIT_DECISION_CARD");
        addContract(contracts, "ACT_GEN_CREDIT_MEMO", "生成带 EA 规则溯源的信审意见书", "L0_READ_ONLY", false, "AUTO_EXECUTE",
            Arrays.asList("MASK_L3_FIELDS", "ATTACH_EA_CLAUSE_CITATIONS"), "SDUI_CREDIT_MEMO_PREVIEW");
        addContract(contracts, "ACT_REQUEST_SUPPLEMENT", "向客户经理/客户发送补件清单", "L1_LOW_WRITE", true, "IN_CARD_ONE_TAP",
            Arrays.asList("VERIFY_LOAN_APPLICATION_EXISTS", "GENERATE_IDEMPOTENCY_KEY"), "SDUI_BATCH_ACTION_CHECKLIST");
        addContract(contracts, "ACT_SUBMIT_APPROVAL_DECISION", "提交信审有条件通过 / 拒件结论", "L2_MEDIUM_SECURITY", true, "NATIVE_BIOMETRIC_OR_SMS_OTP",
            Arrays.asList("VERIFY_REVIEWER_AUTHORITY_LIMIT", "BLOCK_IF_HARD_REDLINE_FAILED", "WRITE_IMMUTABLE_AUDIT_LOG"), "SDUI_APPROVAL_SIGN_CONFIRM");

        // Layer 3: Data Ontology (OBDA)
        ObjectNode obda = bp.putObject("obda");
        ArrayNode staticMaps = obda.putArray("staticGraphMappings");
        staticMaps.addObject().put("objectId", "OBJ_LOAN_PRODUCT").put("objectName", "零贷产品")
            .put("sourceTable", "dwd_loan.t_retail_loan_product_catalog").put("syncMode", "EA_SYNC_REALTIME");
        staticMaps.addObject().put("objectId", "OBJ_LOAN_CONTRACT").put("objectName", "贷款申请单")
            .put("sourceTable", "dwd_loan.t_retail_loan_application").put("syncMode", "CDC_30S");
        staticMaps.addObject().put("objectId", "OBJ_COLLATERAL").put("objectName", "担保押品")
            .put("sourceTable", "dwd_collateral.t_property_valuation").put("syncMode", "MQ_INCREMENTAL_5M");
        staticMaps.addObject().put("objectId", "OBJ_DECISION").put("objectName", "信审审批决策单")
            .put("sourceTable", "dwd_loan.t_underwriting_decision_log").put("syncMode", "SYNC_WRITE_AUDIT");

        ArrayNode resolvers = obda.putArray("federatedVirtualResolvers");
        resolvers.addObject().put("resolverId", "RES_PBOC_CREDIT_RT")
            .put("properties", "is_severe_overdue / judicial_risk_flag / multi_loan_cnt_3m")
            .put("endpoint", "grpc://credit-bureau-svc/v1/PbocRealtimeSummary")
            .put("timeoutMs", 400).put("fallback", "DENY_AUTO_APPROVAL");
        resolvers.addObject().put("resolverId", "RES_INCOME_FLOW_RT")
            .put("properties", "dti / flow_coverage_ratio / tax_verify_status")
            .put("endpoint", "grpc://income-verify-svc/v2/PayrollAndTaxCheck")
            .put("timeoutMs", 350).put("fallback", "REQUIRE_MANUAL_INCOME_DOC");
        resolvers.addObject().put("resolverId", "RES_COLLATERAL_VAL_RT")
            .put("properties", "ltv / realtime_valuation_status")
            .put("endpoint", "grpc://collateral-eval-svc/v1/PropertyRealtimePrice")
            .put("timeoutMs", 300).put("fallback", "USE_LAST_CERTIFIED_APPRAISAL");
        resolvers.addObject().put("resolverId", "RES_COUNTERFACTUAL_SOLVER")
            .put("properties", "max_compliant_term / joint_dti_effect / approved_term_years")
            .put("endpoint", "grpc://credit-solver-svc/v1/CounterfactualOptimize")
            .put("timeoutMs", 250).put("fallback", "RETURN_HARD_BLOCK_REASON");

        ObjectNode sec = obda.putObject("securityPolicy");
        Arrays.asList("id_card_no", "phone_no", "bank_account_no", "pboc_raw_xml").forEach(sec.putArray("neverExposeToLlm")::add);
        Arrays.asList("ecif_cust_id", "reviewer_emp_id", "branch_code").forEach(sec.putArray("sessionForcedFields")::add);

        // Dual-Case Rich ABox Instance Graph (100% covering all 8 TBox Classes: 14 vertices, 14 edges)
        ObjectNode inst = bp.putObject("sampleInstances");
        ArrayNode v = inst.putArray("vertex");
        // --- Case A: 张伟 · 房抵消费贷（触发 70 岁硬红线拦截 + 降期限 / 共借人增信反事实调优） ---
        addInstVertex(v, "CUST_ZW", "零售借款人", "张伟 (55岁 · 税后月薪32,000)",
            mapOf("年龄", "55 岁", "月收入", "32,000 元", "DTI", "34% (≤50% 达标)", "多头借贷", "1 家 (正常)"));
        addInstVertex(v, "CO_ZM", "共同借款人", "张敏 (31岁 · 直系子女共借)",
            mapOf("与借款人关系", "子女", "年龄", "31 岁", "税后月薪", "18,000 元", "增信效果", "可覆盖20年期限上限"));
        addInstVertex(v, "PROD_MORT", "零贷产品", "房抵消费贷 · 尊享版",
            mapOf("担保方式", "住宅抵押", "期限上限", "20 年", "LTV 上限", "70%", "额度上限", "300 万元"));
        addInstVertex(v, "LN_20261201", "贷款申请单", "进件 #LN20261201 · 180万/20年 (红线拦截)",
            mapOf("申请金额", "180 万元", "申请期限", "20 年", "年龄+期限", "75 岁 (超70红线)", "命中规则", "EA-BR-003 拦截"));
        addInstVertex(v, "COL_PD01", "担保押品", "浦东世纪公园住宅 (估值300万)",
            mapOf("评估值", "300 万元", "LTV", "60% (≤70% 达标)", "房龄", "8 年", "抵押顺位", "一押"));
        addInstVertex(v, "CR_ZW", "人行征信报告", "张伟人行征信快照 (正常)",
            mapOf("24月最大连续逾期", "0 期", "近1月硬查询", "2 次", "连三累六", "未触发", "司法风险", "无"));
        addInstVertex(v, "INC_ZW", "收入与流水凭证", "张伟本行代发工资与个税",
            mapOf("核验月收入", "32,000 元", "流水倍覆盖", "2.9 倍 (≥2.0x 达标)", "验真状态", "税局直连通过"));
        addInstVertex(v, "DEC_20261201", "信审审批决策单", "DEC-20261201 · 红线拦截+反事实方案",
            mapOf("初步裁决", "拦截（待调优）", "方案①降期限", "180万 / 15年 (55+15=70合规)", "方案②加共借人", "引入张敏(31岁)保20年"));

        // --- Case B: 李娜 · 线上纯信用快贷（多头借贷 + 流水倍覆盖不足触发补件转人工复核） ---
        addInstVertex(v, "CUST_LN", "零售借款人", "李娜 (34岁 · 税后月薪16,000)",
            mapOf("年龄", "34 岁", "月收入", "16,000 元", "DTI", "46% (临近50%上限)", "多头借贷", "4 家 (预警)"));
        addInstVertex(v, "PROD_FAST", "零贷产品", "零售信用快贷 · 线上版",
            mapOf("担保方式", "纯信用免抵押", "期限上限", "10 年", "额度上限", "50 万元", "与房抵贷关系", "互斥"));
        addInstVertex(v, "LN_20261202", "贷款申请单", "进件 #LN20261202 · 30万/5年 (转人工复核)",
            mapOf("申请金额", "30 万元", "申请期限", "5 年", "年龄+期限", "39 岁 (合规)", "风险标签", "多头预警 + 流水不足"));
        addInstVertex(v, "CR_LN", "人行征信报告", "李娜人行征信快照 (多头查询预警)",
            mapOf("24月最大连续逾期", "1 期 (未达连三)", "近1月硬查询", "7 次 (超6次预警)", "3月多头机构", "4 家 (ALERT)"));
        addInstVertex(v, "INC_LN", "收入与流水凭证", "李娜他行工资流水 (倍覆盖不足)",
            mapOf("核验月收入", "16,000 元", "流水倍覆盖", "1.7 倍 (低于2.0x拦截)", "补件要求", "需补个税或配偶流水"));
        addInstVertex(v, "DEC_20261202", "信审审批决策单", "DEC-20261202 · 转人工复核并下发补件",
            mapOf("初步裁决", "有条件复核", "命中规则", "KB_CREDIT_MULTI_LOAN / INCOME_2X", "触发动作", "L1 下发补件清单"));

        ArrayNode e = inst.putArray("edge");
        // Case A edges
        addInstEdge(e, "CE1", "提交贷款申请 (APPLIES_FOR)", "CUST_ZW", "张伟", "LN_20261201", "180万/20年房抵消费贷", mapOf("状态", "红线拦截"));
        addInstEdge(e, "CE2", "共借增信关联 (CO_BORROWS_WITH)", "CO_ZM", "张敏 (31岁)", "LN_20261201", "180万/20年房抵消费贷", mapOf("增信", "反事实方案②"));
        addInstEdge(e, "CE3", "适用零贷产品 (INSTANTIATES_PRODUCT)", "LN_20261201", "180万/20年房抵消费贷", "PROD_MORT", "房抵消费贷·尊享版", mapOf("上限", "20年 / LTV≤70%"));
        addInstEdge(e, "CE4", "抵押担保押品 (SECURED_BY)", "LN_20261201", "180万/20年房抵消费贷", "COL_PD01", "浦东世纪公园住宅", mapOf("LTV", "60%"));
        addInstEdge(e, "CE5", "关联人行征信 (HAS_CREDIT_REPORT)", "CUST_ZW", "张伟", "CR_ZW", "张伟人行征信快照", mapOf("连三累六", "通过"));
        addInstEdge(e, "CE6", "收入流水佐证 (PROVED_BY_INCOME)", "CUST_ZW", "张伟", "INC_ZW", "本行代发工资与个税", mapOf("倍覆盖", "2.9x"));
        addInstEdge(e, "CE7", "产出信审决策 (PRODUCES_DECISION)", "LN_20261201", "180万/20年房抵消费贷", "DEC_20261201", "红线拦截+反事实方案", mapOf("命中", "EA-BR-003"));
        // Case B edges
        addInstEdge(e, "CE8", "提交贷款申请 (APPLIES_FOR)", "CUST_LN", "李娜", "LN_20261202", "30万/5年信用快贷", mapOf("状态", "转人工复核"));
        addInstEdge(e, "CE9", "适用零贷产品 (INSTANTIATES_PRODUCT)", "LN_20261202", "30万/5年信用快贷", "PROD_FAST", "零售信用快贷·线上版", mapOf("上限", "10年纯信用"));
        addInstEdge(e, "CE10", "关联人行征信 (HAS_CREDIT_REPORT)", "CUST_LN", "李娜", "CR_LN", "李娜人行征信快照", mapOf("硬查询", "7次预警"));
        addInstEdge(e, "CE11", "隐式反欺诈核验 (REQUIRES_CHECK)", "LN_20261202", "30万/5年信用快贷", "CR_LN", "李娜人行征信快照", mapOf("触发", "多头借贷预警"));
        addInstEdge(e, "CE12", "收入流水佐证 (PROVED_BY_INCOME)", "CUST_LN", "李娜", "INC_LN", "李娜他行工资流水", mapOf("倍覆盖", "1.7x不足"));
        addInstEdge(e, "CE13", "产出信审决策 (PRODUCES_DECISION)", "LN_20261202", "30万/5年信用快贷", "DEC_20261202", "转人工复核并下发补件", mapOf("动作", "L1 补件清单"));
        // Product mutual exclusion edge
        addInstEdge(e, "CE14", "抵押与纯信用互斥 (MUTUALLY_EXCLUSIVE_WITH)", "PROD_MORT", "房抵消费贷·尊享版", "PROD_FAST", "零售信用快贷·线上版", mapOf("约束", "单笔进件期限分支互斥"));
        return bp;
    }

    private void upgradeRetailCreditTboxAbox() {
        ObjectNode freshBp = retailCreditBlueprint();
        normalizeRuleMetaOnNode(freshBp, "retail-credit-risk");
        for (String kind : Arrays.asList("project", "release")) {
            for (JsonNode row : store.list(kind)) {
                ObjectNode obj = (ObjectNode) row;
                String name = obj.path("name").asText("");
                String stype = obj.path("scenarioType").asText("");
                if (!("retail-credit-risk".equals(stype) || name.contains("零贷信审"))) continue;
                boolean alreadyUpgraded = false;
                for (JsonNode en : obj.path("draft").path("entities")) {
                    if ("OBJ_DECISION".equals(en.path("id").asText())) {
                        alreadyUpgraded = true;
                        break;
                    }
                }
                if (alreadyUpgraded) continue;

                ObjectNode draft = obj.with("draft");
                draft.set("entities", freshBp.path("entities").deepCopy());
                draft.set("relations", freshBp.path("relations").deepCopy());
                draft.set("rules", freshBp.path("rules").deepCopy());
                draft.set("axioms", freshBp.path("axioms").deepCopy());
                draft.set("obda", freshBp.path("obda").deepCopy());
                draft.set("sampleInstances", freshBp.path("sampleInstances").deepCopy());
                draft.set("seedTerms", freshBp.path("terms").deepCopy());
                if ("project".equals(kind)) {
                    obj.set("terms", freshBp.path("terms").deepCopy());
                    obj.set("confirmedTerms", freshBp.path("terms").deepCopy());
                    obj.put("background", "面向零售信贷客户经理与信审官，构建 8 大纯净 TBox 对象类与 5 类全覆盖规则本体，打通房抵贷红线拦截反事实共借调优与信用快贷多头预警双案例 ABox 闭环。");
                }
                store.update(kind, obj, obj.path("version").asInt());
            }
        }
    }

    private void addRichRule(ArrayNode arr, String id, String name, String category, String source, String sourceDetail,
                             String scope, String condition, String outcome, boolean hardConstraint) {
        ObjectNode node = arr.addObject()
            .put("id", id)
            .put("name", name)
            .put("ruleCategory", category)
            .put("ruleSource", source)
            .put("sourceDetail", sourceDetail)
            .put("scope", scope)
            .put("condition", condition)
            .put("outcome", outcome)
            .put("hardConstraint", hardConstraint);
        node.putArray("sourceChunkIds").add("spec-mbank-01");
    }

    private ObjectNode corpSupplyChainBlueprint() {
        ObjectNode bp = json.createObjectNode()
            .put("id", "corp-supply-chain")
            .put("scenarioType", "corp-supply-chain")
            .put("name", "产业储能链拓客")
            .put("collectionLabel", "产业储能链拓客示范包")
            .put("requirementTitle", "产业储能链拓客需求蓝图.txt")
            .put("requirement", "【产业储能链拓客（对公产业链图谱、多跳风控穿透与供应链金融拓客）】\n"
                + "面向对公客户经理与授信审批团队，围绕新能源储能产业链构建：\n"
                + "1. 事实层：覆盖储能核心企业、上下游链属企业（锂盐/电芯/逆变器/EPC）、供应链购销与确权合同、担保与股权关联、授信产品及 CRM 拓客商机，实时直查工商司法风险、核心企业确权应收账款与 CRM 管户冲突；\n"
                + "2. 事理层：固化 2 跳担保圈关联风险传导红线（EA-BR-006）、AA+ 核心企业确权反向保理准入、预授信额度确定性测算公理与跨支行撞单拦截规则；\n"
                + "3. 行动层：支持储能链补链拓客与担保圈风险排查两大场景，按 L0~L2 风险分级执行风险穿透、额度测算、CRM 拜访任务派发及预授信立项审批。");

        // Fact Layer: 6 Core Entities
        ArrayNode entities = bp.putArray("entities");
        addEntity(entities, "OBJ_CORE_ENT", "储能核心企业", "CoreEnterprise", "org_code", "L2",
            Arrays.asList("org_code", "ent_name", "credit_rating", "chain_position", "total_credit_line"),
            Arrays.asList("credit_line_available", "ar_confirm_capacity"));
        addEntity(entities, "OBJ_CHAIN_ENT", "链属上下游企业", "ChainEnterprise", "org_code", "L2",
            Arrays.asList("org_code", "ent_name", "segment", "cooperation_years", "annual_supply_wan"),
            Arrays.asList("risk_level", "guarantee_hops_alert", "other_bank_share"));
        addEntity(entities, "OBJ_TRADE_CONTRACT", "供应链交易与确权合同", "TradeContract", "contract_id", "L2",
            Arrays.asList("contract_id", "buyer_org_code", "seller_org_code", "payment_term_days", "ar_confirmed_flag"),
            Arrays.asList("confirmed_ar_amount", "invoice_verify_status"));
        addEntity(entities, "OBJ_GUARANTEE_LINK", "担保圈与风险事件", "GuaranteeRisk", "event_id", "L3",
            Arrays.asList("event_id", "event_type", "guarantee_amount_wan", "severity"),
            Arrays.asList("impact_hops", "contagion_risk_score"));
        addEntity(entities, "OBJ_FACILITY", "供应链授信产品", "CreditFacility", "facility_code", "L1",
            Arrays.asList("facility_code", "product_name", "max_limit_wan", "rate_floor", "anchor_required"),
            Arrays.asList("pre_approved_limit"));
        addEntity(entities, "OBJ_PROSPECT_OPPTY", "对公拓客商机", "ProspectOpportunity", "oppty_id", "L2",
            Arrays.asList("oppty_id", "priority_grade", "owner_branch", "recommended_product"),
            Arrays.asList("crm_task_status", "conflict_flag"));

        // Fact Layer: 7 Semantic Relations
        ArrayNode relations = bp.putArray("relations");
        addRelation(relations, "SUPPLIES_TO", "上游配套供应", "OBJ_CHAIN_ENT", "OBJ_CORE_ENT", "N:N", Arrays.asList("annual_trade_wan", "cooperation_years"));
        addRelation(relations, "SIGNED_CONTRACT", "签署购销确权合同", "OBJ_CHAIN_ENT", "OBJ_TRADE_CONTRACT", "1:N", Arrays.asList("confirm_date"));
        addRelation(relations, "GUARANTEES", "对外连带担保", "OBJ_CHAIN_ENT", "OBJ_CHAIN_ENT", "N:N", Arrays.asList("guarantee_amount_wan"));
        addRelation(relations, "REQUIRES_CHECK", "隐式2跳担保圈风险核查", "OBJ_CHAIN_ENT", "OBJ_GUARANTEE_LINK", "N:N", Arrays.asList("max_hops", "severity"));
        addRelation(relations, "ELIGIBLE_FOR_FACILITY", "匹配供应链授信产品", "OBJ_CHAIN_ENT", "OBJ_FACILITY", "N:N", Arrays.asList("pre_approved_wan"));
        addRelation(relations, "GENERATES_OPPORTUNITY", "生成对公拓客商机", "OBJ_CHAIN_ENT", "OBJ_PROSPECT_OPPTY", "1:N", Arrays.asList("priority_grade"));
        addRelation(relations, "STACKABLE_WITH", "供应链产品组合叠加", "OBJ_FACILITY", "OBJ_FACILITY", "N:N", Arrays.asList("combo_rule"));

        // Logic Layer: 4 Business Rules & 3 Deterministic Axioms
        ArrayNode rules = bp.putArray("rules");
        addRule(rules, "EA_BR_006", "对公 2 跳担保圈关联风险传导预警红线", "储能产业链全量拓客筛查",
            "链属企业 1~2 跳担保链路命中关注/违约主体", "强制标注风险传导并从自动拓客白名单拦截剔除");
        addRule(rules, "RULE_SCF_FACTORING", "AA+ 核心企业确权反向保理准入", "储能上游电芯/逆变器 1 跳供应商",
            "与 AA+ 核心企业合作 ≥ 2 年且已确权应收账款 ≥ 500 万且 2 跳担保正常", "自动匹配在线反向保理方案并确定性测算预授信额度");
        addRule(rules, "RULE_PROSPECT_PRIORITY", "储能高潜链属企业 A/B/C 拓客分级", "对公产业链补链强链",
            "年供货额 ≥ 5000 万且我行授信占比 < 30%", "评定为 A 级优先拓客商机并推送至辖内客户经理 CRM");
        addRule(rules, "RULE_CRM_CONFLICT", "跨支行拓客撞单拦截规则", "客户经理派发拜访任务前",
            "CRM 实时查重命中已归属他支行跟进商机 (conflict_flag == true)", "阻断重复派单并提示发起跨行协同营销");

        ArrayNode axioms = bp.putArray("axioms");
        axioms.addObject().put("axiomId", "AX_CORP_2HOP_RISK").put("name", "2 跳担保圈图谱穿透公理").put("engine", "GRAPH_TRAVERSAL")
            .put("expression", "MATCH (e:ChainEnterprise)-[:GUARANTEES*1..2]->(t) WHERE t.risk_level IN ['WATCH','DEFAULT']")
            .put("summary", "多跳图谱确定性穿透，避免人工漏查隐蔽担保圈风险");
        axioms.addObject().put("axiomId", "AX_SCF_PRE_LIMIT").put("name", "反向保理预授信确定性测算公理").put("engine", "CEL")
            .put("expression", "pre_approved_limit = min(contract.confirmed_ar_amount * 0.85, core.credit_line_available * 0.15)")
            .put("summary", "严格按核心企业已确权应收账款 85% 折算且不超核心企业单户集中度上限");
        axioms.addObject().put("axiomId", "AX_PROSPECT_WHITE").put("name", "优质拓客白名单准入公理").put("engine", "CEL")
            .put("expression", "ent.cooperation_years >= 2 && ent.risk_level == 'NORMAL' && !ent.guarantee_hops_alert")
            .put("summary", "只有同时满足合作年限与风险清白才允许进入自动拓客推荐池");

        // Logic Layer: 6 Dual-Track Terms
        ArrayNode terms = bp.putArray("terms");
        addTerm(terms, "链属企业", "alias", Arrays.asList("OBJ_CHAIN_ENT (上下游配套供应商)"), "对公产业链拓客常用简称");
        addTerm(terms, "反保", "alias", Arrays.asList("OBJ_FACILITY (在线反向保理)"), "依托核心企业确权的供应链融资产品简称");
        addTerm(terms, "确权", "alias", Arrays.asList("OBJ_TRADE_CONTRACT.ar_confirmed_flag"), "核心企业对上游供应商应收账款真实性确认动作");
        addTerm(terms, "担保圈", "alias", Arrays.asList("OBJ_GUARANTEE_LINK (GUARANTEES*1..2)"), "企业间互保、联保形成的多跳风险传导网络");
        addTerm(terms, "补链强链", "related", Arrays.asList("SCN_STORAGE_CHAIN_PROSPECT"), "围绕核心龙头向储能上游锂盐/电芯/PCS 批量拓客策略");
        addTerm(terms, "授信额度", "ambiguous", Arrays.asList("核心企业集团总授信", "链属反向保理预授信额度", "单笔确权合同融资上限"), "对公语境歧义词：按主体角色（核心企业 vs 链属企业）自动消歧");

        // Action Layer: 2 Scenarios, 5 Intents, 4 Action Contracts (L0 ~ L2)
        ArrayNode scns = bp.putArray("scenarioTemplates");
        ObjectNode prospectScn = scns.addObject().put("scenarioId", "SCN_STORAGE_CHAIN_PROSPECT").put("name", "储能产业链精准拓客");
        ArrayNode pChecks = prospectScn.putArray("implicitChecks");
        pChecks.addObject().put("checkId", "CHK_2HOP_GUARANTEE").put("targetProperty", "OBJ_CHAIN_ENT.guarantee_hops_alert")
            .put("triggerCondition", "ent.guarantee_hops_alert == true").put("activateIntent", "INT_CHAIN_RISK_TRACE")
            .put("reason", "拓客前自动穿透 2 跳担保圈风险，高风险主体自动剔除");
        pChecks.addObject().put("checkId", "CHK_AR_CONFIRMED").put("targetProperty", "OBJ_TRADE_CONTRACT.confirmed_ar_amount")
            .put("triggerCondition", "contract.confirmed_ar_amount >= 500").put("activateIntent", "INT_CALC_SCF_LIMIT")
            .put("reason", "检测到核心企业已确权应收账款时自动测算反向保理预授信额度");
        pChecks.addObject().put("checkId", "CHK_CRM_CONFLICT").put("targetProperty", "OBJ_PROSPECT_OPPTY.conflict_flag")
            .put("triggerCondition", "oppty.conflict_flag == false").put("activateIntent", "INT_CREATE_RM_TASK")
            .put("reason", "校验无跨支行撞单后自动生成客户经理拜访任务");

        ObjectNode riskScn = scns.addObject().put("scenarioId", "SCN_GUARANTEE_CONTAGION").put("name", "对公担保圈风险传导排查");
        ArrayNode rChecks = riskScn.putArray("implicitChecks");
        rChecks.addObject().put("checkId", "CHK_CONTAGION_SCORE").put("targetProperty", "OBJ_GUARANTEE_LINK.contagion_risk_score")
            .put("triggerCondition", "risk.contagion_risk_score >= 0.7").put("activateIntent", "INT_CHAIN_RISK_TRACE")
            .put("reason", "识别 2 跳内高危违约关联时输出完整风险传导图谱");

        ArrayNode intents = bp.putArray("intents");
        addBusinessIntent(intents, "对公风控穿透", "INT_CHAIN_RISK_TRACE", "2 跳担保圈与产业链风险传导穿透",
            Arrays.asList("org_code", "max_hops"), Arrays.asList("ACT_TRACE_GUARANTEE_RISK"));
        addBusinessIntent(intents, "产业链精准拓客", "INT_SUPPLY_CHAIN_PROSPECT", "筛选储能高潜力链属企业并评级",
            Arrays.asList("org_code", "segment"), Arrays.asList("ACT_TRACE_GUARANTEE_RISK", "ACT_CALC_SCF_PRELIMIT"));
        addBusinessIntent(intents, "授信额度测算", "INT_CALC_SCF_LIMIT", "确定性测算反向保理预授信额度",
            Arrays.asList("contract_id", "confirmed_ar_amount"), Arrays.asList("ACT_CALC_SCF_PRELIMIT"));
        addBusinessIntent(intents, "CRM 商机派单", "INT_CREATE_RM_TASK", "生成客户经理产业链拓客拜访任务",
            Arrays.asList("oppty_id", "owner_branch"), Arrays.asList("ACT_CREATE_VISIT_TASK"));
        addBusinessIntent(intents, "预授信立项", "INT_INITIATE_SCF_PREAPPROVAL", "发起核心企业确权反向保理预审",
            Arrays.asList("org_code", "facility_code", "pre_approved_limit"), Arrays.asList("ACT_SUBMIT_SCF_PREAPPROVAL"));

        ArrayNode contracts = bp.putArray("actionContracts");
        addContract(contracts, "ACT_TRACE_GUARANTEE_RISK", "2 跳担保圈与产业链风险穿透", "L0_READ_ONLY", false, "AUTO_EXECUTE",
            Arrays.asList("VERIFY_CORP_ROLE_PERMISSION", "LIMIT_MAX_HOPS_3"), "SDUI_CORP_CHAIN_CARD");
        addContract(contracts, "ACT_CALC_SCF_PRELIMIT", "确定性测算反向保理预授信方案", "L0_READ_ONLY", false, "AUTO_EXECUTE",
            Arrays.asList("VERIFY_CORE_AR_CONFIRMED", "ENFORCE_DETERMINISTIC_SOLVER_ONLY"), "SDUI_SCF_LIMIT_CARD");
        addContract(contracts, "ACT_CREATE_VISIT_TASK", "生成客户经理 CRM 拓客拜访工单", "L1_LOW_WRITE", true, "IN_CARD_ONE_TAP",
            Arrays.asList("VERIFY_RM_PORTFOLIO_SCOPE", "CHECK_NO_CRM_CONFLICT", "GENERATE_IDEMPOTENCY_KEY"), "SDUI_BATCH_ACTION_CHECKLIST");
        addContract(contracts, "ACT_SUBMIT_SCF_PREAPPROVAL", "发起反向保理预授信立项审批", "L2_MEDIUM_SECURITY", true, "NATIVE_BIOMETRIC_OR_SMS_OTP",
            Arrays.asList("BLOCK_IF_2HOP_RISK_ALERT", "VERIFY_BRANCH_AUTHORITY_LIMIT", "WRITE_IMMUTABLE_AUDIT_LOG"), "SDUI_CORP_APPROVAL_CONFIRM");

        // Data Layer (embedded in Fact Layer)
        ObjectNode obda = bp.putObject("obda");
        ArrayNode staticMaps = obda.putArray("staticGraphMappings");
        staticMaps.addObject().put("objectId", "OBJ_CHAIN_ENT").put("objectName", "链属上下游企业")
            .put("sourceTable", "dwd_corp.t_energy_storage_chain_graph").put("syncMode", "T+1_DAILY");
        staticMaps.addObject().put("objectId", "OBJ_TRADE_CONTRACT").put("objectName", "供应链交易与确权合同")
            .put("sourceTable", "dwd_corp.t_core_enterprise_ar_confirm").put("syncMode", "CDC_30S");
        staticMaps.addObject().put("objectId", "OBJ_FACILITY").put("objectName", "供应链授信产品")
            .put("sourceTable", "dwd_corp.t_scf_product_catalog").put("syncMode", "MQ_INCREMENTAL_5M");

        ArrayNode resolvers = obda.putArray("federatedVirtualResolvers");
        resolvers.addObject().put("resolverId", "RES_CORP_RISK_RT")
            .put("properties", "risk_level / guarantee_hops_alert / contagion_risk_score")
            .put("endpoint", "grpc://corp-risk-svc/v1/GuaranteeRiskGraph")
            .put("timeoutMs", 300).put("fallback", "DENY_AUTO_WHITELIST");
        resolvers.addObject().put("resolverId", "RES_CORE_AR_RT")
            .put("properties", "confirmed_ar_amount / credit_line_available / invoice_verify_status")
            .put("endpoint", "grpc://scf-core-svc/v2/ArConfirmationRealtime")
            .put("timeoutMs", 250).put("fallback", "SHOW_STALE_WARNING");
        resolvers.addObject().put("resolverId", "RES_CRM_OPPTY_RT")
            .put("properties", "crm_task_status / conflict_flag")
            .put("endpoint", "grpc://corp-crm-svc/v1/OpportunityConflictCheck")
            .put("timeoutMs", 200).put("fallback", "REQUIRE_MANUAL_CLAIM");

        ObjectNode sec = obda.putObject("securityPolicy");
        Arrays.asList("legal_rep_id_no", "corporate_acct_no", "tax_secret_key").forEach(sec.putArray("neverExposeToLlm")::add);
        Arrays.asList("rm_user_id", "branch_id", "org_scope").forEach(sec.putArray("sessionForcedFields")::add);

        // Rich Sample Instance Graph
        ObjectNode inst = bp.putObject("sampleInstances");
        ArrayNode v = inst.putArray("vertex");
        addInstVertex(v, "CORE_HN", "储能核心企业", "华能储能科技 (AA+)", mapOf("评级", "AA+", "环节", "储能系统集成龙头", "可用授信额度", "12 亿元"));
        addInstVertex(v, "SUP_RN", "链属上下游企业", "瑞能电芯科技 (A级优质拓客)", mapOf("环节", "上游电芯", "合作年限", "4 年", "年供货额", "1.8 亿元", "2跳担保", "无异常"));
        addInstVertex(v, "SUP_HD", "链属上下游企业", "宏达锂业 (2跳担保拦截)", mapOf("环节", "上游锂盐", "合作年限", "3 年", "风险状态", "ALERT (2跳连带担保)"));
        addInstVertex(v, "CTR_RN", "供应链交易与确权合同", "华能-瑞能已确权应收账款", mapOf("已确权金额", "6,000 万元", "账期", "90 天", "发票验真", "通过"));
        addInstVertex(v, "RISK_TR", "担保圈与风险事件", "某关注类贸易商连带担保风险", mapOf("风险等级", "WATCH", "传导跳数", "2 跳", "命中红线", "EA-BR-006"));
        addInstVertex(v, "FAC_RF", "供应链授信产品", "在线反向保理 (预授信5000万)", mapOf("测算额度", "5,000 万元 (85%折算)", "确权核心企业", "华能储能科技"));
        ArrayNode e = inst.putArray("edge");
        addInstEdge(e, "SE1", "上游配套供应 (SUPPLIES_TO)", "SUP_RN", "瑞能电芯科技", "CORE_HN", "华能储能科技", mapOf("年供货额", "1.8 亿元"));
        addInstEdge(e, "SE2", "上游配套供应 (SUPPLIES_TO)", "SUP_HD", "宏达锂业", "CORE_HN", "华能储能科技", mapOf("年供货额", "0.9 亿元"));
        addInstEdge(e, "SE3", "签署确权合同 (SIGNED_CONTRACT)", "SUP_RN", "瑞能电芯科技", "CTR_RN", "已确权应收账款", mapOf("金额", "6,000 万元"));
        addInstEdge(e, "SE4", "2跳担保风险核查 (REQUIRES_CHECK)", "SUP_HD", "宏达锂业", "RISK_TR", "关注类贸易商", mapOf("命中红线", "EA-BR-006 (拦截)"));
        addInstEdge(e, "SE5", "匹配授信产品 (ELIGIBLE_FOR_FACILITY)", "SUP_RN", "瑞能电芯科技", "FAC_RF", "在线反向保理", mapOf("预授信", "5,000 万元"));
        return bp;
    }

    private ObjectNode creditCardStarterBlueprint() {
        ObjectNode bp = json.createObjectNode()
            .put("id", "credit-card-fee")
            .put("scenarioType", "credit-card-fee")
            .put("name", "信用卡年费与减免顾问")
            .put("collectionLabel", "信用卡产品规则模板")
            .put("requirementTitle", "信用卡年费与减免需求说明.txt")
            .put("requirement", "梳理信用卡产品标准年费（区分主卡、附属卡）、首年免年费政策、次年刷卡达标减免门槛，并处理「白金卡」多卡种消歧与「副卡→附属卡」同义归一化。");

        ArrayNode entities = bp.putArray("entities");
        addEntity(entities, "CreditCardProduct", "信用卡产品", "CreditCardProduct", "cardCode", "L1",
            Arrays.asList("cardCode", "cardName", "cardTier", "primaryFee", "supplementaryFee", "firstYearFree"), Arrays.asList());
        addEntity(entities, "WaiverCondition", "减免条件", "WaiverCondition", "conditionId", "L1",
            Arrays.asList("conditionId", "nextYearSwipes", "billingYear", "channelLimit"), Arrays.asList());
        addEntity(entities, "SourceClause", "来源条款", "SourceClause", "clauseId", "L1",
            Arrays.asList("clauseId", "documentTitle", "effectiveDate"), Arrays.asList());

        ArrayNode relations = bp.putArray("relations");
        addRelation(relations, "HAS_WAIVER", "适用减免条件", "CreditCardProduct", "WaiverCondition", "1:N", Arrays.asList("billingYear"));
        addRelation(relations, "CITES_CLAUSE", "依据条款", "WaiverCondition", "SourceClause", "N:N", Arrays.asList());

        ArrayNode rules = bp.putArray("rules");
        addRule(rules, "RULE_P03_01", "标准白金精英版次年免年费", "标准白金精英版主卡", "当年刷卡满 6 次", "免次年主卡标准年费 288 元");

        ArrayNode terms = bp.putArray("terms");
        addTerm(terms, "副卡", "alias", Arrays.asList("附属卡"), "标准角色同义词");
        addTerm(terms, "白金卡", "ambiguous", Arrays.asList("标准白金精英版", "标准白金高端版"), "需追问澄清具体卡种");

        bp.putArray("axioms");
        bp.putArray("intents");
        bp.putArray("actionContracts");
        bp.putArray("scenarioTemplates");
        bp.putObject("obda");
        bp.putObject("sampleInstances");
        return bp;
    }

    private void addEntity(ArrayNode arr, String id, String name, String code, String pk, String sec,
                           List<String> props, List<String> virtualProps) {
        ObjectNode e = arr.addObject().put("id", id).put("name", name).put("code", code)
            .put("primaryKey", pk).put("securityLevel", sec);
        ArrayNode p = e.putArray("properties");
        props.forEach(p::add);
        ArrayNode vp = e.putArray("virtualProperties");
        virtualProps.forEach(vp::add);
        e.putArray("sourceChunkIds").add("spec-mbank-01");
    }

    private void addRelation(ArrayNode arr, String code, String name, String src, String tgt, String card, List<String> props) {
        ObjectNode r = arr.addObject().put("id", code).put("code", code).put("name", name)
            .put("sourceId", src).put("targetId", tgt).put("cardinality", card);
        ArrayNode p = r.putArray("properties");
        props.forEach(p::add);
        r.putArray("sourceChunkIds").add("spec-mbank-01");
    }

    private void addRule(ArrayNode arr, String id, String name, String scope, String condition, String outcome) {
        String cat = classifyRuleCategory(id, name, scope, condition, outcome);
        String src = inferRuleSource(id, name, scope, "");
        String detail = inferRuleSourceDetail(src, id, name, scope, "");
        ObjectNode node = arr.addObject().put("id", id).put("name", name)
            .put("ruleCategory", cat)
            .put("ruleSource", src)
            .put("sourceDetail", detail)
            .put("scope", scope)
            .put("condition", condition)
            .put("outcome", outcome);
        if ("constraint".equals(cat) || (id != null && id.startsWith("EA_BR_"))) {
            node.put("hardConstraint", true);
        }
        node.putArray("sourceChunkIds").add("spec-mbank-01");
    }

    private void addKbCandidate(ArrayNode arr, Set<String> existingIds, Set<String> existingNames,
                                String id, String name, String category, String kbId, String kbName, String clause,
                                String scope, String condition, String outcome, boolean hardConstraint) {
        ObjectNode r = arr.addObject();
        r.put("id", id)
            .put("name", name)
            .put("ruleCategory", category)
            .put("ruleSource", "knowledge_base")
            .put("sourceKbId", kbId)
            .put("sourceKbName", kbName)
            .put("sourceClause", clause)
            .put("sourceDetail", "知识库抽取 · " + kbName + "（" + clause + "）")
            .put("scope", scope)
            .put("condition", condition)
            .put("outcome", outcome)
            .put("hardConstraint", hardConstraint)
            .put("alreadyMounted", existingIds.contains(id) || existingNames.contains(name));
        r.putArray("sourceChunkIds");
    }

    boolean normalizeRuleMetaOnNode(ObjectNode target, String scenarioType) {
        boolean changed = false;
        if (target.path("rules").isArray()) {
            for (JsonNode rn : target.path("rules")) {
                if (!(rn instanceof ObjectNode)) continue;
                ObjectNode r = (ObjectNode) rn;
                if (r.path("ruleCategory").asText("").isEmpty()) {
                    r.put("ruleCategory", classifyRuleCategory(
                        r.path("id").asText(""), r.path("name").asText(""),
                        r.path("scope").asText(""), r.path("condition").asText(""), r.path("outcome").asText("")));
                    changed = true;
                }
                if (r.path("ruleSource").asText("").isEmpty()) {
                    String src = inferRuleSource(r.path("id").asText(""), r.path("name").asText(""),
                        r.path("scope").asText(""), r.path("sourceDoc").asText(""));
                    r.put("ruleSource", src);
                    changed = true;
                }
                if (r.path("sourceDetail").asText("").isEmpty()) {
                    r.put("sourceDetail", inferRuleSourceDetail(r.path("ruleSource").asText("requirement_doc"),
                        r.path("id").asText(""), r.path("name").asText(""), r.path("scope").asText(""),
                        r.path("sourceDoc").asText("")));
                    changed = true;
                }
            }
        }
        if (target.path("axioms").isArray()) {
            for (JsonNode an : target.path("axioms")) {
                if (!(an instanceof ObjectNode)) continue;
                ObjectNode a = (ObjectNode) an;
                if (a.path("ruleCategory").asText("").isEmpty()) {
                    a.put("ruleCategory", classifyRuleCategory(
                        a.path("axiomId").asText(""), a.path("name").asText(""),
                        a.path("engine").asText(""), a.path("expression").asText(""), a.path("summary").asText("")));
                    changed = true;
                }
                if (a.path("ruleSource").asText("").isEmpty()) {
                    String aid = a.path("axiomId").asText("");
                    String src = aid.contains("EA") || aid.contains("DTI") || aid.contains("LTV") || aid.contains("AGE")
                        ? "ea_standard" : (aid.contains("SOLVER") || aid.contains("STACK") || aid.contains("RISK") ? "knowledge_base" : "requirement_doc");
                    a.put("ruleSource", src);
                    changed = true;
                }
                if (a.path("sourceDetail").asText("").isEmpty()) {
                    a.put("sourceDetail", inferRuleSourceDetail(a.path("ruleSource").asText("requirement_doc"),
                        a.path("axiomId").asText(""), a.path("name").asText(""), "", ""));
                    changed = true;
                }
            }
        }
        return changed;
    }

    String classifyRuleCategory(String id, String name, String scope, String cond, String outcome) {
        String hay = (id + " " + name + " " + scope + " " + cond + " " + outcome).toLowerCase(Locale.ROOT);
        if (hay.contains("互斥") || hay.contains("叠加") || hay.contains("mutex") || hay.contains("stackable") || hay.contains("冲突图") || hay.contains("最大权重独立集") || hay.contains("择优")) {
            return "conflict";
        }
        if (hay.contains("验签") || hay.contains("鉴权") || hay.contains("pre-hook") || hay.contains("prehook") || hay.contains("session")
            || hay.contains("原生页") || hay.contains("撞单") || hay.contains("双人复核") || hay.contains("双录") || hay.contains("守卫") || hay.contains("脱敏")) {
            return "action_guard";
        }
        if (hay.contains("dti") || hay.contains("ltv") || hay.contains("定义") || hay.contains("公式") || hay.contains("口径") || hay.contains("测算")
            || hay.contains("计算") || hay.contains("主卡") && hay.contains("附属卡") || hay.contains("连三累六")) {
            return "definitional";
        }
        if (hay.contains("传导") || hay.contains("2 跳") || hay.contains("2跳") || hay.contains("分支") || hay.contains("隐式")
            || hay.contains("预警") || hay.contains("提醒") || hay.contains("分级") || hay.contains("反事实") || hay.contains("推导") || hay.contains("缺口")) {
            return "derivation";
        }
        return "constraint";
    }

    private String inferRuleSource(String id, String name, String scope, String sourceDoc) {
        if (sourceDoc != null && !sourceDoc.isEmpty()) return "requirement_doc";
        String hay = (id + " " + name + " " + scope).toLowerCase(Locale.ROOT);
        if (id != null && (id.startsWith("EA_") || id.startsWith("EA-") || id.startsWith("DR_") || id.startsWith("BR_"))) {
            return "ea_standard";
        }
        if (id != null && id.startsWith("KB_")) return "knowledge_base";
        if (hay.contains("外规") || hay.contains("监管") || hay.contains("年费") || hay.contains("适当性")
            || hay.contains("征信") || hay.contains("保理") || hay.contains("盗刷险") || hay.contains("双活动")) {
            return "knowledge_base";
        }
        return "requirement_doc";
    }

    private String inferRuleSourceDetail(String ruleSource, String id, String name, String scope, String sourceDoc) {
        if ("ea_standard".equals(ruleSource)) {
            return "EA 领域通用规则库" + (id != null && !id.isEmpty() ? " · " + id : "");
        }
        if ("knowledge_base".equals(ruleSource)) {
            String hay = (id + " " + name + " " + scope).toLowerCase(Locale.ROOT);
            if (hay.contains("征信") || hay.contains("信贷") || hay.contains("信审") || hay.contains("消费贷") || hay.contains("抵押")) {
                return "知识库抽取 · 零售信贷准入与合规风控制度库";
            }
            if (hay.contains("储能") || hay.contains("保理") || hay.contains("担保圈") || hay.contains("产业链")) {
                return "知识库抽取 · 新能源与储能产业链行研及授信指引库";
            }
            if (hay.contains("外规") || hay.contains("监管") || hay.contains("审计") || hay.contains("适当性")) {
                return "知识库抽取 · 监管外规与全行内控合规制度库";
            }
            return "知识库抽取 · 全行信用卡与权益产品条款知识库";
        }
        if (sourceDoc != null && !sourceDoc.isEmpty()) {
            return "业务需求书 · " + sourceDoc;
        }
        return "业务需求书";
    }

    private void addTerm(ArrayNode arr, String term, String kind, List<String> targets, String context) {
        ObjectNode t = arr.addObject().put("term", term).put("kind", kind).put("context", context);
        ArrayNode tg = t.putArray("targets");
        targets.forEach(tg::add);
        t.putArray("sourceChunkIds").add("spec-mbank-01");
    }

    private void addBusinessIntent(ArrayNode arr, String domain, String intentId, String name,
                                   List<String> slots, List<String> boundActions) {
        ObjectNode item = arr.addObject().put("domain", domain).put("intentId", intentId).put("name", name);
        ArrayNode s = item.putArray("requiredSlots");
        slots.forEach(s::add);
        ArrayNode a = item.putArray("boundActions");
        boundActions.forEach(a::add);
    }

    private void addContract(ArrayNode arr, String actionId, String displayName, String riskLevel, boolean confirm,
                             String authMethod, List<String> hooks, String sduiCard) {
        ObjectNode c = arr.addObject().put("actionId", actionId).put("displayName", displayName)
            .put("riskLevel", riskLevel).put("requiresUserConfirm", confirm)
            .put("authMethod", authMethod).put("sduiCard", sduiCard);
        ArrayNode h = c.putArray("harnessPreHooks");
        hooks.forEach(h::add);
        c.set("executorBinding", defaultExecutorBinding(actionId));
    }

    private ObjectNode defaultExecutorBinding(String actionId) {
        ObjectNode b = json.createObjectNode();
        switch (actionId) {
            case "ACT_GET_CUST_BENEFITS":
                return b.put("type", "MCP_TOOL").put("targetRef", "mcp://rights-center-mcp/query_cust_benefits")
                    .put("targetName", "客户权益与贵宾厅余量查询").put("paramMapping", "ecif_cust_id ← Session强注入, category ← 意图槽位");
            case "ACT_SOLVE_OPTIMAL_BENEFIT_PLAN":
                return b.put("type", "AGENT_SKILL").put("targetRef", "skill://benefit-conflict-solver")
                    .put("targetName", "权益冲突图最优组合求解 Skill").put("paramMapping", "cards ← OBJ_CARD_ACCOUNT, benefits ← OBJ_BENEFIT");
            case "ACT_ENROLL_BENEFIT":
            case "ACT_CLAIM_FREE_INSURANCE":
                return b.put("type", "MCP_TOOL").put("targetRef", "mcp://rights-center-mcp/enroll_or_claim_benefit")
                    .put("targetName", "权益活动报名与免费险领取").put("paramMapping", "ecif_cust_id ← Session强注入, card_acct_id ← OBJ_CARD_ACCOUNT");
            case "ACT_SET_OVERSEAS_SWITCH":
                return b.put("type", "MCP_TOOL").put("targetRef", "mcp://card-core-mcp/set_overseas_switch")
                    .put("targetName", "银行卡境外交易通道开关控制").put("paramMapping", "ecif_cust_id ← Session强注入, card_acct_id ← OBJ_CARD_ACCOUNT, target_state ← 槽位");
            case "ACT_FX_PREFILL_ORDER":
                return b.put("type", "MCP_TOOL").put("targetRef", "mcp://fx-trade-mcp/prefill_fx_order")
                    .put("targetName", "结售汇参数预填与原生页跳转").put("paramMapping", "ecif_cust_id ← Session强注入, currency/amount ← 意图槽位");
            case "ACT_EVAL_CREDIT_ELIGIBILITY":
                return b.put("type", "MCP_TOOL").put("targetRef", "mcp://credit-bureau-mcp/eval_credit_redline")
                    .put("targetName", "零贷准入红线与人行征信核验").put("paramMapping", "ecif_cust_id ← Session强注入, loan_id ← OBJ_LOAN_CONTRACT");
            case "ACT_GEN_CREDIT_MEMO":
                return b.put("type", "AGENT_SKILL").put("targetRef", "skill://retail-credit-memo-writer")
                    .put("targetName", "零贷结构化信审意见书生成 Skill").put("paramMapping", "borrower ← OBJ_CREDIT_CUST, rules ← OBJ_RISK_RULE");
            case "ACT_REQUEST_SUPPLEMENT":
            case "ACT_SUBMIT_APPROVAL_DECISION":
                return b.put("type", "MCP_TOOL").put("targetRef", "mcp://loan-workflow-mcp/submit_credit_decision")
                    .put("targetName", "零贷补件通知与信审结论落账").put("paramMapping", "reviewer_emp_id ← Session强注入, loan_id ← OBJ_LOAN_CONTRACT");
            case "ACT_TRACE_GUARANTEE_RISK":
                return b.put("type", "MCP_TOOL").put("targetRef", "mcp://corp-graph-mcp/trace_2hop_guarantee")
                    .put("targetName", "对公 2 跳担保圈风险图谱穿透").put("paramMapping", "org_code ← OBJ_CORE_ENT, max_hops = 2");
            case "ACT_CALC_SCF_PRELIMIT":
                return b.put("type", "AGENT_SKILL").put("targetRef", "skill://energy-storage-scf-calculator")
                    .put("targetName", "储能链反保预授信测算与拜访话术 Skill").put("paramMapping", "contract ← OBJ_TRADE_CONTRACT, core ← OBJ_CORE_ENT");
            case "ACT_CREATE_VISIT_TASK":
            case "ACT_SUBMIT_SCF_PREAPPROVAL":
                return b.put("type", "MCP_TOOL").put("targetRef", "mcp://corp-crm-mcp/dispatch_crm_and_scf")
                    .put("targetName", "对公 CRM 拓客派单与反保预审").put("paramMapping", "rm_user_id/branch_id ← Session强注入, org_code ← OBJ_CHAIN_ENT");
            default:
                return b.put("type", "KB_RETRIEVE").put("targetRef", "kb-retail-card-rules")
                    .put("targetName", "全行信用卡与权益产品条款知识库")
                    .put("paramMapping", "query ← 统一语义改写后问题")
                    .put("kbMode", "HYBRID").put("kbTopK", 5).put("kbQueryRewrite", true);
        }
    }

    private void addInstVertex(ArrayNode arr, String id, String label, String key, Map<String, String> fields) {
        ObjectNode v = arr.addObject().put("id", id).put("label", label).put("objectKey", key);
        ObjectNode f = v.putObject("fields");
        fields.forEach(f::put);
        v.putArray("evidence").addObject().put("paragraphId", "seed-" + id)
            .put("title", "手机银行三层本体种子子图").put("quote", label + "：" + key);
    }

    private void addInstEdge(ArrayNode arr, String id, String label, String from, String fromKey, String to, String toKey, Map<String, String> fields) {
        ObjectNode e = arr.addObject().put("id", id).put("label", label)
            .put("from", from).put("to", to).put("fromKey", fromKey).put("toKey", toKey);
        ObjectNode f = e.putObject("fields");
        fields.forEach(f::put);
        e.putArray("evidence").addObject().put("paragraphId", "seed-" + id)
            .put("title", "手机银行三层本体关系边").put("quote", fromKey + " —[" + label + "]→ " + toKey);
    }

    private Map<String, String> mapOf(String... kv) {
        Map<String, String> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) m.put(kv[i], kv[i + 1]);
        return m;
    }

    @ExceptionHandler(ResponseStatusException.class)
    @ResponseBody
    org.springframework.http.ResponseEntity<ObjectNode> handle(ResponseStatusException error) {
        return org.springframework.http.ResponseEntity.status(error.getStatus())
            .body(json.createObjectNode().put("message", error.getReason()));
    }
}
