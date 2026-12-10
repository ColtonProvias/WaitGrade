package regions

regions: "los-angeles": {
	"region": "los-angeles"
	"crosswalks": [
		{
			"code":      "USLAX-LAX"
			"name":      "Los Angeles Union"
			"shortName": "LA UNION"
			"city":      "Los Angeles, CA"
			"subtitle":  "Amtrak, Metrolink, LA Metro A/B/D & J Line BRT"
			"aliases": [
				"los-angeles-union",
				"lax",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak":       "LAX"
				"metrolink":    "107"
				"lametro-rail": "80214S"
				"lametro-brt":  "3300"
			}
		},
		{
			"code":      "USLAX-7MC"
			"name":      "7th St / Metro Center"
			"shortName": "7TH/METRO"
			"city":      "Los Angeles, CA"
			"subtitle":  "LA Metro A, B, D, E & J Line BRT"
			"aliases": [
				"7th-metro-center",
			]
			"isFeatured": true
			"feedStops": {
				"lametro-rail": "80122S"
				"lametro-brt":  "3674"
			}
		},
		{
			"code":      "USLAX-NOHO"
			"name":      "North Hollywood"
			"shortName": "NO. HOLLYWOOD"
			"city":      "Los Angeles, CA"
			"subtitle":  "LA Metro B Line & G Line BRT"
			"aliases": [
				"north-hollywood",
			]
			"isFeatured": true
			"feedStops": {
				"lametro-rail": "80201S"
				"lametro-brt":  "15684"
			}
		},
		{
			"code":     "USLAX-HBF"
			"name":     "Harbor Freeway"
			"city":     "Los Angeles, CA"
			"subtitle": "LA Metro C Line & J Line BRT"
			"aliases": [
				"harbor-freeway",
			]
			"feedStops": {
				"lametro-rail": "80309S"
				"lametro-brt":  "10855"
			}
		},
		{
			"code":      "USSMO-DTSM"
			"name":      "Downtown Santa Monica"
			"shortName": "SANTA MONICA"
			"city":      "Santa Monica, CA"
			"subtitle":  "LA Metro E Line Western Terminus"
			"aliases": [
				"santa-monica",
			]
			"isFeatured": true
			"feedStops": {
				"lametro-rail": "80139S"
			}
		},
		{
			"code":      "USING-LAX"
			"name":      "LAX / Metro Transit Center"
			"shortName": "LAX TRANSIT CTR"
			"city":      "Inglewood, CA"
			"subtitle":  "LA Metro C & K Lines"
			"aliases": [
				"lax-metro-center",
			]
			"isFeatured": true
			"feedStops": {
				"lametro-rail": "80702S"
			}
		},
		{
			"code":      "USPAS-MEM"
			"name":      "Pasadena Memorial Park"
			"shortName": "PASADENA"
			"city":      "Pasadena, CA"
			"subtitle":  "LA Metro A Line"
			"aliases": [
				"pasadena-memorial-park",
			]
			"isFeatured": true
			"feedStops": {
				"lametro-rail": "80418S"
			}
		},
		{
			"code":     "USLGB-DTLB"
			"name":     "Downtown Long Beach"
			"city":     "Long Beach, CA"
			"subtitle": "LA Metro A Line"
			"aliases": [
				"long-beach",
			]
			"feedStops": {
				"lametro-rail": "80101S"
			}
		},
		{
			"code":     "USCWT-CHW"
			"name":     "Chatsworth"
			"city":     "Chatsworth, CA"
			"subtitle": "Metrolink Ventura, Amtrak Surfliner & LA Metro G Line BRT"
			"aliases": [
				"chatsworth",
			]
			"feedStops": {
				"amtrak":      "CWT"
				"metrolink":   "103"
				"lametro-brt": "15568"
			}
		},
		{
			"code":     "USGDL-GDL"
			"name":     "Glendale"
			"city":     "Glendale, CA"
			"subtitle": "Metrolink & Amtrak Pacific Surfliner"
			"aliases": [
				"glendale-ca",
			]
			"feedStops": {
				"amtrak":    "GDL"
				"metrolink": "106"
			}
		},
		{
			"code":     "USVNY-VNY"
			"name":     "Van Nuys"
			"city":     "Van Nuys, CA"
			"subtitle": "Metrolink Ventura County Line & Amtrak"
			"aliases": [
				"van-nuys",
			]
			"feedStops": {
				"amtrak":    "VNC"
				"metrolink": "113"
			}
		},
		{
			"code":     "USFUL-FUL"
			"name":     "Fullerton"
			"city":     "Fullerton, CA"
			"subtitle": "Metrolink Orange/91 & Amtrak Surfliner"
			"aliases": [
				"fullerton",
			]
			"feedStops": {
				"amtrak":    "FUL"
				"metrolink": "174"
			}
		},
		{
			"code":     "USANA-ANA"
			"name":     "Anaheim ARTIC"
			"city":     "Anaheim, CA"
			"subtitle": "Metrolink Orange County & Amtrak Surfliner"
			"aliases": [
				"anaheim-artic",
			]
			"feedStops": {
				"amtrak":    "ANA"
				"metrolink": "128"
			}
		},
		{
			"code":     "USSBD-SBD"
			"name":     "San Bernardino Downtown"
			"city":     "San Bernardino, CA"
			"subtitle": "Metrolink San Bernardino & IE-OC Lines"
			"aliases": [
				"san-bernardino",
			]
			"feedStops": {
				"metrolink": "185"
			}
		},
	]
	"featuredTrips": [
		{
			"origin": "USLAX-LAX"
			"dest":   "USLAX-7MC"
		},
		{
			"origin": "USLAX-7MC"
			"dest":   "USSMO-DTSM"
		},
		{
			"origin": "USLAX-7MC"
			"dest":   "USLAX-NOHO"
		},
		{
			"origin": "USLAX-NOHO"
			"dest":   "USCWT-CHW"
		},
		{
			"origin": "USLAX-LAX"
			"dest":   "USING-LAX"
		},
		{
			"origin": "USLAX-LAX"
			"dest":   "USPAS-MEM"
		},
		{
			"origin": "USLAX-7MC"
			"dest":   "USLAX-HBF"
		},
		{
			"origin": "USLAX-LAX"
			"dest":   "USFUL-FUL"
		},
		{
			"origin": "USLAX-LAX"
			"dest":   "USSBD-SBD"
		},
	]
}
