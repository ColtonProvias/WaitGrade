package regions

regions: portland: {
	crosswalks: []
	stationOverrides: {
		trimet: {
			"10579": {
				name:       "Portland Int'l Airport"
				shortName:  "PDX Airport"
				subtitle:   "MAX Red Line · Portland International Airport"
				isFeatured: true
			}
			"8334": {
				name:       "Pioneer Square South"
				shortName:  "Pioneer Sq"
				subtitle:   "MAX Blue & Red Lines"
				isFeatured: true
			}
			"7601": {
				name:       "Union Station"
				shortName:  "Union Station"
				subtitle:   "MAX Green & Yellow Lines · NW 5th & Glisan"
				isFeatured: true
			}
			"station-96": {
				name:       "Beaverton TC"
				subtitle:   "MAX Blue & Red Lines · WES Commuter Rail"
				isFeatured: true
			}
			"station-135": {
				name:       "Gateway / NE 99th Ave TC"
				shortName:  "Gateway TC"
				subtitle:   "MAX Blue, Green & Red Lines"
				isFeatured: true
			}
			"13132": {
				name:       "Clackamas Town Center"
				subtitle:   "MAX Green Line Terminus"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: {feed: "trimet", stop: "8334"}, dest: {feed: "trimet", stop: "10579"}},
		{origin: {feed: "trimet", stop: "8334"}, dest: {feed: "trimet", stop: "station-96"}},
		{origin: {feed: "trimet", stop: "7601"}, dest: {feed: "trimet", stop: "13132"}},
		{origin: {feed: "trimet", stop: "station-135"}, dest: {feed: "trimet", stop: "10579"}},
	]
}
