import { expect } from 'chai';
import cloneDeep from 'lodash/cloneDeep';
import { EventEmitter } from 'node:events';

import { KeepAliveAgent, keepAliveAgent } from '../../src/keep-alive-agent';

describe('KeepAliveAgent', () => {
  it('is not replaced by a copy when an SDK clones its options', () => {
    expect(cloneDeep({ httpsAgent: keepAliveAgent }).httpsAgent).to.equal(keepAliveAgent);
  });

  it('closes idle connections sooner than active ones', () => {
    const timeouts: number[] = [];
    const socket: any = Object.assign(new EventEmitter(), {
      setKeepAlive: () => undefined,
      unref: () => undefined,
      ref: () => undefined,
      setTimeout: (ms: number) => timeouts.push(ms),
    });
    const agent = new KeepAliveAgent();

    expect(agent.keepSocketAlive(socket)).to.equal(true);
    expect(timeouts.pop()).to.equal(15_000);
    agent.reuseSocket(socket, {});
    expect(timeouts.pop()).to.equal(60_000);
  });
});
