package local.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

interface KnowledgeSource {
    ArrayNode collections(ObjectNode source);
    ArrayNode documents(ObjectNode source, String collection);
    ArrayNode chunks(ObjectNode source, String collection, String document);
    ArrayNode search(ObjectNode source, String collection, String query);
    ObjectNode chunk(ObjectNode source, String collection, String chunk);
}
