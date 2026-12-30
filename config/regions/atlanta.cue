package regions

regions: atlanta: {
	crosswalks: []
	stationOverrides: {
		marta: {
			"510037": {
				name:       "Hartsfield–Jackson Airport"
				shortName:  "ATL Airport"
				subtitle:   "MARTA Red & Gold Lines"
				isFeatured: true
			}
			"510015": {
				name:       "Five Points"
				subtitle:   "MARTA Blue, Gold, Green & Red Lines"
				isFeatured: true
			}
			"510026": {
				name:       "Midtown"
				subtitle:   "MARTA Red & Gold Lines"
				isFeatured: true
			}
			"510024": {
				name:       "Lindbergh Center"
				subtitle:   "MARTA Red & Gold Lines"
				isFeatured: true
			}
			"510028": {
				name:       "North Springs"
				subtitle:   "MARTA Red Line Terminus"
				isFeatured: true
			}
			"510009": {
				name:       "Decatur"
				subtitle:   "MARTA Blue Line"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: {feed: "marta", stop: "510015"}, dest: {feed: "marta", stop: "510037"}},
		{origin: {feed: "marta", stop: "510026"}, dest: {feed: "marta", stop: "510037"}},
		{origin: {feed: "marta", stop: "510015"}, dest: {feed: "marta", stop: "510028"}},
		{origin: {feed: "marta", stop: "510015"}, dest: {feed: "marta", stop: "510009"}},
	]
}
