import type {CloudflareRule} from '../sync-cloudflare-rules.js';
import {canonicalize} from './cloudflare-zone-sync.js';

/** Builds a stable comparison key for a Cloudflare ruleset rule. */
export function ruleKey(r: CloudflareRule, idx: number): string {
  return r.ref ?? r.description ?? `#${idx}`;
}

/** Computes a canonical JSON signature for equality checks on a rule. */
export function ruleSig(r: CloudflareRule): string {
  return JSON.stringify([
    r.expression,
    r.action,
    r.enabled,
    r.description,
    canonicalize(r.action_parameters),
    canonicalize(r.ratelimit),
  ]);
}

/** Formats added, modified, removed, or reordered rule diffs for plan output. */
export function describeRuleChanges(
  cur: readonly CloudflareRule[],
  desired: readonly CloudflareRule[],
): string {
  const curMap = new Map(cur.map((r, i) => [ruleKey(r, i), ruleSig(r)]));
  const desiredMap = new Map(
    desired.map((r, i) => [ruleKey(r, i), ruleSig(r)]),
  );
  const tags: string[] = [];
  for (const [k, sig] of desiredMap) {
    if (!curMap.has(k)) {
      tags.push(`+${k}`);
    } else if (curMap.get(k) !== sig) {
      tags.push(`~${k}`);
    }
  }
  for (const k of curMap.keys()) {
    if (!desiredMap.has(k)) {
      tags.push(`-${k}`);
    }
  }
  return tags.length > 0 ? tags.join(', ') : 'reordered';
}
