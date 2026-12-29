import {isCanonicalEntityId} from '../core/ids.js';
import {lineReportSchema} from '../core/snapshot-schemas.js';
import type {AgenciesDirectoryData, LineReportSnapshot} from '../core/types.js';
import type {ResolvedLineEntity} from './edge-aliases.js';
import {logEdgeEvent} from './edge-logging.js';
import {validateJson} from './edge-resource-io.js';
import {
  type EdgeMeta,
  isFixtureSnapshotsEnabled,
  loadEdgeAgencies,
  loadEdgeJson,
  loadEdgeMeta,
  resolveEdgeLine,
} from './edge-storage.js';
import {ensureWasmShardLoaded, getWasmEvaluator} from './edge-wasm-loader.js';

/** Optional preloaded manifests to avoid redundant edge reads during SSR. */
export interface ResolveLineEdgePreloaded {
  resolvedLine?: ResolvedLineEntity | null;
  meta?: EdgeMeta | null;
  agencies?: AgenciesDirectoryData | null;
}

/**
 * Evaluates a line strip-map report card lazily from its single feed shard via WASM.
 * Falls back to `v1/lines/<entityId>.json` only when `WAITGRADE_FIXTURE_SNAPSHOTS=1`
 * and the WASM evaluator or shard is unavailable.
 */
export async function resolveOrEvaluateLineEdge(
  request: Request,
  feedOrLineId: string,
  lineSlug?: string,
  preloaded?: ResolveLineEdgePreloaded,
): Promise<LineReportSnapshot | null> {
  const resolvedLine =
    preloaded?.resolvedLine !== undefined
      ? preloaded.resolvedLine
      : await resolveEdgeLine(request, feedOrLineId, lineSlug);
  if (!resolvedLine || !isCanonicalEntityId(resolvedLine.entityId)) {
    return null;
  }

  const normalizedFeedId = resolvedLine.feedId.trim().toLowerCase();
  const evaluator = await getWasmEvaluator();
  const shardReady = evaluator
    ? await ensureWasmShardLoaded(request, evaluator, resolvedLine.feedId)
    : false;
  if (!evaluator || !shardReady || !evaluator.hasShard(normalizedFeedId)) {
    if (isFixtureSnapshotsEnabled()) {
      const path = `lines/${resolvedLine.entityId}.json`;
      return validateJson<LineReportSnapshot>(
        path,
        await loadEdgeJson<unknown>(request, path),
        lineReportSchema,
      );
    }
    return null;
  }

  const agencies =
    preloaded?.agencies !== undefined
      ? preloaded.agencies
      : await loadEdgeAgencies(request);
  const agencyEntry = agencies?.feeds.find((f) => f.id === resolvedLine.feedId);
  const needsMeta =
    !agencyEntry?.agencyName || !agencyEntry?.region || !agencyEntry?.feedKind;
  const meta = needsMeta
    ? preloaded?.meta !== undefined
      ? preloaded.meta
      : await loadEdgeMeta(request)
    : preloaded?.meta;
  const feedMetaEntry = meta?.feedMeta?.[resolvedLine.feedId];

  const agencyName =
    agencyEntry?.agencyName ?? feedMetaEntry?.agencyName ?? resolvedLine.feedId;
  const region = agencyEntry?.region ?? feedMetaEntry?.region ?? '';
  const feedKind =
    agencyEntry?.feedKind ?? feedMetaEntry?.feedKind ?? 'gtfs-static-regular';

  try {
    return evaluator.evaluateLineReport({
      feedId: resolvedLine.feedId,
      lineSlug: resolvedLine.lineSlug,
      entityId: resolvedLine.entityId,
      agencyEntityId: resolvedLine.agencyId,
      agencyName,
      region,
      feedKind,
    });
  } catch (err) {
    logEdgeEvent('wasm_line_eval_error', {
      feedId: resolvedLine.feedId,
      lineSlug: resolvedLine.lineSlug,
      entityId: resolvedLine.entityId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
