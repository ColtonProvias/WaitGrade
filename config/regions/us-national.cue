package regions

regions: "national": {
	"region": "national"
	"crosswalks": [
		{
			"code":     "USSAC-SAC"
			"name":     "Sacramento Valley"
			"city":     "Sacramento, CA"
			"subtitle": "Capitol Corridor"
			"aliases": [
				"sacramento",
				"sac",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "SAC"
			}
		},
		{
			"code":     "USSAN-SAN"
			"name":     "San Diego Santa Fe"
			"city":     "San Diego, CA"
			"subtitle": "Pacific Surfliner"
			"aliases": [
				"san-diego",
				"san",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "SAN"
			}
		},
		{
			"code": "USMKE-MKE"
			"name": "Milwaukee Intermodal"
			"city": "Milwaukee, WI"
			"aliases": [
				"milwaukee",
				"mke",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "MKE"
			}
		},
		{
			"code": "USSTL-STL"
			"name": "St. Louis Gateway"
			"city": "St. Louis, MO"
			"aliases": [
				"st-louis",
				"stl",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "STL"
			}
		},
	]
	"featuredTrips": [
		{
			"origin": "USNYC-NYP"
			"dest":   "USPHL-PHL"
		},
		{
			"origin": "USNYC-NYP"
			"dest":   "USWAS-WAS"
		},
		{
			"origin": "USNYC-NYP"
			"dest":   "USBOS-BOS"
		},
		{
			"origin": "USPHL-PHL"
			"dest":   "USNYC-NYP"
		},
		{
			"origin": "USPHL-PHL"
			"dest":   "USWAS-WAS"
		},
		{
			"origin": "USPHL-PHL"
			"dest":   "USBOS-BOS"
		},
		{
			"origin": "USWAS-WAS"
			"dest":   "USPHL-PHL"
		},
		{
			"origin": "USWAS-WAS"
			"dest":   "USNYC-NYP"
		},
		{
			"origin": "USBOS-BOS"
			"dest":   "USNYC-NYP"
		},
		{
			"origin": "USBOS-BOS"
			"dest":   "USPHL-PHL"
		},
		{
			"origin": "USSJC-DIR"
			"dest":   "USSAC-SAC"
		},
		{
			"origin": "USSAC-SAC"
			"dest":   "USSJC-DIR"
		},
		{
			"origin": "USSJC-DIR"
			"dest":   "USLAX-LAX"
		},
		{
			"origin": "USLAX-LAX"
			"dest":   "USSAN-SAN"
		},
		{
			"origin": "USLAX-LAX"
			"dest":   "USSJC-DIR"
		},
		{
			"origin": "USSAN-SAN"
			"dest":   "USLAX-LAX"
		},
		{
			"origin": "USMKE-MKE"
			"dest":   "USCHI-CUS"
		},
		{
			"origin": "USSTL-STL"
			"dest":   "USCHI-CUS"
		},
	]
}
