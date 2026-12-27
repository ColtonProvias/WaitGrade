import {describe, expect, it} from 'vitest';
import {
  DEFAULT_MAX_ROUTING_FEEDS,
  HARD_MAX_ROUTING_FEEDS,
  MAX_ROUTING_FEED_WEIGHT,
  isIntercityBackboneFeed,
  selectReachableFeeds,
  type FeedRoutingMeta,
} from '../src/core/feed-routing.js';

describe('feed-routing metadata-driven backbone selection', () => {
  it('classifies intercity backbone feeds solely from metadata', () => {
    const feedMeta: Record<string, FeedRoutingMeta> = {
      amtrak: {region: 'national'},
      'de-fernverkehr': {transferClass: 'reserved-intercity'},
      'fr-sncf': {defaultServiceClass: 'intercity'},
      'euro-hsr': {defaultServiceClass: 'long-distance'},
      'local-metro': {
        region: 'bay-area',
        defaultServiceClass: 'urban',
        transferClass: 'open-turn-up-and-go',
      },
      'unmarked-amtrak-clone': {
        region: 'midwest',
        defaultServiceClass: 'regional',
      },
    };
    expect(isIntercityBackboneFeed('amtrak', feedMeta)).toBe(true);
    expect(isIntercityBackboneFeed('de-fernverkehr', feedMeta)).toBe(true);
    expect(isIntercityBackboneFeed('fr-sncf', feedMeta)).toBe(true);
    expect(isIntercityBackboneFeed('euro-hsr', feedMeta)).toBe(true);
    expect(isIntercityBackboneFeed('local-metro', feedMeta)).toBe(false);
    expect(isIntercityBackboneFeed('unmarked-amtrak-clone', feedMeta)).toBe(
      false,
    );
    expect(isIntercityBackboneFeed('amtrak', undefined)).toBe(false);
  });

  it('excludes backbone operators from local paths across arbitrary agency IDs and falls back when needed', () => {
    const feedGraph = {
      'city-a': ['city-b', 'euro-hsr'],
      'city-b': ['city-a', 'euro-hsr'],
      'euro-hsr': ['city-a', 'city-b', 'remote-c'],
      'remote-c': ['euro-hsr'],
      'de-fernverkehr': ['city-a', 'remote-c'],
      'fr-sncf': ['city-a', 'remote-c'],
    };
    const feedMeta: Record<string, FeedRoutingMeta> = {
      'city-a': {stopCount: 100, tripCount: 400, region: 'metro-a'},
      'city-b': {stopCount: 100, tripCount: 400, region: 'metro-a'},
      'remote-c': {stopCount: 80, tripCount: 200, region: 'metro-c'},
      'euro-hsr': {
        stopCount: 40,
        tripCount: 120,
        defaultServiceClass: 'long-distance',
      },
      'de-fernverkehr': {
        stopCount: 60,
        tripCount: 200,
        transferClass: 'reserved-intercity',
      },
      'fr-sncf': {
        stopCount: 70,
        tripCount: 250,
        defaultServiceClass: 'intercity',
      },
    };

    // Pass 2: local path exists, so backbone feeds are excluded
    expect(
      selectReachableFeeds(
        ['city-a', 'euro-hsr'],
        ['city-b'],
        feedGraph,
        undefined,
        feedMeta,
      ),
    ).toEqual(['city-a', 'city-b']);

    // Pass 1: both endpoints directly serve a backbone feed
    expect(
      selectReachableFeeds(
        ['city-a', 'fr-sncf'],
        ['remote-c', 'fr-sncf'],
        feedGraph,
        undefined,
        feedMeta,
      ),
    ).toContain('fr-sncf');

    // Pass 3: no local path exists, so fallback includes backbone
    const fallback = selectReachableFeeds(
      ['city-a'],
      ['remote-c', 'de-fernverkehr'],
      feedGraph,
      undefined,
      feedMeta,
    );
    expect(fallback).toContain('city-a');
    expect(fallback).toContain('remote-c');
    expect(
      fallback.some(
        (f) => f === 'de-fernverkehr' || f === 'fr-sncf' || f === 'euro-hsr',
      ),
    ).toBe(true);
  });

  it('selects all 6 feeds along a synthetic 6-feed corridor when maxFeeds is omitted', () => {
    const feedGraph: Record<string, string[]> = {};
    const feedMeta: Record<string, FeedRoutingMeta> = {};
    for (let i = 0; i < 6; i++) {
      const fid = `corridor-${i}`;
      feedMeta[fid] = {stopCount: 50, tripCount: 200};
      const nbrs: string[] = [];
      if (i > 0) {
        nbrs.push(`corridor-${i - 1}`);
      }
      if (i < 5) {
        nbrs.push(`corridor-${i + 1}`);
      }
      feedGraph[fid] = nbrs;
    }

    const picked = selectReachableFeeds(
      ['corridor-0'],
      ['corridor-5'],
      feedGraph,
      undefined,
      feedMeta,
    );
    expect(picked).toEqual([
      'corridor-0',
      'corridor-1',
      'corridor-2',
      'corridor-3',
      'corridor-4',
      'corridor-5',
    ]);
  });

  it('enforces explicit HARD_MAX_ROUTING_FEEDS and MAX_ROUTING_FEED_WEIGHT guardrails', () => {
    expect(DEFAULT_MAX_ROUTING_FEEDS).toBe(8);
    expect(HARD_MAX_ROUTING_FEEDS).toBe(12);
    expect(MAX_ROUTING_FEED_WEIGHT).toBe(40_000);

    // 14-feed chain is capped at HARD_MAX_ROUTING_FEEDS (12) when maxFeeds is omitted
    const longGraph: Record<string, string[]> = {};
    const longMeta: Record<string, FeedRoutingMeta> = {};
    for (let i = 0; i < 14; i++) {
      const fid = `n-${String(i).padStart(2, '0')}`;
      longMeta[fid] = {stopCount: 10, tripCount: 10};
      const nbrs: string[] = [];
      if (i > 0) {
        nbrs.push(`n-${String(i - 1).padStart(2, '0')}`);
      }
      if (i < 13) {
        nbrs.push(`n-${String(i + 1).padStart(2, '0')}`);
      }
      longGraph[fid] = nbrs;
    }
    const longPicked = selectReachableFeeds(
      ['n-00'],
      ['n-13'],
      longGraph,
      undefined,
      longMeta,
    );
    expect(longPicked).toHaveLength(HARD_MAX_ROUTING_FEEDS);

    // Heavy optional detour feeder is skipped when it exceeds MAX_ROUTING_FEED_WEIGHT
    const heavyGraph = {
      a: ['b', 'huge-feeder'],
      b: ['a', 'huge-feeder'],
      'huge-feeder': ['a', 'b'],
    };
    const heavyMeta: Record<string, FeedRoutingMeta> = {
      a: {stopCount: 100, tripCount: 100},
      b: {stopCount: 100, tripCount: 100},
      'huge-feeder': {stopCount: 10_000, tripCount: 40_000},
    };
    expect(
      selectReachableFeeds(['a'], ['b'], heavyGraph, undefined, heavyMeta, 1),
    ).toEqual(['a', 'b']);

    // Explicit maxFeeds override is respected
    expect(
      selectReachableFeeds(['n-00'], ['n-13'], longGraph, 4, longMeta),
    ).toHaveLength(4);
  });
});
