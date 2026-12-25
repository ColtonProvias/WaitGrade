package config

import (
	"list"
	"strings"
	"waitgrade.org/waitgrade/config/curated"
	"waitgrade.org/waitgrade/config/feeds"
	"waitgrade.org/waitgrade/config/regions"
	"waitgrade.org/waitgrade/config/registry"
	"waitgrade.org/waitgrade/config/schema"
	"waitgrade.org/waitgrade/config/transfers"
)

targetDate:    schema.#IsoDate
cityLocodeMap: {[string]: schema.#Locode}

regionMeta: [schema.#RegionId]: schema.#RegionMeta

_validRegionIds: {
	for rId, _ in regionMeta {
		(rId): true
	}
}

_regionOrderUnique: {
	for rId, rm in regionMeta {
		"\(rm.order)": rId
	}
}

allFeeds: [string]~(ID,_): schema.#FeedConfig & {id: ID}
allFeeds: feeds.feeds

allRegions: [schema.#RegionId]~(R,_): schema.#RegionConfig & {region: R}
allRegions: regions.regions

allCurated: [string]: schema.#CuratedConfig
allCurated: curated.curated

allTransfers: [...schema.#TransferOverride]
allTransfers: transfers.transfers

_validFeedIds: {
	for id, _ in allFeeds {
		(id): true
	}
}

// Unique station codes across all regional crosswalks and curated stations
_stationOwners: {
	for rKey, reg in allRegions {
		for idx, cw in reg.crosswalks {
			(cw.code): "region:\(rKey):\(idx)"
		}
	}
	for cKey, cur in allCurated {
		if cur.stations != _|_ {
			for idx, st in cur.stations {
				(st.code): "curated:\(cKey):\(idx)"
			}
		}
	}
}

// Unique lowercase station aliases across all crosswalks and curated stations
_aliasOwners: {
	for _, reg in allRegions {
		for _, cw in reg.crosswalks {
			if cw.aliases != _|_ {
				for al in cw.aliases {
					(strings.ToLower(al)): cw.code
				}
			}
		}
	}
	for _, cur in allCurated {
		if cur.stations != _|_ {
			for _, st in cur.stations {
				if st.aliases != _|_ {
					for al in st.aliases {
						(strings.ToLower(al)): st.code
					}
				}
			}
		}
	}
}

// No duplicate (origin, dest) pairs across regional or curated featured trips
_featuredTripOwners: {
	for rKey, reg in allRegions {
		for idx, ft in reg.featuredTrips {
			"\(ft.origin)__\(ft.dest)": "region:\(rKey):\(idx)"
		}
	}
	for cKey, cur in allCurated {
		if cur.trips != _|_ {
			for idx, tr in cur.trips {
				"\(tr.originCode)__\(tr.destCode)": "curated:\(cKey):\(idx)"
			}
		}
	}
}

// Per-feed uniqueness of stopMerge aliases and routeTier routeIds
_feedInternalChecks: {
	for fId, f in allFeeds {
		if f.stopMerges != _|_ {
			stopMerges: (fId): {
				for mIdx, sm in f.stopMerges {
					for al in sm.aliases {
						(al): "\(mIdx):\(sm.target)"
					}
				}
			}
		}
		if f.routeTiers != _|_ {
			routeTiers: (fId): {
				for tIdx, rt in f.routeTiers {
					for rid in rt.routeIds {
						(rid): "\(tIdx):\(rt.slug)"
					}
				}
			}
		}
	}
}

// Foreign-key validations (every referenced feed id, region id, and station code must exist)
_foreignKeyChecks: {
	for fId, f in allFeeds {
		"feed_region:\(fId)": true & _validRegionIds[f.region]
	}
	for rKey, reg in allRegions {
		"region_fk:\(rKey)": true & _validRegionIds[rKey]
		for idx, cw in reg.crosswalks {
			if cw.region != _|_ {
				"cw_region:\(rKey):\(idx)": true & _validRegionIds[cw.region]
			}
			for fId, _ in cw.feedStops {
				"feed_fk:\(rKey):\(idx):\(fId)": true & _validFeedIds[fId]
			}
		}
		for idx, ft in reg.featuredTrips {
			"trip_distinct:\(rKey):\(idx)": true & (ft.origin != ft.dest)
			"trip_orig:\(rKey):\(idx)":     string & _stationOwners[ft.origin]
			"trip_dest:\(rKey):\(idx)":     string & _stationOwners[ft.dest]
			if ft.comparisons != _|_ {
				for cIdx, comp in ft.comparisons {
					"comp_o:\(rKey):\(idx):\(cIdx)": string & _stationOwners[comp[0]]
					"comp_d:\(rKey):\(idx):\(cIdx)": string & _stationOwners[comp[1]]
				}
			}
		}
	}
	for cKey, cur in allCurated {
		"cur_region:\(cKey)": true & _validRegionIds[cur.region]
		if cur.stations != _|_ {
			for sIdx, st in cur.stations {
				"cur_st_region:\(cKey):\(sIdx)": true & _validRegionIds[st.region]
				if st.tripRefs != _|_ {
					for rIdx, tr in st.tripRefs {
						"cur_ref:\(cKey):\(sIdx):\(rIdx)": string & _stationOwners[tr.destCode]
					}
				}
			}
		}
		if cur.trips != _|_ {
			for tIdx, tr in cur.trips {
				"cur_trip_region:\(cKey):\(tIdx)":   true & _validRegionIds[tr.region]
				"cur_trip_distinct:\(cKey):\(tIdx)": true & (tr.originCode != tr.destCode)
				"cur_trip_o:\(cKey):\(tIdx)":        string & _stationOwners[tr.originCode]
				"cur_trip_d:\(cKey):\(tIdx)":        string & _stationOwners[tr.destCode]
				if tr.comparisons != _|_ {
					for cIdx, comp in tr.comparisons {
						"cur_comp_o:\(cKey):\(tIdx):\(cIdx)": string & _stationOwners[comp[0]]
						"cur_comp_d:\(cKey):\(tIdx):\(cIdx)": string & _stationOwners[comp[1]]
					}
				}
			}
		}
	}
	for tIdx, tr in allTransfers {
		"xfer_from:\(tIdx)": true & _validFeedIds[tr.fromFeed]
		"xfer_to:\(tIdx)":   true & _validFeedIds[tr.toFeed]
		if allFeeds[tr.fromFeed] != _|_ && allFeeds[tr.fromFeed].stopMerges != _|_ {
			for mIdx, sm in allFeeds[tr.fromFeed].stopMerges {
				"xfer_from_not_alias:\(tIdx):\(mIdx)": false & list.Contains(sm.aliases, tr.fromStopId)
			}
		}
		if allFeeds[tr.toFeed] != _|_ && allFeeds[tr.toFeed].stopMerges != _|_ {
			for mIdx, sm in allFeeds[tr.toFeed].stopMerges {
				"xfer_to_not_alias:\(tIdx):\(mIdx)": false & list.Contains(sm.aliases, tr.toStopId)
			}
		}
	}
}

// Curated destination/tripRef/serviceLine operatorSlug must reference one of the station's services[].slug
_curatedOperatorChecks: {
	for cKey, cur in allCurated {
		if cur.stations != _|_ {
			for sIdx, st in cur.stations {
				let _svcSlugs = [for sv in st.services {sv.slug}]
				for dIdx, dest in st.destinations {
					"cur_dest_op:\(cKey):\(sIdx):\(dIdx)": true & list.Contains(_svcSlugs, dest.operatorSlug)
				}
				if st.tripRefs != _|_ {
					for rIdx, tr in st.tripRefs {
						"cur_ref_op:\(cKey):\(sIdx):\(rIdx)": true & list.Contains(_svcSlugs, tr.operatorSlug)
					}
				}
				if st.serviceLines != _|_ {
					for lIdx, sl in st.serviceLines {
						"cur_line_op:\(cKey):\(sIdx):\(lIdx)": true & list.Contains(_svcSlugs, sl.operatorSlug)
					}
				}
			}
		}
	}
}

// Aliases must not collide with any canonical station code (case-insensitive)
_stationOwnersLower: {
	for c, _ in _stationOwners {
		(strings.ToLower(c)): c
	}
}

_aliasCollisionChecks: {
	for alLow, _ in _aliasOwners {
		"alias_not_canon:\(alLow)": true & (_stationOwnersLower[alLow] == _|_)
	}
}

// Unique UN/LOCODE values across cityLocodeMap
_cityLocodeOwners: {
	for city, locode in cityLocodeMap {
		(locode): city
	}
}

// Every city referenced in feed defaultCity, stopCities, regional crosswalks,
// or curated stations must exist in cityLocodeMap,
// defaultLocode must match cityLocodeMap[defaultCity],
// and stopCities must not reference alias stop IDs merged away by stopMerges
_cityKeys: [for c, _ in cityLocodeMap {c}]

_stopCityChecks: {
	for fId, f in allFeeds {
		"default_city:\(fId)": true & list.Contains(_cityKeys, f.defaultCity)
		if cityLocodeMap[f.defaultCity] != _|_ {
			"default_locode:\(fId)": f.defaultLocode & cityLocodeMap[f.defaultCity]
		}
		if f.stopCities != _|_ {
			for sId, city in f.stopCities {
				"stop_city:\(fId):\(sId)": true & list.Contains(_cityKeys, city)
				if f.stopMerges != _|_ {
					for mIdx, sm in f.stopMerges {
						"stop_city_not_alias:\(fId):\(sId):\(mIdx)": false & list.Contains(sm.aliases, sId)
					}
				}
			}
		}
	}
	for rKey, reg in allRegions {
		for idx, cw in reg.crosswalks {
			"crosswalk_city:\(rKey):\(idx)": true & list.Contains(_cityKeys, cw.city)
		}
	}
	for cKey, cur in allCurated {
		if cur.stations != _|_ {
			for idx, st in cur.stations {
				"curated_city:\(cKey):\(idx)": true & list.Contains(_cityKeys, st.city)
			}
		}
	}
}

// Civic submission links must pair labels and URLs consistently
_feedCivicChecks: {
	for fId, f in allFeeds {
		if f.riderAdvocacyUrl != _|_ {
			"advocacy_label:\(fId)": true & (f.riderAdvocacyLabel != _|_)
		}
		if f.riderAdvocacyLabel != _|_ {
			"advocacy_url:\(fId)": true & (f.riderAdvocacyUrl != _|_)
		}
		if f.publicCommentLabel != _|_ {
			"comment_url:\(fId)": true & (f.publicCommentUrl != _|_)
		}
	}
}

// Frequent bus feeds must use a valid daytime window and must not exclude local bus coverage
_frequentBusChecks: {
	for fId, f in allFeeds if f.frequentBuses != _|_ {
		"fb_window:\(fId)": true & (f.frequentBuses.daytimeStartMin < f.frequentBuses.daytimeEndMin)
		if f.frequentBuses.enabled == true {
			"fb_coverage:\(fId)": false & f.coverage.excludesLocalBus
			if f.excludeRouteTypes != _|_ {
				"fb_excl_bus3:\(fId)":  false & list.Contains(f.excludeRouteTypes, "3")
				"fb_excl_bus11:\(fId)": false & list.Contains(f.excludeRouteTypes, "11")
			}
		}
	}
}

allRegistryMetros: [schema.#RegionId]: schema.#MetroRegistryEntry
allRegistryMetros: registry.metros

allRegistryAgencies: [string]: schema.#AgencyRegistryEntry
allRegistryAgencies: registry.agencies

// Globally unique canonical entity IDs across all human-authored metros and agencies
_registryIdOwners: {
	for mKey, m in allRegistryMetros {
		(m.id): "metro:\(mKey)"
	}
	for aKey, a in allRegistryAgencies {
		(a.id): "agency:\(aKey)"
	}
}

// Unique (namespace, value) aliases within metros and within agencies
_metroAliasOwners: {
	for _, m in allRegistryMetros {
		for al in m.aliases {
			"\(al.namespace):\(strings.ToLower(al.value))": m.id
		}
	}
}

_agencyAliasOwners: {
	for _, a in allRegistryAgencies {
		for al in a.aliases {
			"\(al.namespace):\(strings.ToLower(al.value))": a.id
		}
	}
}

_metroByLegacySlug: {
	for _, m in allRegistryMetros {
		for al in m.aliases {
			if al.namespace == "legacy_slug" {
				(al.value): m.id
			}
		}
	}
}

_agencyBySourceKey: {
	for _, a in allRegistryAgencies {
		for al in a.aliases {
			if al.namespace == "gtfs_feed" || al.namespace == "legacy_slug" {
				(al.value): a.id
			}
		}
	}
}

_validAgencyKeys: {
	for fId, _ in allFeeds {
		(fId): true
	}
	for cId, _ in allCurated {
		(cId): true
	}
}

// Bijection: regionMeta <-> metros (via legacy_slug) and allFeeds+allCurated <-> agencies (via gtfs_feed or legacy_slug)
_registryCoverageChecks: {
	for rId, _ in regionMeta {
		"metro_for_region:\(rId)": string & _metroByLegacySlug[rId]
	}
	for mSlug, _ in _metroByLegacySlug {
		"region_for_metro:\(mSlug)": schema.#RegionMeta & regionMeta[mSlug]
	}
	for mKey, m in allRegistryMetros {
		"metro_region:\(mKey)":            true & _validRegionIds[m.region]
		"metro_key_matches_alias:\(mKey)": m.id & _metroByLegacySlug[mKey]
	}
	for fId, _ in allFeeds {
		"agency_for_feed:\(fId)": string & _agencyBySourceKey[fId]
	}
	for cId, _ in allCurated {
		"agency_for_curated:\(cId)": string & _agencyBySourceKey[cId]
	}
	for aSlug, _ in _agencyBySourceKey {
		"source_for_agency:\(aSlug)": true & _validAgencyKeys[aSlug]
	}
	for aKey, a in allRegistryAgencies {
		"agency_region:\(aKey)":             true & _validRegionIds[a.region]
		"agency_key_matches_source:\(aKey)": true & _validAgencyKeys[aKey]
		"agency_key_matches_alias:\(aKey)":  a.id & _agencyBySourceKey[aKey]
	}
}
