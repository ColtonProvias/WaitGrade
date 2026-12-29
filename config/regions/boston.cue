package regions

regions: boston: {
	crosswalks: [
		{
			code:       "USBOS-BOS"
			name:       "Boston South Station"
			shortName:  "SOUTH STA"
			city:       "Boston, MA"
			subtitle:   "Amtrak NEC, MBTA Red Line, Silver Line & Commuter Rail"
			aliases:    ["boston-south", "bos"]
			isFeatured: true
			feedStops: {
				amtrak: "BOS"
				mbta:   "place-sstat"
			}
		},
		{
			code:       "USBOS-BON"
			name:       "Boston North Station"
			shortName:  "NORTH STA"
			city:       "Boston, MA"
			subtitle:   "MBTA Orange/Green Line, Commuter Rail & Downeaster"
			aliases:    ["boston-north", "north-station-boston"]
			isFeatured: true
			feedStops: {
				amtrak: "BON"
				mbta:   ["place-north", "Boat-Lovejoy"]
			}
		},
		{
			code:       "USBOS-BBY"
			name:       "Back Bay"
			shortName:  "BACK BAY"
			city:       "Boston, MA"
			subtitle:   "Amtrak NEC, MBTA Orange Line & Commuter Rail"
			aliases:    ["back-bay"]
			isFeatured: true
			feedStops: {
				amtrak: "BBY"
				mbta:   "place-bbsta"
			}
		},
		{
			code:     "USBOS-RTE"
			name:     "Route 128"
			city:     "Boston, MA"
			subtitle: "Amtrak NEC & MBTA Providence Line"
			aliases:  ["route-128"]
			feedStops: {
				amtrak: "RTE"
				mbta:   "place-NEC-2173"
			}
		},
		{
			code:       "USPVD-PVD"
			name:       "Providence"
			shortName:  "PROVIDENCE"
			city:       "Providence, RI"
			subtitle:   "Amtrak NEC & MBTA Providence Line"
			aliases:    ["providence"]
			isFeatured: true
			feedStops: {
				amtrak: "PVD"
				mbta:   "place-NEC-1851"
			}
		},
		{
			code:     "USWOR-WOR"
			name:     "Worcester Union Station"
			city:     "Worcester, MA"
			subtitle: "MBTA Framingham/Worcester Line & Amtrak"
			aliases:  ["worcester"]
			feedStops: {
				amtrak: "WOR"
				mbta:   "place-WML-0442"
			}
		},
	]
	stationOverrides: {
		mbta: {
			"Boat-Hingham": {
				name:     "Hingham Shipyard Ferry"
				subtitle: "MBTA Hingham Ferry"
			}
			"Boat-Long": {
				name:     "Long Wharf Ferry Terminal"
				subtitle: "MBTA Harbor Ferries"
			}
			"place-aport": {
				name:       "Logan Airport / MBTA Airport"
				shortName:  "AIRPORT"
				subtitle:   "MBTA Blue Line"
				isFeatured: true
			}
			"place-dwnxg": {
				name:       "Downtown Crossing"
				shortName:  "DOWNTOWN XING"
				subtitle:   "MBTA Red, Orange & Silver Lines"
				isFeatured: true
			}
			"place-harsq": {
				name:       "Harvard"
				shortName:  "HARVARD"
				subtitle:   "MBTA Red Line"
				isFeatured: true
			}
			"place-kencl": {
				name:     "Kenmore"
				subtitle: "MBTA Green Line B/C/D Hub"
			}
			"place-knncl": {
				name:     "Kendall/MIT"
				subtitle: "MBTA Red Line"
			}
			"place-pktrm": {
				name:       "Park Street"
				shortName:  "PARK ST"
				subtitle:   "MBTA Red & Green Lines"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: "USBOS-BOS", dest: {feed: "mbta", stop: "place-harsq"}},
		{origin: "USBOS-BOS", dest: {feed: "mbta", stop: "place-aport"}},
		{origin: "USBOS-BON", dest: "USBOS-BBY"},
		{origin: {feed: "mbta", stop: "place-pktrm"}, dest: {feed: "mbta", stop: "place-kencl"}},
		{origin: {feed: "mbta", stop: "place-dwnxg"}, dest: {feed: "mbta", stop: "place-knncl"}},
		{origin: "USBOS-BOS", dest: "USPVD-PVD"},
		{origin: "USBOS-BOS", dest: "USWOR-WOR"},
		{origin: {feed: "mbta", stop: "Boat-Long"}, dest: {feed: "mbta", stop: "Boat-Hingham"}},
	]
}
