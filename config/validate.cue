package config

import (
	"list"
	"strings"
	"waitgrade.org/waitgrade/config/agencies"
	"waitgrade.org/waitgrade/config/curated"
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
