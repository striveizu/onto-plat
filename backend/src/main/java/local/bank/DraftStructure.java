package local.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

final class DraftStructure {
    static final String SCHEMA_VERSION = "vertex-edge-v1";

    private DraftStructure() {}

    static boolean isAbstract(JsonNode owner) {
        return SCHEMA_VERSION.equals(owner.path("schemaVersion").asText());
    }

    static ObjectNode schema(JsonNode draft) {
        ObjectNode schema = JsonNodeFactory.instance.objectNode();
        ArrayNode vertex = schema.putArray("vertex");
        ArrayNode edge = schema.putArray("edge");
        Map<String, String> labels = new HashMap<>();
        Set<String> usedNames = new HashSet<>();
        Set<String> productNames = new HashSet<>();
        draft.path("cards").forEach(card -> productNames.add(value(card, "name")));
        for (JsonNode entity : draft.path("entities")) {
            String label = value(entity, "name");
            if (!usedNames.add(label)) throw bad("Schema 的实体类型名称不能重复 · " + label);
            if (productNames.contains(label)) throw bad("请将具体产品归入可复用的实体类型 · " + label);
            labels.put(value(entity, "id"), label);
            vertex.addObject().put("label", label).put("code", value(entity, "code"))
                .put("primaryKey", value(entity, "primaryKey")).set("fields", entity.path("properties"));
        }
        for (JsonNode relation : draft.path("relations")) {
            edge.addObject().put("label", value(relation, "name")).put("code", value(relation, "code"))
                .put("from", labels.get(value(relation, "sourceId"))).put("to", labels.get(value(relation, "targetId")))
                .put("cardinality", value(relation, "cardinality")).set("fields", relation.path("properties"));
        }
        return schema;
    }

    // Read legacy drafts without rewriting releases or changing a project's revision.
    static void upgrade(ObjectNode owner) {
        if (!owner.path("draft").isObject()) return;
        ObjectNode draft = (ObjectNode) owner.path("draft");
        if (draft.has("entities")) return;
        JsonNode oldObjects = draft.remove("objects");
        JsonNode oldRelations = draft.remove("relations");
        ArrayNode entities = draft.putArray("entities");
        ArrayNode relations = draft.putArray("relations");
        ArrayNode unmapped = draft.putArray("unmappedRelations");
        Map<String, String> byName = new HashMap<>();
        if (oldObjects != null) for (JsonNode item : oldObjects) {
            String name = item.asText();
            if (name.isEmpty() || byName.containsKey(name)) continue;
            String code;
            String[] fields;
            switch (name) {
                case "信用卡产品": code = "CreditCardProduct"; fields = new String[]{"productName", "currency"}; break;
                case "卡种": code = "CardVariant"; fields = new String[]{"cardName", "primaryFee", "supplementaryFee"}; break;
                case "费用项目": code = "FeeItem"; fields = new String[]{"feeType", "amount", "currency", "billingPeriod"}; break;
                case "减免条件": code = "WaiverCondition"; fields = new String[]{"requiredSwipes", "billingYear"}; break;
                case "来源条文": code = "SourceClause"; fields = new String[]{"documentId", "clauseNumber"}; break;
                default: code = "Entity" + (entities.size() + 1); fields = new String[0];
            }
            byName.put(name, code);
            ObjectNode entity = entities.addObject().put("id", code).put("code", code).put("name", name).put("primaryKey", "id");
            ArrayNode properties = entity.putArray("properties").add("id");
            for (String field : fields) properties.add(field);
        }
        if (oldRelations != null) for (JsonNode item : oldRelations) {
            String name = item.asText();
            switch (name) {
                case "卡种适用费用":
                    migrateRelation(relations, unmapped, byName, name, "hasFee", "卡种", "费用项目");
                    break;
                case "减免条件作用于年费":
                    migrateRelation(relations, unmapped, byName, name, "waivesFee", "减免条件", "费用项目");
                    break;
                case "规则依据条文":
                    migrateRelation(relations, unmapped, byName, name, "citesClause", "减免条件", "来源条文");
                    break;
                default:
                    if (!name.isEmpty()) unmapped.add(name);
            }
        }
        if (unmapped.isEmpty()) draft.remove("unmappedRelations");
    }

    private static void migrateRelation(ArrayNode rows, ArrayNode unmapped, Map<String, String> names,
                                        String name, String code, String source, String target) {
        if (!names.containsKey(source) || !names.containsKey(target)) {
            unmapped.add(name);
            return;
        }
        for (JsonNode row : rows) if (code.equals(row.path("code").asText())) return;
        rows.addObject().put("id", code).put("code", code).put("name", name)
            .put("sourceId", names.get(source)).put("targetId", names.get(target)).put("cardinality", "未指定")
            .putArray("properties");
    }

    static void validate(JsonNode draft, JsonNode chunks) {
        JsonNode entities = draft.path("entities");
        JsonNode relations = draft.path("relations");
        if (!entities.isArray() || !relations.isArray()) throw bad("请提供结构化实体与关系");
        Set<String> ids = new HashSet<>();
        Set<String> codes = new HashSet<>();
        Set<String> evidence = new HashSet<>();
        chunks.forEach(row -> evidence.add(row.path("id").asText()));
        for (JsonNode entity : entities) {
            checkRow(entity, ids, codes, evidence, "实体");
            String key = value(entity, "primaryKey");
            boolean primaryFound = false;
            for (JsonNode field : entity.path("properties")) primaryFound |= key.equals(field.asText());
            if (key.isEmpty() || !primaryFound) throw bad("实体「" + value(entity, "name") + "」的主键必须在属性字段中");
        }
        Set<String> relationIds = new HashSet<>();
        codes.clear();
        for (JsonNode relation : relations) {
            checkRow(relation, relationIds, codes, evidence, "关系");
            if (!ids.contains(value(relation, "sourceId")) || !ids.contains(value(relation, "targetId"))) {
                throw bad("关系「" + value(relation, "name") + "」的源实体与目标实体必须存在");
            }
            if (!value(relation, "cardinality").matches("1:1|1:N|N:1|N:N|未指定")) throw bad("关系基数无效");
        }
    }

    private static void checkRow(JsonNode row, Set<String> ids, Set<String> codes, Set<String> evidence, String kind) {
        String id = value(row, "id");
        String code = value(row, "code");
        String name = value(row, "name");
        if (!row.isObject() || id.isEmpty() || id.length() > 100 || !ids.add(id)
            || !code.matches("[a-zA-Z_][a-zA-Z0-9_]{0,79}") || !codes.add(code)
            || name.isEmpty() || name.length() > 150 || !row.path("properties").isArray()) {
            throw bad(kind + "需要有效名称、唯一英文标识及属性列表");
        }
        Set<String> fields = new HashSet<>();
        for (JsonNode field : row.path("properties")) {
            if (!field.isTextual() || field.asText().trim().isEmpty() || field.asText().length() > 100 || !fields.add(field.asText())) {
                throw bad(kind + "「" + name + "」的属性字段为空、过长或重复");
            }
        }
        if (row.has("sourceChunkIds")) {
            if (!row.path("sourceChunkIds").isArray()) throw bad("来源切片格式无效");
            for (JsonNode source : row.path("sourceChunkIds")) {
                if (!evidence.contains(source.asText())) throw bad(kind + "「" + name + "」引用了样本之外的切片");
            }
        }
    }

    private static String value(JsonNode row, String field) {
        JsonNode node = row.path(field);
        return node.isTextual() ? node.asText().trim() : "";
    }

    private static ResponseStatusException bad(String message) {
        return new ResponseStatusException(BAD_REQUEST, message);
    }
}
