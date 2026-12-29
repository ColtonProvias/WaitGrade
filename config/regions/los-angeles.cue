package regions

regions: "los-angeles": {
	crosswalks: [
		{
			code:       "USLAX-LAX"
			name:       "Los Angeles Union"
			shortName:  "LA UNION"
			city:       "Los Angeles, CA"
			subtitle:   "Amtrak, Metrolink, LA Metro A/B/D & J Line BRT"
			aliases:    ["los-angeles-union", "lax"]
			isFeatured: true
			feedStops: {
				amtrak:         "LAX"
				metrolink:      "107"
				"lametro-rail": "80214S"
				"lametro-brt":  "3300"
			}
		},
		{
			code:       "USLAX-7MC"
			name:       "7th St / Metro Center"
			shortName:  "7TH/METRO"
			city:       "Los Angeles, CA"
			subtitle:   "LA Metro A, B, D, E & J Line BRT"
			aliases:    ["7th-metro-center"]
			isFeatured: true
			feedStops: {
				"lametro-rail": "80122S"
				"lametro-brt":  "3674"
			}
		},
		{
			code:       "USLAX-NOHO"
			name:       "North Hollywood"
			shortName:  "NO. HOLLYWOOD"
			city:       "Los Angeles, CA"
			subtitle:   "LA Metro B Line & G Line BRT"
			aliases:    ["north-hollywood"]
			isFeatured: true
			feedStops: {
				"lametro-rail": "80201S"
				"lametro-brt":  "15684"
			}
		},
		{
			code:     "USLAX-HBF"
			name:     "Harbor Freeway"
			city:     "Los Angeles, CA"
			subtitle: "LA Metro C Line & J Line BRT"
			aliases:  ["harbor-freeway"]
			feedStops: {
				"lametro-rail": "80309S"
				"lametro-brt":  "10855"
			}
		},
		{
			code:     "USCWT-CHW"
			name:     "Chatsworth"
			city:     "Chatsworth, CA"
			subtitle: "Metrolink Ventura, Amtrak Surfliner & LA Metro G Line BRT"
			aliases:  ["chatsworth"]
			feedStops: {
				amtrak:        "CWT"
				metrolink:     "103"
				"lametro-brt": "15568"
			}
		},
		{
			code:     "USGDL-GDL"
			name:     "Glendale"
			city:     "Glendale, CA"
			subtitle: "Metrolink & Amtrak Pacific Surfliner"
			aliases:  ["glendale-ca"]
			feedStops: {
				amtrak:    "GDL"
				metrolink: "106"
			}
		},
		{
			code:     "USVNY-VNY"
			name:     "Van Nuys"
			city:     "Van Nuys, CA"
			subtitle: "Metrolink Ventura County Line & Amtrak"
			aliases:  ["van-nuys"]
			feedStops: {
				amtrak:    "VNC"
				metrolink: "113"
			}
		},
		{
			code:     "USFUL-FUL"
			name:     "Fullerton"
			city:     "Fullerton, CA"
			subtitle: "Metrolink Orange/91 & Amtrak Surfliner"
			aliases:  ["fullerton"]
			feedStops: {
				amtrak:    "FUL"
				metrolink: "174"
			}
		},
		{
			code:     "USANA-ANA"
			name:     "Anaheim ARTIC"
			city:     "Anaheim, CA"
			subtitle: "Metrolink Orange County & Amtrak Surfliner"
			aliases:  ["anaheim-artic"]
			feedStops: {
				amtrak:    "ANA"
				metrolink: "128"
			}
		},
	]
	stationOverrides: {
		"lametro-rail": {
			"80101S": {
				name:     "Downtown Long Beach"
				subtitle: "LA Metro A Line"
			}
			"80139S": {
				name:       "Downtown Santa Monica"
				shortName:  "SANTA MONICA"
				subtitle:   "LA Metro E Line Western Terminus"
				isFeatured: true
			}
			"80418S": {
				name:       "Pasadena Memorial Park"
				shortName:  "PASADENA"
				subtitle:   "LA Metro A Line"
				isFeatured: true
			}
			"80702S": {
				name:       "LAX / Metro Transit Center"
				shortName:  "LAX TRANSIT CTR"
				subtitle:   "LA Metro C & K Lines"
				isFeatured: true
			}
		}
		metrolink: {
			"185": {
				name:     "San Bernardino Downtown"
				subtitle: "Metrolink San Bernardino & IE-OC Lines"
			}
		}
	}
	featuredTrips: [
		{origin: "USLAX-LAX", dest: "USLAX-7MC"},
		{origin: "USLAX-7MC", dest: {feed: "lametro-rail", stop: "80139S"}},
		{origin: "USLAX-7MC", dest: "USLAX-NOHO"},
		{origin: "USLAX-NOHO", dest: "USCWT-CHW"},
		{origin: "USLAX-LAX", dest: {feed: "lametro-rail", stop: "80702S"}},
		{origin: "USLAX-LAX", dest: {feed: "lametro-rail", stop: "80418S"}},
		{origin: "USLAX-7MC", dest: "USLAX-HBF"},
		{origin: "USLAX-LAX", dest: "USFUL-FUL"},
		{origin: "USLAX-LAX", dest: {feed: "metrolink", stop: "185"}},
	]
}
