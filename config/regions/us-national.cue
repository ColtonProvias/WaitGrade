package regions

regions: national: {
	crosswalks: []
	stationOverrides: {
		amtrak: {
			MKE: {
				name:       "Milwaukee Intermodal"
				isFeatured: true
			}
			SAC: {
				name:       "Sacramento Valley"
				subtitle:   "Capitol Corridor"
				isFeatured: true
			}
			SAN: {
				name:       "San Diego Santa Fe"
				subtitle:   "Pacific Surfliner"
				isFeatured: true
			}
			STL: {
				name:       "St. Louis Gateway"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: "USNYC-NYP", dest: "USPHL-PHL"},
		{origin: "USNYC-NYP", dest: "USWAS-WAS"},
		{origin: "USNYC-NYP", dest: "USBOS-BOS"},
		{origin: "USPHL-PHL", dest: "USNYC-NYP"},
		{origin: "USPHL-PHL", dest: "USWAS-WAS"},
		{origin: "USPHL-PHL", dest: "USBOS-BOS"},
		{origin: "USWAS-WAS", dest: "USPHL-PHL"},
		{origin: "USWAS-WAS", dest: "USNYC-NYP"},
		{origin: "USBOS-BOS", dest: "USNYC-NYP"},
		{origin: "USBOS-BOS", dest: "USPHL-PHL"},
		{origin: "USSJC-DIR", dest: {feed: "amtrak", stop: "SAC"}},
		{origin: {feed: "amtrak", stop: "SAC"}, dest: "USSJC-DIR"},
		{origin: "USSJC-DIR", dest: "USLAX-LAX"},
		{origin: "USLAX-LAX", dest: {feed: "amtrak", stop: "SAN"}},
		{origin: "USLAX-LAX", dest: "USSJC-DIR"},
		{origin: {feed: "amtrak", stop: "SAN"}, dest: "USLAX-LAX"},
		{origin: {feed: "amtrak", stop: "MKE"}, dest: "USCHI-CUS"},
		{origin: {feed: "amtrak", stop: "STL"}, dest: "USCHI-CUS"},
	]
}
