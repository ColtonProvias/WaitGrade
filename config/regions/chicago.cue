package regions

regions: "chicago": {
	"region": "chicago"
	"crosswalks": [
		{
			"code":      "USCHI-CUS"
			"name":      "Chicago Union Station"
			"shortName": "CHICAGO UNION"
			"city":      "Chicago, IL"
			"subtitle":  "Amtrak & Metra Hub"
			"aliases": [
				"chicago-union"
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "CHI"
				"metra":  "CUS"
			}
		},
		{
			"code":      "USCHI-CLK"
			"name":      "Clark/Lake"
			"shortName": "CLARK/LAKE"
			"city":      "Chicago, IL"
			"subtitle":  "CTA 'L' Loop Hub (6 Lines)"
			"aliases": [
				"clark-lake"
			]
			"isFeatured": true
			"feedStops": {
				"cta": "40380"
			}
		},
		{
			"code":      "USCHI-ORD"
			"name":      "O'Hare"
			"shortName": "O'HARE"
			"city":      "Chicago, IL"
			"subtitle":  "CTA Blue Line Airport Terminus"
			"aliases": [
				"ohare",
				"o-hare",
				"ord-airport",
			]
			"isFeatured": true
			"feedStops": {
				"cta": "40890"
			}
		},
		{
			"code":      "USCHI-ROOS"
			"name":      "Roosevelt"
			"shortName": "ROOSEVELT"
			"city":      "Chicago, IL"
			"subtitle":  "CTA Red, Green & Orange Lines"
			"aliases": [
				"roosevelt-chicago"
			]
			"isFeatured": true
			"feedStops": {
				"cta": "41400"
			}
		},
		{
			"code":      "USCHI-OTC"
			"name":      "Ogilvie Transportation Center"
			"shortName": "OGILVIE"
			"city":      "Chicago, IL"
			"subtitle":  "Metra UP Lines & CTA Clinton"
			"aliases": [
				"ogilvie-center"
			]
			"isFeatured": true
			"feedStops": {
				"metra": "OTC"
				"cta":   "41160"
			}
		},
		{
			"code":      "USCHI-MIL"
			"name":      "Millennium Station"
			"shortName": "MILLENNIUM"
			"city":      "Chicago, IL"
			"subtitle":  "Metra Electric District Terminus"
			"aliases": [
				"millennium-station"
			]
			"isFeatured": true
			"feedStops": {
				"metra": "MILLENNIUM"
			}
		},
		{
			"code":      "USCHI-DVS"
			"name":      "Evanston / Davis St"
			"shortName": "DAVIS ST"
			"city":      "Evanston, IL"
			"subtitle":  "CTA Purple Line & Metra UP-N"
			"aliases": [
				"davis-evanston"
			]
			"isFeatured": true
			"feedStops": {
				"cta":   "40050"
				"metra": "EVANSTON"
			}
		},
		{
			"code":      "USCHI-NPV"
			"name":      "Naperville"
			"shortName": "NAPERVILLE"
			"city":      "Naperville, IL"
			"subtitle":  "Metra BNSF & Amtrak"
			"aliases": [
				"naperville"
			]
			"isFeatured": true
			"feedStops": {
				"metra":  "NAPERVILLE"
				"amtrak": "NPV"
			}
		},
		{
			"code":     "USCHI-LSS"
			"name":     "LaSalle Street / Van Buren"
			"city":     "Chicago, IL"
			"subtitle": "Metra Rock Island & CTA 'L'"
			"aliases": [
				"lasalle-chicago"
			]
			"feedStops": {
				"metra": "LSS"
				"cta": [
					"40160",
					"41340",
				]
			}
		},
		{
			"code":     "USCHI-JOL"
			"name":     "Joliet Union Station"
			"city":     "Joliet, IL"
			"subtitle": "Metra Heritage/Rock Island & Amtrak"
			"aliases": [
				"joliet"
			]
			"feedStops": {
				"amtrak": "JOL"
				"metra":  "JOLIET"
			}
		},
		{
			"code":     "USCHI-MDW"
			"name":     "Midway"
			"city":     "Chicago, IL"
			"subtitle": "CTA Orange Line Airport Terminus"
			"aliases": [
				"midway"
			]
			"feedStops": {
				"cta": "40930"
			}
		},
		{
			"code":     "USCHI-AUR"
			"name":     "Aurora"
			"city":     "Aurora, IL"
			"subtitle": "Metra BNSF Line"
			"aliases": [
				"aurora"
			]
			"feedStops": {
				"metra": "AURORA"
			}
		},
		{
			"code":     "USCHI-HYD"
			"name":     "51st/53rd St (Hyde Park)"
			"city":     "Chicago, IL"
			"subtitle": "Metra Electric"
			"aliases": [
				"hyde-park-51st-53rd",
				"51st-53rd-st-hyde-park",
			]
			"feedStops": {
				"metra": "51ST-53RD"
			}
		},
	]
	"featuredTrips": [
		{
			"origin": "USCHI-CLK"
			"dest":   "USCHI-ORD"
			"comparisons": [
				[
					"USCHI-CLK",
					"USCHI-MDW",
				],
				[
					"USNYC-TSQ",
					"USNYC-USQ",
				],
				[
					"USSFO-EMBR",
					"USSFO-SFO",
				],
			]
		},
		{
			"origin": "USCHI-CUS"
			"dest":   "USCHI-NPV"
			"comparisons": [
				[
					"USCHI-CUS",
					"USMKE-MKE",
				],
				[
					"USCHI-CUS",
					"USSTL-STL",
				],
				[
					"USSFO-MLBR",
					"USSJC-PAO",
				],
			]
		},
		{
			"origin": "USCHI-CUS"
			"dest":   "USCHI-AUR"
		},
		{
			"origin": "USCHI-CUS"
			"dest":   "USCHI-JOL"
		},
		{
			"origin": "USCHI-CUS"
			"dest":   "USMKE-MKE"
		},
		{
			"origin": "USCHI-CUS"
			"dest":   "USSTL-STL"
		},
		{
			"origin": "USCHI-CLK"
			"dest":   "USCHI-MDW"
		},
		{
			"origin": "USCHI-CLK"
			"dest":   "USCHI-ROOS"
		},
		{
			"origin": "USCHI-CLK"
			"dest":   "USCHI-DVS"
		},
		{
			"origin": "USCHI-ORD"
			"dest":   "USCHI-CLK"
		},
		{
			"origin": "USCHI-ORD"
			"dest":   "USCHI-LSS"
		},
		{
			"origin": "USCHI-ROOS"
			"dest":   "USCHI-CLK"
		},
		{
			"origin": "USCHI-ROOS"
			"dest":   "USCHI-MDW"
		},
		{
			"origin": "USCHI-OTC"
			"dest":   "USCHI-DVS"
		},
		{
			"origin": "USCHI-OTC"
			"dest":   "USCHI-CLK"
		},
		{
			"origin": "USCHI-MIL"
			"dest":   "USCHI-HYD"
		},
		{
			"origin": "USCHI-DVS"
			"dest":   "USCHI-CLK"
		},
		{
			"origin": "USCHI-DVS"
			"dest":   "USCHI-OTC"
		},
		{
			"origin": "USCHI-NPV"
			"dest":   "USCHI-CUS"
		},
	]
}
