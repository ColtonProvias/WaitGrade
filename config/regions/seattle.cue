package regions

regions: seattle: {
	crosswalks: [
		{
			code:       "USSEA-SEA"
			name:       "King Street Station"
			shortName:  "King Street"
			city:       "Seattle, WA"
			subtitle:   "Sounder S & N Lines · Amtrak Cascades & Empire Builder"
			aliases:    ["seattle", "king-street-seattle", "seattle-king-street"]
			isFeatured: true
			feedStops: {
				"sound-transit": "SS01"
				amtrak:          "SEA"
			}
		},
		{
			code:       "USSEA-IDC"
			name:       "Int'l District / Chinatown"
			shortName:  "Int'l District"
			city:       "Seattle, WA"
			subtitle:   "Link 1 & 2 Lines · First Hill Streetcar · King Street Complex"
			aliases:    ["intl-district-chinatown", "chinatown-seattle"]
			isFeatured: true
			feedStops: {
				"sound-transit":  "C09"
				"kc-metro-rapid": "1651"
			}
		},
		{
			code:       "USSEA-WLK"
			name:       "Westlake"
			city:       "Seattle, WA"
			subtitle:   "Link 1 & 2 Lines · Seattle Monorail · RapidRide C, D, E & H"
			aliases:    ["westlake", "westlake-center"]
			isFeatured: true
			feedStops: {
				"sound-transit":    "C03"
				"seattle-monorail": "WL"
				"kc-metro-rapid":   "431"
			}
		},
		{
			code:       "USSEA-COL"
			name:       "Colman Dock & Pier 50"
			shortName:  "Colman Dock"
			city:       "Seattle, WA"
			subtitle:   "Washington State Ferries · King County Water Taxi"
			aliases:    ["colman-dock", "pier-50", "seattle-ferry-terminal"]
			isFeatured: true
			feedStops: {
				wsf:              "7"
				"kc-metro-rapid": "1907"
			}
		},
		{
			code:       "USTUK-TIB"
			name:       "Tukwila Int'l Blvd"
			city:       "Tukwila, WA"
			subtitle:   "Link 1 Line · RapidRide A & F Lines"
			aliases:    ["tukwila-intl-blvd"]
			isFeatured: false
			feedStops: {
				"sound-transit":  "C35"
				"kc-metro-rapid": "60921"
			}
		},
		{
			code:       "USTUK-TUK"
			name:       "Tukwila Station"
			city:       "Tukwila, WA"
			subtitle:   "Sounder S Line · Amtrak Cascades · RapidRide F Line"
			aliases:    ["tukwila", "tukwila-sounder", "tukwila-amtrak", "usamr-tuk"]
			isFeatured: true
			feedStops: {
				"sound-transit":  "SS02"
				amtrak:           "TUK"
				"kc-metro-rapid": "59881"
			}
		},
		{
			code:       "USBVU-DT"
			name:       "Bellevue Downtown"
			city:       "Bellevue, WA"
			subtitle:   "Link 2 Line · RapidRide B Line"
			aliases:    ["bellevue-downtown", "bellevue"]
			isFeatured: true
			feedStops: {
				"sound-transit":  "E15"
				"kc-metro-rapid": "68003"
			}
		},
		{
			code:       "USSHL-185"
			name:       "Shoreline North / 185th"
			city:       "Shoreline, WA"
			subtitle:   "Link 1 & 2 Lines · Community Transit Swift Blue"
			aliases:    ["shoreline-north-185th", "shoreline-185"]
			isFeatured: true
			feedStops: {
				"sound-transit":           "N17"
				"community-transit-swift": "185i5"
			}
		},
		{
			code:       "USLYN-LCC"
			name:       "Lynnwood City Center"
			city:       "Lynnwood, WA"
			subtitle:   "Link 1 & 2 Lines · Community Transit Swift Orange"
			aliases:    ["lynnwood-city-center", "lynnwood"]
			isFeatured: true
			feedStops: {
				"sound-transit":           "N23"
				"community-transit-swift": "lccst"
			}
		},
		{
			code:       "USEDM-EDM"
			name:       "Edmonds"
			city:       "Edmonds, WA"
			subtitle:   "Sounder N Line · WSF Edmonds–Kingston Ferry · Amtrak"
			aliases:    ["edmonds", "edmonds-ferry", "usamr-edm"]
			isFeatured: true
			feedStops: {
				"sound-transit": "SN02"
				wsf:             "8"
				amtrak:          "EDM"
			}
		},
		{
			code:       "USPAE-EVR"
			name:       "Everett Station"
			city:       "Everett, WA"
			subtitle:   "Sounder N Line · Swift Blue BRT · Amtrak"
			aliases:    ["everett", "everett-station", "usamr-evr"]
			isFeatured: true
			feedStops: {
				"sound-transit":           "SN04"
				"community-transit-swift": "evtst"
				amtrak:                    "EVR"
			}
		},
		{
			code:       "USTIW-TAC"
			name:       "Tacoma Dome"
			city:       "Tacoma, WA"
			subtitle:   "Sounder S Line · Link T Line · Amtrak Cascades"
			aliases:    ["tacoma", "tacoma-dome", "usamr-tac"]
			isFeatured: true
			feedStops: {
				"sound-transit": "SS07"
				amtrak:          "TAC"
			}
		},
	]
	stationOverrides: {
		"kc-metro-rapid": {
			"13721": {
				name:       "Ballard (15th & Market)"
				shortName:  "Ballard"
				subtitle:   "King County Metro RapidRide D Line"
				isFeatured: true
			}
		}
		"seattle-monorail": {
			SC: {
				name:       "Seattle Center"
				subtitle:   "Seattle Center Monorail Terminus"
				isFeatured: true
			}
		}
		"sound-transit": {
			C37: {
				name:       "SeaTac / Airport"
				subtitle:   "Link 1 Line · Seattle-Tacoma International Airport"
				isFeatured: true
			}
			E31: {
				name:       "Downtown Redmond"
				subtitle:   "Link 2 Line Terminus"
				isFeatured: true
			}
			N03: {
				name:       "Capitol Hill"
				subtitle:   "Link 1 & 2 Lines"
				isFeatured: true
			}
			N05: {
				name:       "Univ of Washington"
				subtitle:   "Link 1 & 2 Lines · Husky Stadium"
				isFeatured: true
			}
			N11: {
				name:       "Northgate"
				subtitle:   "Link 1 & 2 Lines"
				isFeatured: true
			}
			S07: {
				name:       "Federal Way Downtown"
				subtitle:   "Link 1 Line Southern Terminus"
				isFeatured: false
			}
		}
		wsf: {
			"3": {
				name:       "Bainbridge Island Ferry"
				subtitle:   "Washington State Ferries · Seattle–Bainbridge"
				isFeatured: true
			}
			"4": {
				name:       "Bremerton Ferry"
				subtitle:   "Washington State Ferries · Seattle–Bremerton"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: "USSEA-WLK", dest: {feed: "sound-transit", stop: "C37"}},
		{origin: "USSEA-WLK", dest: "USBVU-DT"},
		{origin: "USSEA-WLK", dest: {feed: "sound-transit", stop: "E31"}},
		{origin: "USSEA-WLK", dest: "USLYN-LCC"},
		{origin: "USSEA-WLK", dest: {feed: "seattle-monorail", stop: "SC"}},
		{origin: "USSEA-COL", dest: {feed: "wsf", stop: "3"}},
		{origin: "USSEA-SEA", dest: "USTIW-TAC"},
		{origin: "USSEA-SEA", dest: "USPAE-EVR"},
		{origin: "USSEA-WLK", dest: {feed: "kc-metro-rapid", stop: "13721"}},
		{origin: "USSHL-185", dest: "USPAE-EVR"},
	]
}
