package regions

regions: "seattle": {
	"region": "seattle"
	"crosswalks": [
		{
			"code":       "USSEA-SEA"
			"name":       "King Street Station"
			"shortName":  "King Street"
			"city":       "Seattle, WA"
			"subtitle":   "Sounder S & N Lines · Amtrak Cascades & Empire Builder"
			"aliases":    ["seattle", "king-street-seattle", "seattle-king-street"]
			"isFeatured": true
			"feedStops": {
				"sound-transit": "SS01"
				"amtrak":        "SEA"
			}
		},
		{
			"code":       "USSEA-IDC"
			"name":       "Int'l District / Chinatown"
			"shortName":  "Int'l District"
			"city":       "Seattle, WA"
			"subtitle":   "Link 1 & 2 Lines · First Hill Streetcar · King Street Complex"
			"aliases":    ["intl-district-chinatown", "chinatown-seattle"]
			"isFeatured": true
			"feedStops": {
				"sound-transit":  "C09"
				"kc-metro-rapid": "1651"
			}
		},
		{
			"code":       "USSEA-WLK"
			"name":       "Westlake"
			"city":       "Seattle, WA"
			"subtitle":   "Link 1 & 2 Lines · Seattle Monorail · RapidRide C, D, E & H"
			"aliases":    ["westlake", "westlake-center"]
			"isFeatured": true
			"feedStops": {
				"sound-transit":    "C03"
				"seattle-monorail": "WL"
				"kc-metro-rapid":   "431"
			}
		},
		{
			"code":       "USSEA-SCL"
			"name":       "Seattle Center"
			"city":       "Seattle, WA"
			"subtitle":   "Seattle Center Monorail Terminus"
			"aliases":    ["seattle-center", "space-needle"]
			"isFeatured": true
			"feedStops": {
				"seattle-monorail": "SC"
			}
		},
		{
			"code":       "USSEA-COL"
			"name":       "Colman Dock & Pier 50"
			"shortName":  "Colman Dock"
			"city":       "Seattle, WA"
			"subtitle":   "Washington State Ferries · King County Water Taxi"
			"aliases":    ["colman-dock", "pier-50", "seattle-ferry-terminal"]
			"isFeatured": true
			"feedStops": {
				"wsf":            "7"
				"kc-metro-rapid": "1907"
			}
		},
		{
			"code":       "USSEA-CPH"
			"name":       "Capitol Hill"
			"city":       "Seattle, WA"
			"subtitle":   "Link 1 & 2 Lines"
			"aliases":    ["capitol-hill"]
			"isFeatured": true
			"feedStops": {
				"sound-transit": "N03"
			}
		},
		{
			"code":       "USSEA-UWS"
			"name":       "Univ of Washington"
			"city":       "Seattle, WA"
			"subtitle":   "Link 1 & 2 Lines · Husky Stadium"
			"aliases":    ["university-of-washington", "uw-station"]
			"isFeatured": true
			"feedStops": {
				"sound-transit": "N05"
			}
		},
		{
			"code":       "USSEA-NGT"
			"name":       "Northgate"
			"city":       "Seattle, WA"
			"subtitle":   "Link 1 & 2 Lines"
			"aliases":    ["northgate"]
			"isFeatured": true
			"feedStops": {
				"sound-transit": "N11"
			}
		},
		{
			"code":       "USSEA-BLD"
			"name":       "Ballard (15th & Market)"
			"shortName":  "Ballard"
			"city":       "Seattle, WA"
			"subtitle":   "King County Metro RapidRide D Line"
			"aliases":    ["ballard", "ballard-rapidride"]
			"isFeatured": true
			"feedStops": {
				"kc-metro-rapid": "13721"
			}
		},
		{
			"code":       "USSTC-SEA"
			"name":       "SeaTac / Airport"
			"city":       "SeaTac, WA"
			"subtitle":   "Link 1 Line · Seattle-Tacoma International Airport"
			"aliases":    ["seatac-airport", "sea-tac"]
			"isFeatured": true
			"feedStops": {
				"sound-transit": "C37"
			}
		},
		{
			"code":       "USTUK-TIB"
			"name":       "Tukwila Int'l Blvd"
			"city":       "Tukwila, WA"
			"subtitle":   "Link 1 Line · RapidRide A & F Lines"
			"aliases":    ["tukwila-intl-blvd"]
			"isFeatured": false
			"feedStops": {
				"sound-transit":  "C35"
				"kc-metro-rapid": "60921"
			}
		},
		{
			"code":       "USTUK-TUK"
			"name":       "Tukwila Station"
			"city":       "Tukwila, WA"
			"subtitle":   "Sounder S Line · Amtrak Cascades · RapidRide F Line"
			"aliases":    ["tukwila", "tukwila-sounder", "tukwila-amtrak", "usamr-tuk"]
			"isFeatured": true
			"feedStops": {
				"sound-transit":  "SS02"
				"amtrak":         "TUK"
				"kc-metro-rapid": "59881"
			}
		},
		{
			"code":       "USBVU-DT"
			"name":       "Bellevue Downtown"
			"city":       "Bellevue, WA"
			"subtitle":   "Link 2 Line · RapidRide B Line"
			"aliases":    ["bellevue-downtown", "bellevue"]
			"isFeatured": true
			"feedStops": {
				"sound-transit":  "E15"
				"kc-metro-rapid": "68003"
			}
		},
		{
			"code":       "USRDM-DT"
			"name":       "Downtown Redmond"
			"city":       "Redmond, WA"
			"subtitle":   "Link 2 Line Terminus"
			"aliases":    ["downtown-redmond", "redmond"]
			"isFeatured": true
			"feedStops": {
				"sound-transit": "E31"
			}
		},
		{
			"code":       "USSHL-185"
			"name":       "Shoreline North / 185th"
			"city":       "Shoreline, WA"
			"subtitle":   "Link 1 & 2 Lines · Community Transit Swift Blue"
			"aliases":    ["shoreline-north-185th", "shoreline-185"]
			"isFeatured": true
			"feedStops": {
				"sound-transit":           "N17"
				"community-transit-swift": "185i5"
			}
		},
		{
			"code":       "USLYN-LCC"
			"name":       "Lynnwood City Center"
			"city":       "Lynnwood, WA"
			"subtitle":   "Link 1 & 2 Lines · Community Transit Swift Orange"
			"aliases":    ["lynnwood-city-center", "lynnwood"]
			"isFeatured": true
			"feedStops": {
				"sound-transit":           "N23"
				"community-transit-swift": "lccst"
			}
		},
		{
			"code":       "USEDM-EDM"
			"name":       "Edmonds"
			"city":       "Edmonds, WA"
			"subtitle":   "Sounder N Line · WSF Edmonds–Kingston Ferry · Amtrak"
			"aliases":    ["edmonds", "edmonds-ferry", "usamr-edm"]
			"isFeatured": true
			"feedStops": {
				"sound-transit": "SN02"
				"wsf":           "8"
				"amtrak":        "EDM"
			}
		},
		{
			"code":       "USPAE-EVR"
			"name":       "Everett Station"
			"city":       "Everett, WA"
			"subtitle":   "Sounder N Line · Swift Blue BRT · Amtrak"
			"aliases":    ["everett", "everett-station", "usamr-evr"]
			"isFeatured": true
			"feedStops": {
				"sound-transit":           "SN04"
				"community-transit-swift": "evtst"
				"amtrak":                  "EVR"
			}
		},
		{
			"code":       "USTIW-TAC"
			"name":       "Tacoma Dome"
			"city":       "Tacoma, WA"
			"subtitle":   "Sounder S Line · Link T Line · Amtrak Cascades"
			"aliases":    ["tacoma", "tacoma-dome", "usamr-tac"]
			"isFeatured": true
			"feedStops": {
				"sound-transit": "SS07"
				"amtrak":        "TAC"
			}
		},
		{
			"code":       "USFED-FED"
			"name":       "Federal Way Downtown"
			"city":       "Federal Way, WA"
			"subtitle":   "Link 1 Line Southern Terminus"
			"aliases":    ["federal-way"]
			"isFeatured": false
			"feedStops": {
				"sound-transit": "S07"
			}
		},
		{
			"code":       "USBNI-BNI"
			"name":       "Bainbridge Island Ferry"
			"city":       "Bainbridge Island, WA"
			"subtitle":   "Washington State Ferries · Seattle–Bainbridge"
			"aliases":    ["bainbridge-island"]
			"isFeatured": true
			"feedStops": {
				"wsf": "3"
			}
		},
		{
			"code":       "USPWT-BRM"
			"name":       "Bremerton Ferry"
			"city":       "Bremerton, WA"
			"subtitle":   "Washington State Ferries · Seattle–Bremerton"
			"aliases":    ["bremerton"]
			"isFeatured": true
			"feedStops": {
				"wsf": "4"
			}
		},
	]
	"featuredTrips": [
		{
			"origin": "USSEA-WLK"
			"dest":   "USSTC-SEA"
		},
		{
			"origin": "USSEA-WLK"
			"dest":   "USBVU-DT"
		},
		{
			"origin": "USSEA-WLK"
			"dest":   "USRDM-DT"
		},
		{
			"origin": "USSEA-WLK"
			"dest":   "USLYN-LCC"
		},
		{
			"origin": "USSEA-WLK"
			"dest":   "USSEA-SCL"
		},
		{
			"origin": "USSEA-COL"
			"dest":   "USBNI-BNI"
		},
		{
			"origin": "USSEA-SEA"
			"dest":   "USTIW-TAC"
		},
		{
			"origin": "USSEA-SEA"
			"dest":   "USPAE-EVR"
		},
		{
			"origin": "USSEA-WLK"
			"dest":   "USSEA-BLD"
		},
		{
			"origin": "USSHL-185"
			"dest":   "USPAE-EVR"
		},
	]
}
