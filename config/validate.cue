package config

import (
	"list"
	"strings"
	"waitgrade.org/waitgrade/config/agencies"
	"waitgrade.org/waitgrade/config/feeds"
	"waitgrade.org/waitgrade/config/regions"
	"waitgrade.org/waitgrade/config/schema"
	"waitgrade.org/waitgrade/config/transfers"
)

targetDate:      schema.#IsoDate
cityRollupRules: {[string]: {[string]: string}}

_cityRollupChecks: {
	for cc, rules in cityRollupRules {
		"rollup_country:\(cc)": schema.#CountryCode & cc
		for fromCity, toCity in rules {
			"rollup_from:\(cc):\(fromCity)": string & !="" & fromCity
			"rollup_to:\(cc):\(fromCity)":   string & !="" & toCity
		}
	}
}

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

allAgencies: [string]~(ID,_): schema.#AgencyConfig & {id: ID}
allAgencies: agencies.agencies

allFeeds: [string & =~"^[a-z0-9-]+$"]: schema.#FeedConfig
allFeeds: feeds.feeds

allRegions: [schema.#RegionId]~(R,_): schema.#RegionConfig & {region: R}
allRegions: regions.regions

allTransfers: [...schema.#TransferOverride]
allTransfers: transfers.transfers

_validFeedIds: {
	for id, _ in allFeeds {
		(id): true
	}
}

// Unique station codes across all regional crosswalks
_stationOwners: {
	for rKey, reg in allRegions {
		for idx, cw in reg.crosswalks {
			(cw.code): "region:\(rKey):\(idx)"
		}
	}
}

// Unique lowercase station aliases across all crosswalks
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
}

// No duplicate (origin, dest) pairs across regional featured trips
_featuredTripOwners: {
	for rKey, reg in allRegions {
		for idx, ft in reg.featuredTrips {
			let _o = {
				if (ft.origin & string) != _|_ {k: ft.origin}
				if (ft.origin & string) == _|_ {k: "\(ft.origin.feed):\(ft.origin.stop)"}
			}
			let _d = {
				if (ft.dest & string) != _|_ {k: ft.dest}
				if (ft.dest & string) == _|_ {k: "\(ft.dest.feed):\(ft.dest.stop)"}
			}
			"\(_o.k)__\(_d.k)": "region:\(rKey):\(idx)"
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

_regionKeys: [for id, _ in regionMeta {id}]
_agencyKeys: [for id, _ in allAgencies {id}]
_feedKeys:   [for id, _ in allFeeds {id}]

// Foreign-key validations (every referenced agency id, feed id, region id, and station code must exist)
_foreignKeyChecks: {
	for aId, a in allAgencies {
		"agency_region:\(aId)": true & list.Contains(_regionKeys, a.region)
	}
	for fId, f in allFeeds {
		"feed_agency:\(fId)": true & list.Contains(_agencyKeys, f.agency)
		"feed_region:\(fId)": true & _validRegionIds[f.region]
	}
	for rKey, reg in allRegions {
		"region_fk:\(rKey)": true & _validRegionIds[rKey]
		for idx, cw in reg.crosswalks {
			if cw.region != _|_ {
				"cw_region:\(rKey):\(idx)": true & _validRegionIds[cw.region]
			}
			"cw_multifeed:\(rKey):\(idx)": true & (len(cw.feedStops) >= 2)
			for fId, _ in cw.feedStops {
				"feed_fk:\(rKey):\(idx):\(fId)": true & _validFeedIds[fId]
			}
		}
		if reg.stationOverrides != _|_ {
			for fId, stops in reg.stationOverrides {
				"override_feed:\(rKey):\(fId)": true & list.Contains(_feedKeys, fId)
				if allFeeds[fId] != _|_ && allFeeds[fId].stopMerges != _|_ {
					for sId, _ in stops {
						for mIdx, sm in allFeeds[fId].stopMerges {
							"override_not_alias:\(rKey):\(fId):\(sId):\(mIdx)": false & list.Contains(sm.aliases, sId)
						}
					}
				}
			}
		}
		for idx, ft in reg.featuredTrips {
			"trip_distinct:\(rKey):\(idx)": true & (ft.origin != ft.dest)
			let _endpoints = {
				trip_orig: ft.origin
				trip_dest: ft.dest
				if ft.comparisons != _|_ {
					for cIdx, comp in ft.comparisons {
						"comp_o_\(cIdx)": comp[0]
						"comp_d_\(cIdx)": comp[1]
					}
				}
			}
			for role, ep in _endpoints {
				if (ep & string) != _|_ {
					"\(role):\(rKey):\(idx)": string & _stationOwners[ep]
				}
				if (ep & string) == _|_ {
					"\(role)_feed:\(rKey):\(idx)": true & list.Contains(_feedKeys, ep.feed)
					if allFeeds[ep.feed] != _|_ && allFeeds[ep.feed].stopMerges != _|_ {
						for mIdx, sm in allFeeds[ep.feed].stopMerges {
							"\(role)_not_alias:\(rKey):\(idx):\(mIdx)": false & list.Contains(sm.aliases, ep.stop)
						}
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

// stopCities must not reference alias stop IDs merged away by stopMerges
_stopCityChecks: {
	for fId, f in allFeeds {
		if f.stopCities != _|_ && f.stopMerges != _|_ {
			for sId, _ in f.stopCities {
				for mIdx, sm in f.stopMerges {
					"stop_city_not_alias:\(fId):\(sId):\(mIdx)": false & list.Contains(sm.aliases, sId)
				}
			}
		}
	}
}

// Civic submission links must pair labels and URLs consistently
_agencyCivicChecks: {
	for aId, a in allAgencies {
		if a.riderAdvocacyUrl != _|_ {
			"advocacy_label:\(aId)": true & (a.riderAdvocacyLabel != _|_)
		}
		if a.riderAdvocacyLabel != _|_ {
			"advocacy_url:\(aId)": true & (a.riderAdvocacyUrl != _|_)
		}
		if a.publicCommentLabel != _|_ {
			"comment_url:\(aId)": true & (a.publicCommentUrl != _|_)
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
