import { expect } from 'chai';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';
import { stub, restore } from 'sinon';
import { HttpClient } from '../../src';
import * as proxyHelper from '../../src/proxy-helper';

describe('HttpClient retries', () => {
  let server: Server;
  let client: HttpClient;
  let received: string[];
  let respond: (request: IncomingMessage, response: ServerResponse, attempt: number) => void;

  beforeEach(async () => {
    received = [];
    stub(proxyHelper, 'hasProxy').returns(false);
    stub(proxyHelper, 'getProxyConfigForHost').returns(undefined);
    server = createServer((request, response) => {
      let body = '';
      request.on('data', (part) => (body += part));
      request.on('end', () => {
        received.push(`${request.method} ${request.url} ${body}`);
        const attempt = received.filter((line) => line.includes(` ${request.url} `)).length;
        response.setHeader('content-type', 'application/json');
        respond(request, response, attempt);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    client = HttpClient.create({ timeout: 200, proxy: false });
    client.baseUrl(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  });

  afterEach(() => {
    restore();
    server.closeAllConnections();
    server.close();
  });

  it('repeats the request that timed out, not an earlier one', async () => {
    respond = (request, response, attempt) => {
      if (request.url !== '/b' || attempt > 1) response.end(JSON.stringify({ saved: request.url }));
    };
    await client.put('/a', { title: 'A' });
    const result = await client.put<{ saved: string }>('/b', { title: 'B' });
    expect(received).to.deep.equal(['PUT /a {"title":"A"}', 'PUT /b {"title":"B"}', 'PUT /b {"title":"B"}']);
    expect(result.data.saved).to.equal('/b');
  });

  it('repeats a request with its own payload when others were started meanwhile', async () => {
    respond = (request, response, attempt) => {
      if (request.url !== '/a' || attempt > 1) response.end('{}');
    };
    await Promise.all([client.put('/a', { title: 'A' }), client.put('/b', { title: 'B' })]);
    expect(received.filter((line) => line.includes('/a'))).to.deep.equal([
      'PUT /a {"title":"A"}',
      'PUT /a {"title":"A"}',
    ]);
  });

  it('gives up after one retry and leaves nothing registered on the client', async () => {
    respond = () => undefined;
    const error = await client.get('/slow').catch((reason) => reason);
    expect(error.message).to.contain('timeout');
    expect(received).to.have.length(2);
    expect((client.interceptors.response as any).handlers).to.have.length(0);
  });

  it('refreshes an expired token once and sends the same request again', async () => {
    const refresh = stub(client, 'refreshToken').resolves({ authorization: 'Bearer new' });
    respond = (request, response) => {
      const isNew = request.headers.authorization === 'Bearer new';
      response.statusCode = isNew ? 200 : 401;
      response.end(JSON.stringify(isNew ? { ok: true } : { error_message: 'The access token is invalid or expired' }));
    };
    const result = await client.post<any>('/c', { title: 'C' });
    expect(result.data.ok).to.equal(true);
    expect(received).to.deep.equal(['POST /c {"title":"C"}', 'POST /c {"title":"C"}']);
    expect(refresh.callCount).to.equal(1);
  });

  it('returns other error responses to the caller', async () => {
    respond = (_request, response) => {
      response.statusCode = 422;
      response.end('{"error_message":"no"}');
    };
    const result = await client.get<any>('/d');
    expect(result.status).to.equal(422);
    expect(received).to.have.length(1);
  });
});
