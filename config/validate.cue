package config

import (
	"list"
	"strings"
	"waitgrade.org/waitgrade/config/curated"
	"waitgrade.org/waitgrade/config/feeds"
	"waitgrade.org/waitgrade/config/regions"
	"waitgrade.org/waitgrade/config/schema"
	"waitgrade.org/waitgrade/config/transfers"
)

targetDate:    schema.#IsoDate
cityLocodeMap: {[string]: schema.#Locode}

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

// Foreign-key validations (every referenced feed id and station code must exist)
_foreignKeyChecks: {
	for rKey, reg in allRegions {
		for idx, cw in reg.crosswalks {
			for fId, _ in cw.feedStops {
				"feed_fk:\(rKey):\(idx):\(fId)": true & _validFeedIds[fId]
			}
		}
		for idx, ft in reg.featuredTrips {
			"trip_orig:\(rKey):\(idx)": string & _stationOwners[ft.origin]
			"trip_dest:\(rKey):\(idx)": string & _stationOwners[ft.dest]
			if ft.comparisons != _|_ {
				for cIdx, comp in ft.comparisons {
					"comp_o:\(rKey):\(idx):\(cIdx)": string & _stationOwners[comp[0]]
					"comp_d:\(rKey):\(idx):\(cIdx)": string & _stationOwners[comp[1]]
				}
			}
		}
	}
	for cKey, cur in allCurated {
		if cur.stations != _|_ {
			for sIdx, st in cur.stations {
				if st.tripRefs != _|_ {
					for rIdx, tr in st.tripRefs {
						"cur_ref:\(cKey):\(sIdx):\(rIdx)": string & _stationOwners[tr.destCode]
					}
				}
			}
		}
		if cur.trips != _|_ {
			for tIdx, tr in cur.trips {
				"cur_trip_o:\(cKey):\(tIdx)": string & _stationOwners[tr.originCode]
				"cur_trip_d:\(cKey):\(tIdx)": string & _stationOwners[tr.destCode]
				if tr.comparisons != _|_ {
					for cIdx, comp in tr.comparisons {
						"cur_comp_o:\(cKey):\(tIdx):\(cIdx)": string & _stationOwners[comp[0]]
						"cur_comp_d:\(cKey):\(tIdx):\(cIdx)": string & _stationOwners[comp[1]]
					}
				}
			}
		}
		if cur.supplementalDestinations != _|_ {
			for dIdx, sup in cur.supplementalDestinations {
				"cur_sup:\(cKey):\(dIdx)": string & _stationOwners[sup.stationCode]
			}
		}
	}
	for tIdx, tr in allTransfers {
		"xfer_from:\(tIdx)": true & _validFeedIds[tr.fromFeed]
		"xfer_to:\(tIdx)":   true & _validFeedIds[tr.toFeed]
	}
}

// Every city referenced in feed defaultCity or stopCities must exist in cityLocodeMap,
// and stopCities must not reference alias stop IDs merged away by stopMerges
_cityKeys: [for c, _ in cityLocodeMap {c}]

_stopCityChecks: {
	for fId, f in allFeeds {
		"default_city:\(fId)": true & list.Contains(_cityKeys, f.defaultCity)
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
}
