import { describe, expect, it } from 'vitest';
import { withDemoPolicy } from './methods';

const none = new Set<string>();

describe('withDemoPolicy', () => {
  it('a fresh store with no real rail still has a working (demo) checkout', () => {
    expect(withDemoPolicy('stripe', [], none)).toEqual(['demo']);
  });
  it('demo disappears once a real rail can take money', () => {
    expect(withDemoPolicy('stripe', ['stripe', 'paypal'], none)).toEqual(['stripe', 'paypal']);
  });
  it('the owner can keep demo by making it the default', () => {
    expect(withDemoPolicy('demo', ['stripe'], none)).toEqual(['demo', 'stripe']);
  });
  it('disabling demo always wins, even when it is the default or the only rail', () => {
    expect(withDemoPolicy('demo', ['stripe'], new Set(['demo']))).toEqual(['stripe']);
    expect(withDemoPolicy('stripe', [], new Set(['demo']))).toEqual([]);
  });
});
