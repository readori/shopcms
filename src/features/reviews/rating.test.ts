import { describe, expect, it } from 'vitest';
import { buildRating, starStates } from './rating';

describe('buildRating', () => {
  it('is undefined without approved reviews', () => {
    expect(buildRating(null, null)).toBeUndefined();
    expect(buildRating(4.5, 0)).toBeUndefined();
    expect(buildRating(undefined, undefined)).toBeUndefined();
  });
  it('rounds the average to one decimal', () => {
    expect(buildRating(4.333333, 3)).toEqual({ value: 4.3, count: 3 });
    expect(buildRating(4.75, 4)).toEqual({ value: 4.8, count: 4 });
    expect(buildRating(5, 1)).toEqual({ value: 5, count: 1 });
  });
  it('clamps into 1-5', () => {
    expect(buildRating(7, 2)?.value).toBe(5);
    expect(buildRating(0.2, 2)?.value).toBe(1);
  });
});

describe('starStates', () => {
  it('maps a value to full/half/empty stars', () => {
    expect(starStates(5)).toEqual(['full', 'full', 'full', 'full', 'full']);
    expect(starStates(4.8)).toEqual(['full', 'full', 'full', 'full', 'full']);
    expect(starStates(4.3)).toEqual(['full', 'full', 'full', 'full', 'half']);
    expect(starStates(2.2)).toEqual(['full', 'full', 'empty', 'empty', 'empty']);
    expect(starStates(0)).toEqual(['empty', 'empty', 'empty', 'empty', 'empty']);
  });
});
