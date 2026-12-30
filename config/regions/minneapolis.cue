package regions

regions: minneapolis: {
	crosswalks: []
	stationOverrides: {
		"metro-transit-msp": {
			"51419": {
				name:       "MSP Airport Terminal 1"
				shortName:  "MSP Terminal 1"
				subtitle:   "METRO Blue Line · Minneapolis–Saint Paul Airport"
				isFeatured: true
			}
			"51405": {
				name:       "Mall of America"
				subtitle:   "METRO Blue & Red Lines"
				isFeatured: true
			}
			"51423": {
				name:       "Nicollet Mall"
				subtitle:   "METRO Blue & Green Lines · Downtown Minneapolis"
				isFeatured: true
			}
			"56018": {
				name:       "Union Depot"
				subtitle:   "METRO Green & Gold Lines · Saint Paul"
				isFeatured: true
			}
			"56333": {
				name:       "Target Field"
				subtitle:   "METRO Blue & Green Lines"
				isFeatured: true
			}
			"56008": {
				name:       "Snelling Ave"
				subtitle:   "METRO Green & A Lines"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: {feed: "metro-transit-msp", stop: "51423"}, dest: {feed: "metro-transit-msp", stop: "51419"}},
		{origin: {feed: "metro-transit-msp", stop: "51423"}, dest: {feed: "metro-transit-msp", stop: "51405"}},
		{origin: {feed: "metro-transit-msp", stop: "51423"}, dest: {feed: "metro-transit-msp", stop: "56018"}},
		{origin: {feed: "metro-transit-msp", stop: "56333"}, dest: {feed: "metro-transit-msp", stop: "56008"}},
	]
}
