package regions

regions: "boston": {
	"region": "boston"
	"crosswalks": [
		{
			"code":      "USBOS-BOS"
			"name":      "Boston South Station"
			"shortName": "SOUTH STA"
			"city":      "Boston, MA"
			"subtitle":  "Amtrak NEC, MBTA Red Line, Silver Line & Commuter Rail"
			"aliases": [
				"boston-south",
				"bos",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "BOS"
				"mbta":   "place-sstat"
			}
		},
		{
			"code":      "USBOS-BON"
			"name":      "Boston North Station"
			"shortName": "NORTH STA"
			"city":      "Boston, MA"
			"subtitle":  "MBTA Orange/Green Line, Commuter Rail & Downeaster"
			"aliases": [
				"boston-north",
				"north-station-boston",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "BON"
				"mbta": [
					"place-north",
					"Boat-Lovejoy",
				]
			}
		},
		{
			"code":      "USBOS-BBY"
			"name":      "Back Bay"
			"shortName": "BACK BAY"
			"city":      "Boston, MA"
			"subtitle":  "Amtrak NEC, MBTA Orange Line & Commuter Rail"
			"aliases": [
				"back-bay",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "BBY"
				"mbta":   "place-bbsta"
			}
		},
		{
			"code":      "USBOS-PKT"
			"name":      "Park Street"
			"shortName": "PARK ST"
			"city":      "Boston, MA"
			"subtitle":  "MBTA Red & Green Lines"
			"aliases": [
				"park-street-boston",
			]
			"isFeatured": true
			"feedStops": {
				"mbta": "place-pktrm"
			}
		},
		{
			"code":      "USBOS-DWN"
			"name":      "Downtown Crossing"
			"shortName": "DOWNTOWN XING"
			"city":      "Boston, MA"
			"subtitle":  "MBTA Red, Orange & Silver Lines"
			"aliases": [
				"downtown-crossing",
			]
			"isFeatured": true
			"feedStops": {
				"mbta": "place-dwnxg"
			}
		},
		{
			"code":      "USBOS-LOG"
			"name":      "Logan Airport / MBTA Airport"
			"shortName": "AIRPORT"
			"city":      "Boston, MA"
			"subtitle":  "MBTA Blue Line"
			"aliases": [
				"boston-airport",
				"logan-airport",
			]
			"isFeatured": true
			"feedStops": {
				"mbta": "place-aport"
			}
		},
		{
			"code":     "USBOS-KEN"
			"name":     "Kenmore"
			"city":     "Boston, MA"
			"subtitle": "MBTA Green Line B/C/D Hub"
			"aliases": [
				"kenmore",
			]
			"feedStops": {
				"mbta": "place-kencl"
			}
		},
		{
			"code":     "USBOS-LWF"
			"name":     "Long Wharf Ferry Terminal"
			"city":     "Boston, MA"
			"subtitle": "MBTA Harbor Ferries"
			"aliases": [
				"long-wharf",
			]
			"feedStops": {
				"mbta": "Boat-Long"
			}
		},
		{
			"code":     "USBOS-RTE"
			"name":     "Route 128"
			"city":     "Boston, MA"
			"subtitle": "Amtrak NEC & MBTA Providence Line"
			"aliases": [
				"route-128",
			]
			"feedStops": {
				"amtrak": "RTE"
				"mbta":   "place-NEC-2173"
			}
		},
		{
			"code":      "USCAM-HAR"
			"name":      "Harvard"
			"shortName": "HARVARD"
			"city":      "Cambridge, MA"
			"subtitle":  "MBTA Red Line"
			"aliases": [
				"harvard-square",
			]
			"isFeatured": true
			"feedStops": {
				"mbta": "place-harsq"
			}
		},
		{
			"code":     "USCAM-MIT"
			"name":     "Kendall/MIT"
			"city":     "Cambridge, MA"
			"subtitle": "MBTA Red Line"
			"aliases": [
				"kendall-mit",
			]
			"feedStops": {
				"mbta": "place-knncl"
			}
		},
		{
			"code":      "USPVD-PVD"
			"name":      "Providence"
			"shortName": "PROVIDENCE"
			"city":      "Providence, RI"
			"subtitle":  "Amtrak NEC & MBTA Providence Line"
			"aliases": [
				"providence",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "PVD"
				"mbta":   "place-NEC-1851"
			}
		},
		{
			"code":     "USWOR-WOR"
			"name":     "Worcester Union Station"
			"city":     "Worcester, MA"
			"subtitle": "MBTA Framingham/Worcester Line & Amtrak"
			"aliases": [
				"worcester",
			]
			"feedStops": {
				"amtrak": "WOR"
				"mbta":   "place-WML-0442"
			}
		},
		{
			"code":     "USHGM-HNG"
			"name":     "Hingham Shipyard Ferry"
			"city":     "Hingham, MA"
			"subtitle": "MBTA Hingham Ferry"
			"aliases": [
				"hingham-ferry",
			]
			"feedStops": {
				"mbta": "Boat-Hingham"
			}
		},
	]
	"featuredTrips": [
		{
			"origin": "USBOS-BOS"
			"dest":   "USCAM-HAR"
		},
		{
			"origin": "USBOS-BOS"
			"dest":   "USBOS-LOG"
		},
		{
			"origin": "USBOS-BON"
			"dest":   "USBOS-BBY"
		},
		{
			"origin": "USBOS-PKT"
			"dest":   "USBOS-KEN"
		},
		{
			"origin": "USBOS-DWN"
			"dest":   "USCAM-MIT"
		},
		{
			"origin": "USBOS-BOS"
			"dest":   "USPVD-PVD"
		},
		{
			"origin": "USBOS-BOS"
			"dest":   "USWOR-WOR"
		},
		{
			"origin": "USBOS-LWF"
			"dest":   "USHGM-HNG"
		},
	]
}
