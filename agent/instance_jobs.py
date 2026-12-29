"""Revision-scoped extraction jobs with ordered, durable per-slice checkpoints."""
import asyncio
from datetime import datetime, timezone
from hashlib import sha256
import json
import logging
import os
from pathlib import Path
import re
import sys
from unicodedata import normalize

from agentscope.mcp import MCPClient, StdioMCPConfig
from fastapi import APIRouter, HTTPException


router = APIRouter()
ROOT = Path(os.getenv('BANK_INSTANCE_DIR', Path(__file__).resolve().parents[1] / '.local' / 'instances'))
TASKS = {}
LOGGER = logging.getLogger(__name__)


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write(path, value):
    temp = path.with_suffix('.tmp')
    with temp.open('w', encoding='utf-8') as file:
        json.dump(value, file, ensure_ascii=False, indent=2)
    temp.replace(path)


def job_path(project, revision, mount=""):
    if not re.fullmatch(r'[a-f0-9-]{36}', project) or revision < 1:
        raise HTTPException(400, '无效的本体修订')
    folder = ROOT / project / str(revision)
    if mount and not re.fullmatch(r'[a-f0-9-]{36}', mount):
        raise HTTPException(400, '无效的知识库挂载标识')
    return folder / mount if mount else folder


def job_status(folder):
    if not (folder / 'status.json').exists():
        return {'state': 'idle'}
    status = read(folder / 'status.json')
    if status['state'] == 'running' and folder not in TASKS:
        return {**status, 'state': 'failed', 'error': '执行已中断，可以从最近保存的切片继续。'}
    return status


def timestamp():
    return datetime.now(timezone.utc).isoformat()


def key(text):
    return re.sub(r'\s+', ' ', normalize('NFKC', text)).casefold().strip()


def object_id(*parts):
    return sha256(json.dumps(parts, ensure_ascii=False).encode()).hexdigest()[:24]


def record(fields):
    return {'fields': {name: '' for name in fields}, 'fieldEvidence': {}, 'paraIds': [], 'traceInfo': {}, 'evidence': []}


def add_fact(target, row, chunk):
    paragraph_id, document_id = chunk['id'], chunk['documentId']
    if paragraph_id not in target['paraIds']:
        target['paraIds'].append(paragraph_id)
        target['traceInfo'].setdefault(document_id, []).append(paragraph_id)
    evidence = {'documentId': document_id, 'paragraphId': paragraph_id, 'title': chunk['title'], 'quote': row['evidence']}
    if evidence not in target['evidence']:
        target['evidence'].append(evidence)
    for name, value in row['fields'].items():
        if not value:
            continue
        alternatives = target['fieldEvidence'].setdefault(name, [])
        entry = next((item for item in alternatives if item['value'] == value), None)
        if entry is None:
            entry = {'value': value, 'paraIds': []}
            alternatives.append(entry)
        if paragraph_id not in entry['paraIds']:
            entry['paraIds'].append(paragraph_id)
        target['fields'][name] = '\n'.join(item['value'] for item in alternatives)


def fuse(snapshot, chunks, results):
    schema = snapshot['schema']
    vertices = {row['code']: row for row in schema['vertex']}
    labels = {row['label']: row['code'] for row in schema['vertex']}
    edges = {row['code']: row for row in schema['edge']}
    aliases = {key(alias): key(name) for alias, name in snapshot['aliases'].items()}
    canonical = {}
    for result in results:
        for row in result['vertex']:
            canonical.setdefault((row['typeCode'], key(row['objectKey'])), row['objectKey'])

    def identity(type_code, name):
        normalized = key(name)
        alias = aliases.get(normalized)
        if alias and (type_code, alias) in canonical:
            normalized = alias
        return type_code, normalized

    points, links = {}, {}
    for chunk, result in zip(chunks, results):
        for row in result['vertex']:
            type_code = row['typeCode']
            node_key = identity(type_code, row['objectKey'])
            if node_key not in points:
                definition = vertices[type_code]
                points[node_key] = {**record(definition['fields']), 'id': object_id(*node_key),
                                    'typeCode': type_code, 'label': definition['label'], 'objectKey': canonical[node_key]}
            add_fact(points[node_key], row, chunk)
        for row in result['edge']:
            definition = edges[row['typeCode']]
            start = points.get(identity(labels[definition['from']], row['fromKey']))
            end = points.get(identity(labels[definition['to']], row['toKey']))
            if start is None or end is None:
                raise ValueError('关系端点不存在')
            edge_key = (row['typeCode'], start['id'], end['id'])
            if edge_key not in links:
                links[edge_key] = {**record(definition['fields']), 'id': object_id(*edge_key), 'typeCode': row['typeCode'],
                                   'label': definition['label'], 'from': start['id'], 'to': end['id'],
                                   'fromLabel': start['label'], 'toLabel': end['label'],
                                   'fromKey': start['objectKey'], 'toKey': end['objectKey']}
            add_fact(links[edge_key], row, chunk)
    return {'vertex': list(points.values()), 'edge': list(links.values())}


