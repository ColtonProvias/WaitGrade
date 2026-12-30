package regions

regions: vancouver: {
	crosswalks: []
	stationOverrides: {
		translink: {
			"12034": {
				name:       "Waterfront Station"
				shortName:  "Waterfront"
				subtitle:   "Expo Line · Canada Line · SeaBus · West Coast Express"
				isFeatured: true
			}
			"99901": {
				name:       "YVR-Airport Station"
				shortName:  "YVR Airport"
				subtitle:   "Canada Line Airport Terminus"
				isFeatured: true
			}
			"99917": {
				name:       "Commercial-Broadway Station"
				shortName:  "Commercial-Broadway"
				subtitle:   "Expo Line · Millennium Line · 99 B-Line"
				isFeatured: true
			}
			"99941": {
				name:       "Metrotown Station"
				shortName:  "Metrotown"
				subtitle:   "Expo Line"
				isFeatured: true
			}
			"99951": {
				name:       "Surrey Central Station"
				shortName:  "Surrey Central"
				subtitle:   "Expo Line · RapidBus R1"
				isFeatured: true
			}
			"99958": {
				name:       "Lonsdale Quay Station"
				shortName:  "Lonsdale Quay"
				subtitle:   "SeaBus · RapidBus R2"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: {feed: "translink", stop: "12034"}, dest: {feed: "translink", stop: "99901"}},
		{origin: {feed: "translink", stop: "12034"}, dest: {feed: "translink", stop: "99951"}},
		{origin: {feed: "translink", stop: "99917"}, dest: {feed: "translink", stop: "99926"}},
		{origin: {feed: "translink", stop: "12034"}, dest: {feed: "translink", stop: "99958"}},
	]
}
