package regions

regions: "national": {
	"region": "national"
	"crosswalks": [
		{
			"code":     "USPHL-PHL"
			"name":     "Philadelphia 30th St"
			"city":     "Philadelphia, PA"
			"subtitle": "Northeast Corridor"
			"aliases": [
				"philadelphia-30th",
				"philly-30th",
				"philly",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "PHL"
			}
		},
		{
			"code":     "USWAS-WAS"
			"name":     "Washington Union Station"
			"city":     "Washington, DC"
			"subtitle": "Northeast Corridor"
			"aliases": [
				"washington-union",
				"dc-union",
				"washington-dc",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "WAS"
			}
		},
		{
			"code":     "USBOS-BOS"
			"name":     "Boston South Station"
			"city":     "Boston, MA"
			"subtitle": "Northeast Corridor"
			"aliases": [
				"boston-south"
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "BOS"
			}
		},
		{
			"code":     "USSAC-SAC"
			"name":     "Sacramento Valley"
			"city":     "Sacramento, CA"
			"subtitle": "Capitol Corridor"
			"aliases": [
				"sacramento"
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "SAC"
			}
		},
		{
			"code": "USLAX-LAX"
			"name": "Los Angeles Union"
			"city": "Los Angeles, CA"
			"aliases": [
				"los-angeles-union"
			]
			"isFeatured": true
			"feedStops": {
				"amtrak": "LAX"
			}
		},
		{
			"code":     "USSAN-SAN"
			"name":     "San Diego Santa Fe"
			"city":     "San Diego, CA"
			"subtitle": "Pacific Surfliner"
			"aliases": [
				"san-diego"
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
				"milwaukee"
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
				"st-louis"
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
