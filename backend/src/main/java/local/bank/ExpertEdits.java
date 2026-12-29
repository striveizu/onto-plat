package local.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;

final class ExpertEdits {
    private static final JsonNodeFactory JSON = JsonNodeFactory.instance;
    private ExpertEdits() {}

    static ArrayNode apply(ObjectNode project, JsonNode operations) {
        if (!operations.isArray() || operations.isEmpty() || operations.size() > 12) throw bad("修改清单无效");
        ArrayNode changes = JSON.arrayNode();
        for (JsonNode operation : operations) {
            String section = required(operation, "section");
            String op = required(operation, "operation");
            String id = required(operation, "identifier");
            List<String> fields = fields(section);
            ArrayNode rows = "terms".equals(section) ? project.withArray("confirmedTerms") : ((ObjectNode) project.path("draft")).withArray(section);
            String key = "terms".equals(section) ? "term" : "id";
            int index = index(rows, key, id);
            boolean adding = "add".equals(op);
            if (adding && index >= 0 || !adding && index < 0) throw conflict("记录已存在或找不到 · " + id);
            if (!(adding || "update".equals(op) || "delete".equals(op))) throw bad("不支持的修改动作");
            ObjectNode before = index >= 0 ? ((ObjectNode) rows.get(index)).deepCopy() : null;
            if ("delete".equals(op)) {
                rows.remove(index);
                changes.add(diff(section, op, id, before, null));
                continue;
            }
            ObjectNode after = adding ? JSON.objectNode().put(key, id) : before.deepCopy();
            if (adding && ("entities".equals(section) || "relations".equals(section))) {
                after.put("code", id).putArray("properties");
                if ("entities".equals(section)) after.put("primaryKey", "id").putArray("properties").add("id");
                else after.put("cardinality", "未指定");
            }
            if (!operation.path("changes").isObject()) throw bad("缺少变更字段 · " + id);
            Iterator<Map.Entry<String, JsonNode>> iterator = operation.path("changes").fields();
            while (iterator.hasNext()) {
                Map.Entry<String, JsonNode> field = iterator.next();
                if (!fields.contains(field.getKey())) throw bad("不支持修改字段 · " + field.getKey());
                after.set(field.getKey(), field.getValue());
            }
            if (after.equals(before)) continue;
            if (adding) rows.add(after); else rows.set(index, after);
            if (before != null && "entities".equals(section)) {
                QualityReview.renameTargets(project.path("confirmedTerms"), before.path("name").asText(), after.path("name").asText());
            }
            changes.add(diff(section, op, id, before, after));
        }
        if (changes.isEmpty()) throw conflict("建议与当前内容一致");
        validateTerms(project.path("confirmedTerms"), project.path("chunks"));
        checkRemovedTargets(project, changes);
        // Keep candidates and selected terms aligned, retaining unrelated unselected suggestions.
        ArrayNode candidates = project.withArray("terms");
        for (JsonNode change : changes) {
            if ("entities".equals(change.path("section").asText()) && "update".equals(change.path("operation").asText())) {
                QualityReview.renameTargets(candidates, change.path("before").path("name").asText(), change.path("after").path("name").asText());
            }
            if (!"terms".equals(change.path("section").asText())) continue;
            int index = index(candidates, "term", change.path("identifier").asText());
            JsonNode after = change.path("after");
            if (index >= 0) candidates.remove(index);
            if (after.isObject()) candidates.add(after.deepCopy());
        }
        return changes;
    }

    private static void checkRemovedTargets(ObjectNode project, JsonNode changes) {
        Set<String> removed = new HashSet<>();
        for (JsonNode change : changes) {
            if ("delete".equals(change.path("operation").asText()) && isTermTarget(change.path("section").asText())) {
                addTargetKeys(removed, change.path("before"));
            }
        }
        if (removed.isEmpty()) return;
        for (String section : Arrays.asList("entities", "cards")) {
            Set<String> existing = new HashSet<>();
            project.path("draft").path(section).forEach(row -> addTargetKeys(existing, row));
            removed.removeAll(existing);
        }
        for (JsonNode term : project.path("confirmedTerms")) {
            for (JsonNode target : term.path("targets")) {
                if (removed.contains(target.asText())) throw conflict("术语「" + term.path("term").asText() + "」仍引用已删除的对象，请一并调整词典");
            }
        }
    }

