import { createServer } from 'node:http';

/** Mount on 127.0.0.1 by default; all task access requires application-supplied authentication. */
export function createControlServer({ service, authenticate }) {
  return createServer(async (request, response) => {
    const send = (status, body) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store' }); response.end(JSON.stringify(body)); };
    try {
      if (request.url === '/health' && request.method === 'GET') return send(200, { ok: true });
      const actor = await authenticate?.(request);
      if (!actor) return send(401, { error: 'NOT_AUTHENTICATED' });
      const url = new URL(request.url, 'http://127.0.0.1');
      const segments = url.pathname.split('/').filter(Boolean);
      if (request.method === 'GET' && url.pathname === '/capabilities') return send(200, service.readiness());
      if (request.method === 'GET' && url.pathname === '/runs') return send(200, await service.runtime.list());
      if (request.method === 'GET' && segments[0] === 'runs' && segments.length === 2) return send(200, await service.snapshot(segments[1]));
      if(request.method==='GET'&&segments[0]==='runs'&&segments[2]==='handoff'&&segments.length===3)return send(200,(await service.runtime.get(segments[1])).handoff??null);
      if(request.method==='GET'&&segments[0]==='runs'&&segments[2]==='artifacts'&&segments.length===4){
        await service.runtime.get(segments[1]);const record=await service.artifacts.get(segments[3]);
        if(record.runId!==segments[1])return send(404,{error:'ARTIFACT_NOT_IN_RUN'});
        return send(200,record);
      }
      if (request.method !== 'POST') return send(404, { error: 'NOT_FOUND' });
      let text = '';
      for await (const chunk of request) {
        text += chunk.toString();
        if (Buffer.byteLength(text) > 1024 * 1024) return send(413, { error: 'BODY_TOO_LARGE' });
      }
      const body = text ? JSON.parse(text) : {};
      if (url.pathname === '/runs') return send(201, await service.start(body));
      if(url.pathname==='/tasks')return send(201,await service.start(body.input,{task:body.task}));
      if (segments[0] !== 'runs' || segments.length !== 3) return send(404, { error: 'NOT_FOUND' });
      const [, id, action] = segments;
      if (action === 'resume') return send(200, await service.runtime.resume(id,body));
      if(action==='resolve-handoff')return send(200,await service.runtime.resolveHandoff(id,{...body,actor}));
      if(action==='annotate')return send(200,await service.runtime.annotate(id,{...body,actor}));
      if(action==='reconcile')return send(200,await service.runtime.reconcile(id,{...body,actor}));
      if (action === 'decide') return send(200, await service.runtime.decide(id, { ...body, actor }));
      if (action === 'cancel') return send(200, await service.runtime.cancel(id, { actor }));
      return send(404, { error: 'NOT_FOUND' });
    } catch (error) {
      send(error.code === 'NOT_AUTHORIZED' ? 403 : error instanceof SyntaxError ? 400 : 409,
        { error: error.code ?? 'REQUEST_FAILED', message: error.message });
    }
  });
}