async def execute(folder, snapshot, status):
    documents = snapshot['documents']
    chunks = [chunk for document in documents for chunk in document['chunks']]
    checkpoint = folder / 'slices'
    checkpoint.mkdir(exist_ok=True)
    env = {name: value for name, value in os.environ.items()
           if name.startswith(('BANK_MODEL', 'BANK_AGENTSCOPE_'))
           or name in ('BANK_DEEPSEEK_API_KEY', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'SSL_CERT_FILE')}
    client = MCPClient(name='ontology', mcp_config=StdioMCPConfig(
        command=sys.executable, args=[str(Path(__file__).with_name('extract_mcp.py'))], env=env,
    ), is_stateful=True, execution_timeout=240)
    results = []
    try:
        await client.connect()
        tool = await client.get_tool('extract_slice')
        ordinal = 0
        for document in documents:
            last = ''
            first = document['chunks'][0]['text'][:1600] if document['chunks'] else ''
            for chunk in document['chunks']:
                file = checkpoint / f'{ordinal:08}.json'
                if file.exists():
                    extracted = read(file)
                else:
                    status.update(currentDocument=document['title'], currentSlice=chunk['id'])
                    write(folder / 'status.json', status)
                    for attempt in range(2):
                        try:
                            reply = await tool.call(schema=snapshot['schema'], paragraph=chunk,
                                                    context={'first': first, 'previous': last}, aliases=snapshot['aliases'])
                            if reply.state.value == 'error':
                                raise ValueError('MCP extraction failed')
                            extracted = json.loads(next(block.text for block in reply.content if block.type == 'text'))
                            if extracted['paragraphId'] != chunk['id']:
                                raise ValueError('MCP checkpoint does not match the current slice')
                            break
                        except Exception:
                            if attempt:
                                raise
                            await asyncio.sleep(1)
                    write(file, extracted)
                results.append(extracted)
                ordinal += 1
                last = chunk['text'][-1600:]
                status['processedSlices'] = ordinal
                status['rejected'] = sum(item['rejected'] for item in results)
                write(folder / 'status.json', status)
            status['processedDocuments'] += 1
            write(folder / 'status.json', status)
        graph = fuse(snapshot, chunks, results)
        status.update(state='completed', finishedAt=timestamp(), currentDocument=None, currentSlice=None,
                      vertices=len(graph['vertex']), edges=len(graph['edge']))
        artifact = {**status, 'schema': snapshot['schema'], 'graphData': graph,
                    'documents': [{'id': doc['id'], 'title': doc['title'], 'sliceIds': [chunk['id'] for chunk in doc['chunks']]}
                                  for doc in documents]}
        write(folder / 'graph.json', artifact)
        write(folder / 'status.json', status)
    except Exception as error:
        LOGGER.warning('Instance job failed for %s/%s (%s)', snapshot['projectId'], snapshot['revision'], type(error).__name__)
        status.update(state='failed', finishedAt=timestamp(), error='当前切片处理失败，可以从已保存的进度重试。')
        write(folder / 'status.json', status)
    finally:
        await client.close()
        TASKS.pop(folder, None)


@router.get('/instances/{project}/{revision}')
async def status(project: str, revision: int, mount: str = ""):
    return job_status(job_path(project, revision, mount))


@router.get('/instances/{project}/{revision}/graph')
async def graph(project: str, revision: int, mount: str = ""):
    folder = job_path(project, revision, mount)
    if job_status(folder)['state'] != 'completed':
        raise HTTPException(409, '当前修订的实例化尚未完成')
    return read(folder / 'graph.json')


@router.post('/instances/{project}/{revision}', status_code=202)
async def start(project: str, revision: int, body: dict, mount: str = ""):
    from service import health

    folder = job_path(project, revision, mount)
    current = job_status(folder)
    if current['state'] in ('running', 'completed'):
        return current
    model = await health()
    if not model['ready']:
        raise HTTPException(503, 'AgentScope 模型不可用')
    current = job_status(folder)
    if current['state'] in ('running', 'completed'):
        return current
    input_file = folder / 'input.json'
    if input_file.exists():
        snapshot = read(input_file)
    else:
        if not body.get('documents') or not body.get('schema', {}).get('vertex'):
            raise HTTPException(400, '实例化需要已调试的 Schema 和知识库文档')
        snapshot = {**body, 'projectId': project, 'revision': revision}
        folder.mkdir(parents=True, exist_ok=True)
        write(input_file, snapshot)
    documents = snapshot['documents']
    current = {
        'state': 'running', 'projectId': project, 'revision': revision, 'collectionId': snapshot['collectionId'],
        'collectionName': snapshot['collectionName'], 'startedAt': timestamp(), 'model': model['model'],
        'totalDocuments': len(documents), 'processedDocuments': 0, 'processedSlices': 0,
        'totalSlices': sum(len(doc['chunks']) for doc in documents), 'rejected': 0,
    }
    write(folder / 'status.json', current)
    TASKS[folder] = asyncio.create_task(execute(folder, snapshot, current))
    return current