    private static boolean isTermTarget(String section) {
        return "entities".equals(section) || "cards".equals(section);
    }

    private static void addTargetKeys(Set<String> values, JsonNode row) {
        for (String field : Arrays.asList("id", "name", "code")) if (row.hasNonNull(field)) values.add(row.path(field).asText());
    }

    static void validateRules(JsonNode draft, JsonNode chunks) {
        JsonNode rules = draft.path("rules");
        if (rules.isMissingNode()) return;
        if (!rules.isArray()) throw bad("业务规则列表格式无效");
        Set<String> ids = new HashSet<>();
        Set<String> sources = sources(chunks);
        for (JsonNode rule : rules) {
            if (!ids.add(required(rule, "id"))) throw bad("业务规则标识重复");
            for (String field : Arrays.asList("name", "scope", "condition", "outcome")) required(rule, field);
            validateSources(rule, sources);
        }
    }

    private static void validateTerms(JsonNode terms, JsonNode chunks) {
        Set<String> used = new HashSet<>();
        Set<String> sources = sources(chunks);
        for (JsonNode term : terms) {
            if (!used.add(required(term, "term"))) throw bad("术语重复");
            if (!Arrays.asList("alias", "related", "ambiguous", "term").contains(required(term, "kind"))) throw bad("术语类型无效");
            JsonNode targets = term.path("targets");
            if (!targets.isArray() || targets.isEmpty()) throw bad("请填写术语对应的标准词或消歧目标");
            for (JsonNode target : targets) if (!target.isTextual() || target.asText().trim().isEmpty()) throw bad("术语目标无效");
            if ("ambiguous".equals(term.path("kind").asText()) && targets.size() < 2) throw bad("歧义词需至少两个目标");
            validateSources(term, sources);
        }
    }

    private static Set<String> sources(JsonNode chunks) {
        Set<String> sources = new HashSet<>();
        for (JsonNode chunk : chunks) sources.add(chunk.path("id").asText());
        return sources;
    }

    private static void validateSources(JsonNode row, Set<String> sources) {
        JsonNode citations = row.path("sourceChunkIds");
        if (citations.isMissingNode()) return;
        if (!citations.isArray()) throw bad("来源切片格式无效");
        for (JsonNode citation : citations) if (!sources.contains(citation.asText())) throw bad("引用切片不属于当前草稿");
    }

    private static ObjectNode diff(String section, String op, String id, JsonNode before, JsonNode after) {
        ObjectNode item = JSON.objectNode().put("section", section).put("operation", op).put("identifier", id);
        item.set("before", before);
        item.set("after", after);
        return item;
    }

    private static List<String> fields(String section) {
        switch (section) {
            case "entities": return Arrays.asList("name", "primaryKey", "properties", "sourceChunkIds");
            case "relations": return Arrays.asList("name", "sourceId", "targetId", "cardinality", "properties", "sourceChunkIds");
            case "terms": return Arrays.asList("kind", "targets", "context", "sourceChunkIds");
            case "cards": return Arrays.asList("name", "primaryFee", "supplementaryFee", "standardFee", "firstYearFree", "nextYearSwipes", "chunkId", "anchor");
            case "rules": return Arrays.asList("name", "scope", "condition", "outcome", "sourceChunkIds");
            default: throw bad("未知的本体对象类型");
        }
    }

    private static int index(JsonNode rows, String key, String id) {
        for (int i = 0; i < rows.size(); i++) if (id.equals(rows.get(i).path(key).asText())) return i;
        return -1;
    }

    private static String required(JsonNode row, String field) {
        JsonNode value = row.path(field);
        if (!value.isTextual() || value.asText().trim().isEmpty() || value.asText().length() > 3000) throw bad("缺少有效字段 · " + field);
        return value.asText().trim();
    }

    private static ResponseStatusException bad(String message) { return new ResponseStatusException(BAD_REQUEST, message); }
    private static ResponseStatusException conflict(String message) { return new ResponseStatusException(CONFLICT, message); }
}
