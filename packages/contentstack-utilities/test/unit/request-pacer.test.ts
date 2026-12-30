import { expect } from 'chai';
import { SinonFakeTimers, useFakeTimers } from 'sinon';
import { RequestPacer } from '../../src/request-pacer';

describe('RequestPacer', () => {
  let clock: SinonFakeTimers;
  let pacer: RequestPacer;

  beforeEach(() => {
    clock = useFakeTimers({ now: 1_000_000 });
    pacer = new RequestPacer();
  });

  afterEach(() => clock.restore());

  /** Queues `count` requests and returns how many were released within `ms`. */
  async function released(count: number, ms: number, method = 'post'): Promise<number> {
    let done = 0;
    for (let i = 0; i < count; i++) pacer.acquire({ method }).then(() => (done += 1));
    await clock.tickAsync(ms);
    return done;
  }

  it('allows at most ten requests per second by default', async () => {
    expect(await released(50, 999)).to.be.within(9, 10);
  });

  it('gives reads and writes separate allowances', async () => {
    expect(await released(50, 0, 'post')).to.equal(1);
    expect(await released(50, 0, 'GET')).to.equal(1);
  });

  it('follows the limit the API reports', async () => {
    pacer.observe({ status: 200, headers: { 'x-ratelimit-limit': '100' }, config: { method: 'post' } });
    expect(await released(200, 999)).to.be.within(85, 95);
  });

  it('holds waiting requests for a second after a 429, then continues slower', async () => {
    let done = 0;
    for (let i = 0; i < 50; i++) pacer.acquire({ method: 'post' }).then(() => (done += 1));
    await clock.tickAsync(0);
    expect(done).to.equal(1);
    pacer.observe({ response: { status: 429, headers: {} }, config: { method: 'post' } });
    await clock.tickAsync(990);
    expect(done).to.equal(1);
    await clock.tickAsync(1000);
    expect(done).to.be.within(5, 6);
  });

  it('counts requests refused together as one slowdown and recovers after successes', async () => {
    for (let i = 0; i < 5; i++) pacer.observe({ status: 429, config: { method: 'post' } });
    for (let i = 0; i < 60; i++) pacer.observe({ status: 200, config: { method: 'post' } });
    await clock.tickAsync(1000);
    expect(await released(50, 999)).to.be.within(9, 10);
  });

  it('waits as long as the API asks for', async () => {
    pacer.observe({ response: { status: 429, headers: { 'retry-after': '3' } }, config: { method: 'post' } });
    expect(await released(5, 2990)).to.equal(0);
    expect(await released(0, 20)).to.equal(0);
    await clock.tickAsync(1000);
    expect(await released(1, 2000)).to.equal(1);
  });

  it('does not count file downloads against the API limit', async () => {
    let done = 0;
    const file = { method: 'get', url: 'https://images.example.com/a.png', baseURL: 'https://api.example.com/v3' };
    for (let i = 0; i < 80; i++) pacer.acquire(file).then(() => (done += 1));
    await clock.tickAsync(999);
    expect(done).to.equal(80);
    expect(await released(50, 999, 'get')).to.be.within(9, 10);
  });

  it('ignores errors without a response', () => {
    expect(() => pacer.observe({ config: undefined })).to.not.throw();
  });
});
