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
