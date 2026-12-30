package regions

regions: denver: {
	crosswalks: []
	stationOverrides: {
		"rtd-denver": {
			"33727": {
				name:       "Union Station"
				subtitle:   "RTD Rail Hub · Flatiron Flyer"
				isFeatured: true
			}
			"34503": {
				name:       "Denver Airport"
				shortName:  "DEN Airport"
				subtitle:   "RTD A Line · Denver International Airport"
				isFeatured: true
			}
			"33700": {
				name:       "Downtown Boulder"
				subtitle:   "Flatiron Flyer BRT Terminus"
				isFeatured: true
			}
			"34241": {
				name:       "Jeffco / Golden"
				subtitle:   "RTD W Line Terminus"
				isFeatured: true
			}
			"33716": {
				name:       "Littleton / Mineral"
				subtitle:   "RTD D Line Terminus"
				isFeatured: true
			}
			"34502": {
				name:       "Peoria Station"
				subtitle:   "RTD A & R Lines"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: {feed: "rtd-denver", stop: "33727"}, dest: {feed: "rtd-denver", stop: "34503"}},
		{origin: {feed: "rtd-denver", stop: "33727"}, dest: {feed: "rtd-denver", stop: "33700"}},
		{origin: {feed: "rtd-denver", stop: "33727"}, dest: {feed: "rtd-denver", stop: "34241"}},
		{origin: {feed: "rtd-denver", stop: "33727"}, dest: {feed: "rtd-denver", stop: "33716"}},
	]
}
