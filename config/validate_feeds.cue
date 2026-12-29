package config

// Feed license metadata must carry non-empty name and HTTP(S) URL, with non-empty optional spdx
_feedLicenseChecks: {
	for fId, f in allFeeds {
		"lic_name:\(fId)": string & !="" & f.license.name
		"lic_url:\(fId)":  string & =~"^https?://" & f.license.url
		if f.license.spdx != _|_ {
			"lic_spdx:\(fId)": string & !="" & f.license.spdx
		}
	}
}

// Country-level fallback labels must be non-empty and never assigned to crosswalks
countryFallbackCities: [string & !="", ...(string & !="")]

_countryFallbackSet: {
	for c in countryFallbackCities {
		(c): true
	}
}

_countryFallbackChecks: {
	for rId, r in allRegions {
		for idx, cw in r.crosswalks {
			if cw.city != _|_ {
				if _countryFallbackSet[cw.city] != _|_ {
					"crosswalk_no_fallback:\(rId):\(idx):\(cw.code)": _|_
				}
			}
		}
	}
}
