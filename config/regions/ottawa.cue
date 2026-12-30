package regions

regions: ottawa: {
	crosswalks: []
	stationOverrides: {
		"oc-transpo": {
			"3039_stn": {
				name:       "Ottawa Airport (YOW)"
				shortName:  "Ottawa YOW"
				subtitle:   "O-Train Line 4 Airport Link"
				isFeatured: true
			}
			"3052_stn": {
				name:       "Parliament Station"
				shortName:  "Parliament"
				subtitle:   "O-Train Line 1"
				isFeatured: true
			}
			"3009_stn": {
				name:       "Rideau Station"
				shortName:  "Rideau"
				subtitle:   "O-Train Line 1"
				isFeatured: true
			}
			"3027_stn": {
				name:       "Blair Station"
				shortName:  "Blair"
				subtitle:   "O-Train Line 1 Eastern Terminus"
				isFeatured: true
			}
			"3011_stn": {
				name:       "Tunney's Pasture Station"
				shortName:  "Tunney's Pasture"
				subtitle:   "O-Train Line 1 Western Terminus"
				isFeatured: true
			}
			"3060_stn": {
				name:       "Bayview Station"
				shortName:  "Bayview"
				subtitle:   "O-Train Lines 1 & 2"
				isFeatured: true
			}
			"3038_stn": {
				name:       "South Keys Station"
				shortName:  "South Keys"
				subtitle:   "O-Train Lines 2 & 4"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: {feed: "oc-transpo", stop: "3052_stn"}, dest: {feed: "oc-transpo", stop: "3039_stn"}},
		{origin: {feed: "oc-transpo", stop: "3011_stn"}, dest: {feed: "oc-transpo", stop: "3027_stn"}},
		{origin: {feed: "oc-transpo", stop: "3060_stn"}, dest: {feed: "oc-transpo", stop: "3068_stn"}},
		{origin: {feed: "oc-transpo", stop: "3009_stn"}, dest: {feed: "oc-transpo", stop: "3023_stn"}},
	]
}
