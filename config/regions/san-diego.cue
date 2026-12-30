package regions

regions: "san-diego": {
	crosswalks: [
		{
			code:       "USSAN-SFD"
			name:       "Santa Fe Depot"
			shortName:  "Santa Fe Depot"
			city:       "San Diego, CA"
			subtitle:   "MTS Blue & Green Lines · NCTD COASTER"
			aliases:    ["santa-fe-depot", "san-diego-santa-fe"]
			isFeatured: true
			feedStops: {
				"sd-mts": "sfdS"
				nctd:     "28007"
			}
		},
		{
			code:       "USSAN-OT"
			name:       "Old Town Transit Center"
			shortName:  "Old Town"
			city:       "San Diego, CA"
			subtitle:   "MTS Blue & Green Lines · NCTD COASTER"
			aliases:    ["old-town-san-diego", "old-town-tc"]
			isFeatured: true
			feedStops: {
				"sd-mts": "oldS"
				nctd:     "28006"
			}
		},
	]
	stationOverrides: {
		"sd-mts": {
			sayS: {
				name:       "San Ysidro"
				subtitle:   "MTS Blue Line Terminus"
				isFeatured: true
			}
			utcS: {
				name:       "UTC"
				subtitle:   "MTS Blue Line Northern Terminus"
				isFeatured: true
			}
			"12tS": {
				name:       "12th & Imperial"
				subtitle:   "MTS Blue, Green & Orange Lines"
				isFeatured: true
			}
		}
		nctd: {
			octc: {
				name:       "Oceanside Transit Center"
				shortName:  "Oceanside TC"
				subtitle:   "NCTD COASTER & SPRINTER"
				isFeatured: true
			}
			"28004": {
				name:       "Solana Beach"
				subtitle:   "NCTD COASTER"
				isFeatured: true
			}
			esctc: {
				name:       "Escondido Transit Center"
				shortName:  "Escondido TC"
				subtitle:   "NCTD SPRINTER & BREEZE Rapid 350"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: "USSAN-SFD", dest: {feed: "sd-mts", stop: "sayS"}},
		{origin: "USSAN-SFD", dest: {feed: "sd-mts", stop: "utcS"}},
		{origin: "USSAN-SFD", dest: {feed: "nctd", stop: "octc"}},
		{origin: "USSAN-OT", dest: {feed: "nctd", stop: "28004"}},
	]
}
