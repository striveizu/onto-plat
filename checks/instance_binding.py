"""Run against an isolated test backend with the local WeKnora fixture."""
from smoke import Stub, ThreadingHTTPServer, call, threading, kb_id, routes, chunk

with ThreadingHTTPServer(('127.0.0.1', 0), Stub) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    source = call('/sources', {'name': '挂载测试', 'url': f'http://127.0.0.1:{server.server_port}', 'apiKey': 'test-only-key'})
    draft = call('/projects', {'name': '实例挂载测试'})
    path = '/projects/' + draft['id']
    endpoint = path + '/instance-binding'
    request = dict(sourceId=source['id'], collectionId=kb_id, version=draft['version'])
    call(endpoint, dict(request, collectionId='unavailable'), fail=400)
    doc = routes[f'/api/v1/knowledge-bases/{kb_id}/knowledge'][0]
    doc['parse_status'] = 'pending'
    call(endpoint, request, fail=409)
    doc['parse_status'] = 'completed'
    mounted = call(endpoint, request)
    saved = call(path)
    assert saved['instanceBinding'] == mounted['instanceBinding']
    assert saved['instanceBinding']['documentCount'] == 1 and not saved.get('sourceId')
    assert saved['stage'] == draft['stage'] and saved['revision'] == draft['revision']
    call(endpoint, request, fail=409)
    routes['/api/v1/knowledge-bases'].append(dict(id='second', name='第二个知识空间', type='document'))
    routes['/api/v1/knowledge-bases/second/knowledge'] = [doc]
    chunk['knowledge_base_id'] = 'second'
    changed = call(endpoint, dict(request, version=saved['version'], collectionId='second'))
    assert changed['instanceBinding']['id'] != saved['instanceBinding']['id']
    assert call(path)['instanceBinding']['collectionId'] == 'second'
    assert call(path + '/instances')['state'] == 'idle'
    print('PASS: validation, persistence, optimistic locking, switching and idle status')
    server.shutdown()
