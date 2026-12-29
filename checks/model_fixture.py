"""Test-only OpenAI wire fixture for exercising the real AgentScope integration."""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def reply_for(schema, data):
    if schema == "SliceGraph":
        evidence = "澄川标准白金信用卡（精英版）主卡标准年费288元/年"
        if evidence not in data["paragraph"]["text"]:
            return {"vertex": [], "edge": []}
        product = "澄川标准白金信用卡（精英版）"
        fee = "精英版主卡年费"
        return {
            "vertex": [
                {"typeCode": "BankProduct", "objectKey": product, "fields": {"id": product}, "evidence": evidence},
                {"typeCode": "FeeItem", "objectKey": fee, "fields": {"id": fee}, "evidence": evidence},
            ],
            "edge": [{"typeCode": "hasFee", "fromKey": product, "toKey": fee, "fields": {}, "evidence": evidence},
                     {"typeCode": "hasFee", "fromKey": product, "toKey": "无效端点", "fields": {}, "evidence": evidence}],
        }
    if schema == "Draft":
        chunk = next((hit for hit in data["chunks"] if "P03-01" in hit["text"]), None)
        if not chunk:
            return {"cards": [], "entities": [], "relations": [], "actions": []}
        cards = []
        for number, name, primary, supplementary, swipes in [
            (1, "澄川标准白金信用卡（精英版）", 288, 168, 6),
            (2, "澄川标准金卡", 80, 40, 1),
            (3, "澄川标准普卡", 40, 20, 1),
            (4, "澄川标准白金信用卡（高端版）", 2000, 1000, None),
        ]:
            anchor = f"P03-{number:02}"
            cards.append(dict(id=anchor, anchor=anchor, name=name, primaryFee=primary,
                              supplementaryFee=supplementary, nextYearSwipes=swipes,
                              firstYearFree=swipes is not None, chunkId=chunk["id"]))
        entities = [
            dict(id="product", name="银行产品", code="BankProduct", primaryKey="id",
                 properties=["id"], sourceChunkIds=[chunk["id"]]),
            dict(id="fee", name="收费项", code="FeeItem", primaryKey="id",
                 properties=["id"], sourceChunkIds=[chunk["id"]]),
        ]
        relations = [dict(id="hasFee", name="收费规则", code="hasFee", sourceId="product", targetId="fee",
                          cardinality="1:N", properties=[], sourceChunkIds=[chunk["id"]])]
        return dict(cards=cards, entities=entities, relations=relations, actions=["查询产品费用"])
    if schema == "Terms":
        return {"terms": [
            {"term": "副卡", "targets": ["附属卡"], "kind": "alias", "context": "信用卡费用"},
            {"term": "白金卡", "targets": ["P03-01", "P03-04"], "kind": "ambiguous", "context": "区分精英版与高端版"},
            {"term": "产品", "targets": ["银行产品"], "kind": "alias", "context": "产品类型"},
        ]}
    if schema == "AbstractStructure":
        return {"entities": data["entities"], "relations": data["relations"], "abstractions": [
            {"typeCode": "BankProduct", "summary": "卡种资料共用银行产品类型。"},
        ]}
    if schema == "Check":
        if not any("P03-01" in hit["text"] for hit in data["chunks"]):
            return {"issues": []}
        return {"issues": [
            {"level": "blocker", "target": "BankProduct.name", "message": "检查类型名称的变更流程。",
             "suggestion": "在实体页将银行产品改为金融产品。",
             "fix": {"section": "entities", "rowId": "BankProduct", "changes": {"name": "金融产品"}}},
            {"level": "warning", "target": "hasFee.cardinality", "message": "检查忽略流程。",
             "suggestion": "在关系页核对收费规则基数。",
             "fix": {"section": "relations", "rowId": "hasFee", "changes": {"cardinality": "N:N"}}},
            {"level": "warning", "target": "BankProduct.code", "message": "检查非法修改。",
             "suggestion": "人工核对类型标识。",
             "fix": {"section": "entities", "rowId": "BankProduct", "changes": {"code": "WrongCode"}}},
        ]}
    if schema == "Intent":
        question = data["question"]
        product = "P03-01" if "精英" in question else "P03-04" if "高端" in question else None
        role = "supplementary" if "副卡" in question else "primary"
        swipes = 5 if "5次" in question else 6
        if "年费" not in question:
            return {"operation": "knowledge", "searchQuery": question}
        if not product:
            return {"operation": "clarify", "clarification": "请补充具体白金卡的卡种。"}
        return {"operation": "waiver", "productId": product, "swipes": swipes,
                "cardRole": role, "nextYear": True}
    if schema == "Answer":
        return {"answer": data["facts"]["answer"], "citationIds": [e["id"] for e in data["evidence"]]}
    raise ValueError(schema)


class OpenAIHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            assert self.path == "/v1/chat/completions"
            schema = request["response_format"]["json_schema"]["name"]
            inputs = []
            for msg in request["messages"]:
                content = msg.get("content") or ""
                if isinstance(content, list):
                    content = "".join(block["text"] for block in content if block["type"] == "text")
                inputs.append(content)
            decoder = json.JSONDecoder()
            data = None
            for content in inputs:
                for index, char in enumerate(content):
                    if char == "{":
                        try:
                            candidate, _ = decoder.raw_decode(content[index:])
                            if isinstance(candidate, dict) and any(key in candidate for key in ("chunks", "question", "entities", "paragraph")):
                                data = candidate
                                break
                        except json.JSONDecodeError:
                            continue
                if data is not None:
                    break
            if data is None:
                raise ValueError("AgentScope did not send a JSON input: " + str([(m["role"], len(str(m.get("content","")))) for m in request["messages"]]))
            result = reply_for(schema, data)
            print(f"AgentScope request: {schema}, chunks={len(data.get('chunks', []))}", flush=True)
            payload = json.dumps({
                "id": "chatcmpl-fixture", "object": "chat.completion", "created": 1, "model": "wire-fixture",
                "choices": [{"index": 0, "message": {"role": "assistant", "content": json.dumps(result, ensure_ascii=False)},
                             "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
            }).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(payload)
        except Exception as error:
            self.send_error(400, str(error))


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 18086), OpenAIHandler) as server:
        server.serve_forever()
