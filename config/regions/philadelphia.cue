package regions

regions: "philadelphia": {
	"region": "philadelphia"
	"crosswalks": [
		{
			"code":      "USPHL-PHL"
			"name":      "Philadelphia 30th St"
			"shortName": "30TH ST STA"
			"city":      "Philadelphia, PA"
			"subtitle":  "Amtrak NEC, SEPTA Regional Rail & Metro MFL/Trolleys"
			"aliases": [
				"philadelphia-30th",
				"philly-30th",
				"philly",
				"phl",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak":      "PHL"
				"septa-rail":  "90004"
				"septa-metro": "33035"
			}
		},
		{
			"code":      "USPHL-SUB"
			"name":      "Suburban Station / 15th St City Hall"
			"shortName": "CENTER CITY"
			"city":      "Philadelphia, PA"
			"subtitle":  "SEPTA Regional Rail, Broad St Line, MFL & Trolleys"
			"aliases": [
				"suburban-station",
				"city-hall-philly",
			]
			"isFeatured": true
			"feedStops": {
				"septa-rail":  "90005"
				"septa-metro": "33034"
			}
		},
		{
			"code":      "USPHL-JEF"
			"name":      "Jefferson Station / 8th & Market"
			"shortName": "JEFFERSON"
			"city":      "Philadelphia, PA"
			"subtitle":  "SEPTA Regional Rail, MFL, Broad-Ridge & PATCO"
			"aliases": [
				"jefferson-station",
				"8th-and-market",
			]
			"isFeatured": true
			"feedStops": {
				"septa-rail":  "90006"
				"septa-metro": "32144"
				"patco":       "11"
			}
		},
		{
			"code":      "USPHL-FRK"
			"name":      "Fern Rock Transit Center"
			"shortName": "FERN ROCK"
			"city":      "Philadelphia, PA"
			"subtitle":  "SEPTA Broad Street Line & Regional Rail"
			"aliases": [
				"fern-rock",
			]
			"isFeatured": true
			"feedStops": {
				"septa-rail":  "90407"
				"septa-metro": "20965"
			}
		},
		{
			"code":      "USPHL-AIR"
			"name":      "PHL Airport Terminals C & D"
			"shortName": "PHL AIRPORT"
			"city":      "Philadelphia, PA"
			"subtitle":  "SEPTA Airport Line"
			"aliases": [
				"phl-airport",
			]
			"isFeatured": true
			"feedStops": {
				"septa-rail": "90402"
			}
		},
		{
			"code":      "USUDY-69T"
			"name":      "69th Street Transit Center"
			"shortName": "69TH ST TC"
			"city":      "Upper Darby, PA"
			"subtitle":  "SEPTA Market-Frankford Line, NHSL & Trolleys"
			"aliases": [
				"69th-street",
			]
			"isFeatured": true
			"feedStops": {
				"septa-metro": "31034"
			}
		},
		{
			"code":     "USNOR-NTC"
			"name":     "Norristown Transit Center"
			"city":     "Norristown, PA"
			"subtitle": "SEPTA Regional Rail & Norristown High Speed Line"
			"aliases": [
				"norristown",
			]
			"feedStops": {
				"septa-rail":  "90226"
				"septa-metro": "31038"
			}
		},
		{
			"code":     "USPHL-FTC"
			"name":     "Frankford Transit Center"
			"city":     "Philadelphia, PA"
			"subtitle": "SEPTA Market-Frankford Line"
			"aliases": [
				"frankford-tc",
			]
			"feedStops": {
				"septa-metro": "31033"
			}
		},
		{
			"code":     "USPHL-NRG"
			"name":     "NRG Station"
			"city":     "Philadelphia, PA"
			"subtitle": "SEPTA Broad Street Line"
			"aliases": [
				"nrg-station",
			]
			"feedStops": {
				"septa-metro": "33036"
			}
		},
		{
			"code":     "USPAI-PAO"
			"name":     "Paoli"
			"city":     "Paoli, PA"
			"subtitle": "Amtrak Keystone & SEPTA Paoli/Thorndale"
			"aliases": [
				"paoli",
			]
			"feedStops": {
				"amtrak":     "PAO"
				"septa-rail": "90506"
			}
		},
		{
			"code":     "USILG-WIL"
			"name":     "Wilmington"
			"city":     "Wilmington, DE"
			"subtitle": "Amtrak NEC & SEPTA Wilmington Line"
			"aliases": [
				"wilmington-de",
			]
			"feedStops": {
				"amtrak":     "WIL"
				"septa-rail": "90203"
			}
		},
		{
			"code":     "USCDE-BDW"
			"name":     "Camden Broadway (Walter Rand)"
			"city":     "Camden, NJ"
			"subtitle": "PATCO Speedline"
			"aliases": [
				"camden-broadway",
			]
			"feedStops": {
				"patco": "8"
			}
		},
		{
			"code":      "USLND-LND"
			"name":      "Lindenwold"
			"shortName": "LINDENWOLD"
			"city":      "Lindenwold, NJ"
			"subtitle":  "PATCO Speedline & NJ Transit Atlantic City Line"
			"aliases": [
				"lindenwold",
			]
			"isFeatured": true
			"feedStops": {
				"patco":    "1"
				"njt-rail": "71"
			}
		},
	]
	"featuredTrips": [
		{
			"origin": "USPHL-PHL"
			"dest":   "USPHL-SUB"
		},
		{
			"origin": "USPHL-PHL"
			"dest":   "USPHL-AIR"
		},
		{
			"origin": "USPHL-SUB"
			"dest":   "USPHL-FTC"
		},
		{
			"origin": "USPHL-FRK"
			"dest":   "USPHL-NRG"
		},
		{
			"origin": "USPHL-JEF"
			"dest":   "USLND-LND"
		},
		{
			"origin": "USUDY-69T"
			"dest":   "USNOR-NTC"
		},
		{
			"origin": "USPHL-PHL"
			"dest":   "USPAI-PAO"
		},
		{
			"origin": "USPHL-PHL"
			"dest":   "USILG-WIL"
		},
	]
}
