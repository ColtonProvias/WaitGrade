package config

// Feed license metadata must carry non-empty name and HTTP(S) URL, with non-empty optional spdx/attribution
_feedLicenseChecks: {
	for fId, f in allFeeds {
		"lic_name:\(fId)": string & !="" & f.license.name
		"lic_url:\(fId)":  string & =~"^https?://" & f.license.url
		if f.license.spdx != _|_ {
			"lic_spdx:\(fId)": string & !="" & f.license.spdx
		}
		if f.attribution != _|_ {
			"lic_attr:\(fId)": string & !="" & f.attribution
		}
	}
}

// Country-level fallback labels must be non-empty, present in cityLocodeMap, and never assigned to crosswalks or curated stations
countryFallbackCities: [string & !="", ...(string & !="")]

_countryFallbackSet: {
	for c in countryFallbackCities {
		(c): true
	}
}

_countryFallbackChecks: {
	for c in countryFallbackCities {
		"fallback_locode:\(c)": string & !="" & cityLocodeMap[c]
	}
	for rId, r in allRegions {
		for idx, cw in r.crosswalks {
			if _countryFallbackSet[cw.city] != _|_ {
				"crosswalk_no_fallback:\(rId):\(idx):\(cw.code)": _|_
			}
		}
	}
	for cId, cur in allCurated {
		if cur.stations != _|_ {
			for idx, st in cur.stations {
				if _countryFallbackSet[st.city] != _|_ {
					"curated_no_fallback:\(cId):\(idx):\(st.code)": _|_
				}
			}
		}
	}
}
