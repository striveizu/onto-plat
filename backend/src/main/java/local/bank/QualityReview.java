package local.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.NullNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.Arrays;
import java.util.Iterator;
import java.util.Map;
import java.util.UUID;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.CONFLICT;

final class QualityReview {
    private QualityReview() {}

    static ObjectNode finding(JsonNode issue, JsonNode draft) {
        ObjectNode result = ((ObjectNode) issue).deepCopy();
        result.put("id", UUID.randomUUID().toString()).put("status", "pending");
        JsonNode fix = result.remove("fix");
        ObjectNode proposal = proposal(fix, draft);
        if (proposal != null) result.set("proposal", proposal);
        return result;
    }

    private static ObjectNode proposal(JsonNode fix, JsonNode draft) {
        if (fix == null || !fix.isObject()) return null;
        String section = fix.path("section").asText();
        String rowId = fix.path("rowId").asText();
        ObjectNode row = row(draft, section, rowId);
        JsonNode fields = fix.path("changes");
        if (row == null || !fields.isObject() || fields.isEmpty()) return null;
        ObjectNode result = JsonNodeFactory.instance.objectNode().put("section", section).put("rowId", rowId)
            .put("rowName", row.path("name").asText(rowId));
        ArrayNode values = result.putArray("changes");
        Iterator<Map.Entry<String, JsonNode>> entries = fields.fields();
        while (entries.hasNext()) {
            Map.Entry<String, JsonNode> entry = entries.next();
            String field = entry.getKey();
            JsonNode next = entry.getValue();
            if (!allowed(section, field, next)) return null;
            JsonNode before = value(row, field);
            if (!before.equals(next)) {
                ObjectNode change = values.addObject().put("field", field);
                change.set("before", before);
                change.set("after", next);
            }
        }
        return values.isEmpty() ? null : result;
    }

    static boolean apply(ObjectNode owner, JsonNode proposal) {
        String section = proposal.path("section").asText();
        ObjectNode row = row(owner.path("draft"), section, proposal.path("rowId").asText());
        if (row == null || !proposal.path("changes").isArray() || proposal.path("changes").isEmpty()) {
            throw conflict("这条建议需要手动处理，请按建议定位到草稿");
        }
        boolean changed = false;
        for (JsonNode change : proposal.path("changes")) {
            String field = change.path("field").asText();
            JsonNode next = change.path("after");
            JsonNode before = value(row, field);
            if (!allowed(section, field, next) || (!before.equals(change.path("before")) && !before.equals(next))) {
                throw conflict("同一字段已被其他建议修改，请复核这条建议");
            }
            if (before.equals(next)) continue;
            row.set(field, next);
            if ("entities".equals(section) && "name".equals(field)) {
                renameTargets(owner.path("terms"), before.asText(), next.asText());
                renameTargets(owner.path("confirmedTerms"), before.asText(), next.asText());
            }
            changed = true;
        }
        return changed;
    }

    static boolean pending(JsonNode issues) {
        for (JsonNode row : issues) if ("pending".equals(row.path("status").asText())) return true;
        return false;
    }

    private static ObjectNode row(JsonNode draft, String section, String rowId) {
        if (rowId.isEmpty() || !Arrays.asList("entities", "relations", "cards").contains(section)) return null;
        for (JsonNode row : draft.path(section)) {
            if (row.isObject() && rowId.equals(row.path("id").asText())) return (ObjectNode) row;
        }
        return null;
    }

    private static JsonNode value(JsonNode row, String field) {
        JsonNode value = row.get(field);
        return value == null ? NullNode.instance : value;
    }

    private static boolean allowed(String section, String field, JsonNode value) {
        if ("name".equals(field)) return text(value);
        if ("entities".equals(section) && "primaryKey".equals(field)) return text(value);
        if (!"cards".equals(section) && "properties".equals(field)) {
            if (!value.isArray()) return false;
            for (JsonNode property : value) if (!text(property)) return false;
            return true;
        }
        if ("relations".equals(section)) {
            return Arrays.asList("sourceId", "targetId", "cardinality").contains(field) && text(value);
        }
        if (!"cards".equals(section)) return false;
        if ("firstYearFree".equals(field)) return value.isNull() || value.isBoolean();
        return Arrays.asList("standardFee", "primaryFee", "supplementaryFee", "nextYearSwipes").contains(field)
            && (value.isNull() || value.isIntegralNumber() && value.canConvertToInt() && value.asInt() >= 0);
    }

    private static boolean text(JsonNode value) {
        return value.isTextual() && !value.asText().isEmpty() && value.asText().trim().equals(value.asText());
    }

    static void renameTargets(JsonNode terms, String oldName, String newName) {
        for (JsonNode term : terms) {
            JsonNode targets = term.path("targets");
            if (!targets.isArray()) continue;
            for (int i = 0; i < targets.size(); i++) {
                if (oldName.equals(targets.get(i).asText())) {
                    ((ArrayNode) targets).set(i, JsonNodeFactory.instance.textNode(newName));
                }
            }
        }
    }

    private static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(CONFLICT, message);
    }
}
