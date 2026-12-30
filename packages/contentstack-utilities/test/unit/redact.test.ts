import { expect } from 'chai';
import { redactKeys } from '../../src/redact';

const isSensitive = (key: string) => /token/i.test(key);

describe('redactKeys', () => {
  it('redacts matching keys at any depth, including inside arrays', () => {
    const value = { token: 'a', keep: 1, list: [{ authToken: { nested: 'b' } }] };
    redactKeys(value, isSensitive);
    expect(value).to.deep.equal({ token: '[REDACTED]', keep: 1, list: [{ authToken: '[REDACTED]' }] });
  });

  it('handles circular references', () => {
    const value: any = { token: 'a', child: {} };
    value.child.parent = value;
    redactKeys(value, isSensitive);
    expect(value.token).to.equal('[REDACTED]');
    expect(value.child.parent).to.equal(value);
  });

  it('accepts values that are not objects', () => {
    for (const value of [undefined, null, 'token', 1]) expect(() => redactKeys(value, isSensitive)).to.not.throw();
  });
});
