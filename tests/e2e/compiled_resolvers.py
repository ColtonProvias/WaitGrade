"""Loads station, agency, line, and location alias->UUID resolvers."""

from __future__ import annotations

import json
import pathlib

from verify_meta_sidecars import verify_meta_and_sidecars

_REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]


def load_compiled_resolvers() -> tuple[
    dict[str, str], dict[str, str], dict[str, str], dict[str, str]
]:
    """Loads station, agency, line, and location alias->UUID maps from v1 data.

    Returns:
        Tuple of `(station_map, agency_map, line_map, location_map)` keyed by
        lowercase canonical IDs and legacy aliases.
    """
    d = _REPO_ROOT / "public" / "data" / "v1"
    verify_meta_and_sidecars(d)
    idx = json.loads((d / "index.json").read_text("utf-8"))
    entity_idx = json.loads((d / "entity-index.json").read_text("utf-8"))
    station_map: dict[str, str] = {}
    for st in idx.get("stations", []):
        slug = str(st["slug"]).lower()
        keys = [slug, *(st.get("aliases") or [])]
        keys += [st["code"]] if st.get("code") else []
        station_map.update({str(k).lower(): slug for k in keys})
    agency_map: dict[str, str] = {
        k.lower(): v for k, v in (entity_idx.get("agencyAliases") or {}).items()
    }
    for eid, entry in (entity_idx.get("agencies") or {}).items():
        agency_map[eid.lower()] = eid
        feed_ids = entry.get("feedIds") or (
            [entry["feedId"]] if entry.get("feedId") else []
        )
        for fid in feed_ids:
            if fid:
                agency_map[str(fid).lower()] = eid
    line_map: dict[str, str] = {
        k.lower(): v for k, v in (entity_idx.get("lineAliases") or {}).items()
    }
    for eid, entry in (entity_idx.get("lines") or {}).items():
        line_map[eid.lower()] = eid
        if entry.get("feedId") and entry.get("lineSlug"):
            line_map[f"{entry['feedId']}/{entry['lineSlug']}".lower()] = eid
    loc_map: dict[str, str] = {
        k.lower(): v
        for k, v in (entity_idx.get("locationAliases") or {}).items()
    }
    for eid, entry in (entity_idx.get("locations") or {}).items():
        loc_map[eid.lower()] = eid
        if entry.get("locode"):
            loc_map[str(entry["locode"]).lower()] = eid
        for alias in entry.get("aliases") or []:
            loc_map[str(alias).lower()] = eid
    return station_map, agency_map, line_map, loc_map
