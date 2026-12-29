"""Run a complete local acceptance exercise against the isolated verification backend."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import os
import subprocess
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import parse_qs, urlsplit

project_root = Path(__file__).resolve().parents[1]
trial = project_root / "demo"
if not trial.is_dir():
    trial = project_root.parent / "一阶段演示demo/银行产品问答本机试点"
api = os.getenv("BANK_TEST_API", "http://127.0.0.1:18083/api")
source_host = os.getenv("BANK_TEST_SOURCE_HOST", "127.0.0.1")
sample = next(trial.glob("01*/P03*.txt"))
text = sample.read_text()
kb_id = "fixture-library"
document_id = "fixture-doc"
chunk = {"id": "fixture-chunk", "knowledge_id": document_id, "knowledge_base_id": kb_id,
         "content": text, "knowledge_title": sample.name}
routes = {
    "/api/v1/knowledge-bases": [{"id": kb_id, "name": "测试夹具 · 澄川产品资料", "type": "document"}],
    f"/api/v1/knowledge-bases/{kb_id}/knowledge": [{"id": document_id, "title": sample.name, "parse_status": "completed"}],
    f"/api/v1/chunks/{document_id}": [chunk],
    f"/api/v1/knowledge-bases/{kb_id}/hybrid-search": [chunk],
    "/api/v1/chunks/by-id/fixture-chunk": chunk,
}


class Stub(BaseHTTPRequestHandler):
    def reply(self):
        uri = urlsplit(self.path)
        path = uri.path
        if self.headers.get("X-API-Key") != "test-only-key":
            self.send_error(401)
            return
        if path not in routes:
            self.send_error(404)
            return
        response = routes[path]
        total = 1
        if path == f"/api/v1/chunks/{document_id}":
            rows = [chunk] + [dict(chunk, id=f"fixture-extra-{i}", content=f"空白演示备注 {i}") for i in range(100)]
            total = len(rows)
            page = int(parse_qs(uri.query).get("page", ["1"])[0])
            response = rows[(page-1)*100:page*100]
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"success": True, "data": response, "total": total}).encode())

    def do_GET(self):
        self.reply()

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.reply()

    def log_message(self, *_):
        return


def call(path, body=None, fail=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(api + path, data=data,
                                     headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=100) as response:
            assert fail is None, (path, fail)
            return json.load(response)
    except urllib.error.HTTPError as e:
        if e.code != fail:
            raise RuntimeError(f"{path} HTTP {e.code}: {e.read().decode()}") from e


def exercise(port):
    source = {"name": "验收夹具", "url": f"http://{source_host}:{port}"}
    call("/sources", dict(source, apiKey="wrong"), fail=502)
    source = call("/sources", dict(source, apiKey="test-only-key"))
    assert "credential" not in source and source["collections"][0]["id"] == kb_id
    path = f'/sources/{source["id"]}/collections/{kb_id}'
    assert call(path + "/documents")[0]["status"] == "completed"
    assert "P03-01" in call(path + "/search", {"query": "精英白金年费"})[0]["text"]
    project = call("/projects", {"name": "年费完整验收", "sourceId": source["id"], "collectionId": kb_id})
    path = "/projects/" + project["id"]
    call(path + "/publish", {"version": project["version"]}, fail=409)
    req = next(trial.glob("02*.txt"))
    response = subprocess.run(["curl", "-fsS", "-F", f'file=@{req}', "-F", "version=1",
                               api + path + "/requirement"],
                              capture_output=True, text=True, check=True)
    project = json.loads(response.stdout)

    def advance(action, **data):
        nonlocal project
        project = call(path + "/" + action, {"version": project["version"], **data})

    advance("generate", documents=[document_id])
    assert len(project["draft"]["cards"]) == 4
    assert project["generationTrace"]["chunkCount"] == 101
    assert project["generationTrace"]["documents"][0]["chunkCount"] == 101
    assert project["generationTrace"]["calls"] >= 2
    assert project["generationTrace"]["mode"] == "AgentScope 2.0.5"
    assert project["agentRuns"]["generate"]["reviewedChunkCount"] == 101
    schema = call(path + "/schema")
    assert schema == project["agentRuns"]["generate"]["schemaOutput"]
    assert {node["label"] for node in schema["vertex"]} == {"银行产品", "收费项"}
    assert all(edge[endpoint] in {node["label"] for node in schema["vertex"]} for edge in schema["edge"] for endpoint in ("from", "to"))
    assert "澄川标准白金" not in json.dumps(schema, ensure_ascii=False)
    entities = project["draft"]["entities"]
    relations = project["draft"]["relations"]
    assert all(rel["sourceId"] in {entity["id"] for entity in entities} for rel in relations)
    call(path + "/structure", {"version": project["version"], "entities": entities,
                               "relations": [dict(relations[0], targetId="absent")]}, fail=400)
    advance("structure", entities=[dict(entities[0], properties=entities[0]["properties"] + ["status"]), *entities[1:]],
            relations=[dict(relations[0], properties=["effectiveDate"], cardinality="1:N"), *relations[1:]])
    retained = call(path)
    assert retained["draft"]["entities"][0]["properties"][-1] == "status"
    assert retained["draft"]["relations"][0]["properties"] == ["effectiveDate"]
    assert retained["draft"]["relations"][0]["cardinality"] == "1:N"
    advance("semantic")
    assert project["agentRuns"]["semantic"]["role"] == "语义候选"
    assert any(t["term"] == "白金卡" and len(t["targets"]) == 2 for t in project["terms"])
    advance("confirm-terms", accepted=[term["term"] for term in project["terms"]])
    advance("check")
    assert project["stage"] == 3 and len(project["issues"]) == 3
    checked = project["revision"]
    accepted, ignored, manual = project["issues"]
    assert accepted["proposal"]["changes"][0] == {"field": "name", "before": "银行产品", "after": "金融产品"}
    call(path + "/submit-quality", {"version": project["version"]}, fail=409)
    call(path + "/resolve-quality", {"version": project["version"], "issueId": manual["id"], "decision": "applied"}, fail=409)
    advance("resolve-quality", issueId=accepted["id"], decision="applied")
    assert project["revision"] == checked + 1
    assert project["draft"]["entities"][0]["name"] == "金融产品"
    assert next(term for term in project["confirmedTerms"] if term["term"] == "产品")["targets"] == ["金融产品"]
    advance("resolve-quality", issueId=ignored["id"], decision="ignored")
    advance("resolve-quality", issueId=manual["id"], decision="ignored")
    assert project["draft"]["relations"][0]["cardinality"] == "1:N"
    advance("submit-quality")
    assert project["stage"] == 4 and project["checkedRevision"] == project["revision"]
    assert project["qualityReview"]["sourceRevision"] == checked
    assert project["qualityReview"]["resultRevision"] == project["revision"]
    assert [issue["status"] for issue in project["issues"]] == ["applied", "ignored", "ignored"]
    advance("review", reviewer="本机验收", note="已核对 P03 各卡种原文", approved=True)
    advance("debug")
    assert project["stage"] == 6 and all(t["passed"] for t in project["tests"]), project["tests"]
    call(path + "/publish", {"version": project["version"]}, fail=409)
    state = call(path + "/instances", {"version": project["version"]})
    assert state["totalSlices"] == 101 and state["totalDocuments"] == 1
    deadline = time.monotonic() + 90
    while state["state"] == "running" and time.monotonic() < deadline:
        time.sleep(0.3)
        state = call(path + "/instances")
    assert state["state"] == "completed" and state["processedSlices"] == 101, state
    artifact = call(path + "/instances/graph")
    assert artifact["documents"][0]["sliceIds"] == ["fixture-chunk", *[f"fixture-extra-{i}" for i in range(100)]]
    assert state["vertices"] == 2 and state["edges"] == 1 and state["rejected"] == 1
    graph = artifact["graphData"]
    assert graph["edge"][0]["traceInfo"] == {document_id: ["fixture-chunk"]}
    assert {graph["edge"][0][key] for key in ("from", "to")} == {point["id"] for point in graph["vertex"]}
    advance("publish")
    assert project["stage"] == 7
    assert call(f'/releases/{project["releaseId"]}/schema') == call(path + "/schema")
    app = call("/apps", {"name": "信用卡年费验收", "releaseId": project["releaseId"]})
    ask = f'/apps/{app["id"]}/ask'
    first_question = "白金卡刷六次能不能免次年年费"
    first = call(ask, {"question": first_question})
    assert first["decision"] == "clarify"
    follow = call(ask, {"question": "标准白金精英版主卡", "previous": first_question})
    assert follow["decision"] == "eligible" and follow["ruleId"] == "P03-01"
    assert all(value in follow["answer"] for value in ("288", "刷卡 6 次"))
    assert follow["evidence"]["id"] == "fixture-chunk"
    assert follow["releaseId"] == project["releaseId"]
    supplementary = call(ask, {"question": "精英白金副卡刷卡六次能免次年年费吗"})
    assert supplementary["decision"] == "eligible" and "168 元/年" in supplementary["answer"]
    assert app["dictionaryVersion"] and app["collectionId"] == kb_id
    lookup = call(ask, {"question": "精英白金支持境外取现吗"})
    assert lookup["decision"] == "answered" and lookup["citations"]
    limited = call("/apps", {"name": "动作绑定校验", "releaseId": project["releaseId"], "actions": ["查询产品资料"]})
    disabled = call(f'/apps/{limited["id"]}/ask', {"question": "精英白金主卡刷卡六次能免次年年费吗"})
    assert disabled["decision"] == "unsupported"
    routes["/api/v1/chunks/by-id/fixture-chunk"] = dict(chunk, content=text + "\n已变更")
    changed = call(ask, {"question": "精英白金主卡刷卡六次能免次年年费吗"})
    assert changed["decision"] == "review" and "evidence" not in changed
    print(first["answer"])
    print(follow["answer"], follow["ruleId"], follow["releaseLabel"], follow["executionMode"])
    print("通过：连接鉴权、选库、检索回读、七步建模、全库 MCP 实例化、应用发布、多轮问答")


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), Stub) as mock:
        threading.Thread(target=mock.serve_forever, daemon=True).start()
        try:
            exercise(mock.server_port)
        finally:
            mock.shutdown()
