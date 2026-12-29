package regions

regions: "dc-baltimore": {
	crosswalks: [
		{
			code:       "USWAS-WAS"
			name:       "Washington Union Station"
			shortName:  "DC UNION"
			city:       "Washington, DC"
			subtitle:   "Amtrak NEC, WMATA Red Line, MARC & VRE"
			aliases:    ["washington-union", "dc-union", "washington-dc", "was"]
			isFeatured: true
			feedStops: {
				amtrak:       "WAS"
				"wmata-rail": "STN_B03"
				marc:         "11958"
				vre:          "00000000000000000000000000000001"
			}
		},
		{
			code:       "USWAS-LNF"
			name:       "L'Enfant Plaza"
			shortName:  "L'ENFANT PLZ"
			city:       "Washington, DC"
			subtitle:   "WMATA Blue/Orange/Silver/Green/Yellow & VRE"
			aliases:    ["lenfant-plaza"]
			isFeatured: true
			feedStops: {
				"wmata-rail": "STN_D03_F03"
				vre:          "00000000000000000000000000000002"
			}
		},
		{
			code:       "USALX-ALX"
			name:       "Alexandria / King St"
			shortName:  "ALEXANDRIA"
			city:       "Alexandria, VA"
			subtitle:   "WMATA Blue/Yellow, VRE & Amtrak"
			aliases:    ["alexandria-va"]
			isFeatured: true
			feedStops: {
				amtrak:       "ALX"
				"wmata-rail": "STN_C13"
				vre:          "00000000000000000000000000000004"
			}
		},
		{
			code:     "USNCR-NCR"
			name:     "New Carrollton"
			city:     "New Carrollton, MD"
			subtitle: "WMATA Orange, MARC Penn & Amtrak"
			aliases:  ["new-carrollton"]
			feedStops: {
				amtrak:       "NCR"
				"wmata-rail": "STN_D13"
				marc:         "11988"
			}
		},
		{
			code:     "USSVG-SVS"
			name:     "Silver Spring"
			city:     "Silver Spring, MD"
			subtitle: "WMATA Red & MARC Brunswick Line"
			aliases:  ["silver-spring"]
			feedStops: {
				"wmata-rail": "STN_B08"
				marc:         "11959"
			}
		},
		{
			code:     "USRKV-RKV"
			name:     "Rockville"
			city:     "Rockville, MD"
			subtitle: "WMATA Red, MARC & Amtrak"
			aliases:  ["rockville"]
			feedStops: {
				amtrak:       "RKV"
				"wmata-rail": "STN_A14"
				marc:         "11962"
			}
		},
		{
			code:     "USGRB-GRB"
			name:     "Greenbelt"
			city:     "Greenbelt, MD"
			subtitle: "WMATA Green & MARC Camden Line"
			aliases:  ["greenbelt"]
			feedStops: {
				"wmata-rail": "STN_E10"
				marc:         "12019"
			}
		},
		{
			code:     "USCPK-CPK"
			name:     "College Park-U of Md"
			city:     "College Park, MD"
			subtitle: "WMATA Green & MARC Camden Line"
			aliases:  ["college-park"]
			feedStops: {
				"wmata-rail": "STN_E09"
				marc:         "12018"
			}
		},
		{
			code:       "USBAL-BAL"
			name:       "Baltimore Penn Station"
			shortName:  "BALTIMORE PENN"
			city:       "Baltimore, MD"
			subtitle:   "Amtrak NEC, MARC Penn & Light Rail"
			aliases:    ["baltimore-penn"]
			isFeatured: true
			feedStops: {
				amtrak:     "BAL"
				marc:       "12002"
				"mdot-lrt": "s7034"
			}
		},
		{
			code:     "USBWI-BWI"
			name:     "BWI Rail Station"
			city:     "BWI Airport, MD"
			subtitle: "Amtrak NEC & MARC Penn Line"
			aliases:  ["bwi-rail"]
			feedStops: {
				amtrak: "BWI"
				marc:   "11984"
			}
		},
		{
			code:       "USBAL-CAM"
			name:       "Camden Station"
			shortName:  "CAMDEN YARDS"
			city:       "Baltimore, MD"
			subtitle:   "MARC Camden Line & Light Rail"
			aliases:    ["camden-station"]
			isFeatured: true
			feedStops: {
				marc:       "12006"
				"mdot-lrt": "s7013"
			}
		},
		{
			code:     "USBAL-LEX"
			name:     "Lexington Market"
			city:     "Baltimore, MD"
			subtitle: "Baltimore Metro SubwayLink & Light Rail"
			aliases:  ["lexington-market"]
			feedStops: {
				"mdot-metro": "s0011"
				"mdot-lrt":   "s7016"
			}
		},
		{
			code:     "USBAL-STC"
			name:     "State Center / Cultural Center"
			city:     "Baltimore, MD"
			subtitle: "Baltimore Metro SubwayLink & Light Rail"
			aliases:  ["state-center-baltimore"]
			feedStops: {
				"mdot-metro": "s0010"
				"mdot-lrt":   "s7018"
			}
		},
	]
	stationOverrides: {
		"mdot-lrt": {
			s7003: {
				name:     "BWI Airport Light Rail"
				subtitle: "MDOT Light RailLink"
			}
		}
		"mdot-metro": {
			s0001: {
				name:     "Owings Mills Metro"
				subtitle: "Baltimore Metro SubwayLink"
			}
		}
		"wmata-rail": {
			STN_A01_C01: {
				name:       "Metro Center"
				shortName:  "METRO CTR"
				subtitle:   "WMATA Red, Blue, Orange & Silver Lines"
				isFeatured: true
			}
			STN_B01_F01: {
				name:       "Gallery Place"
				shortName:  "GALLERY PL"
				subtitle:   "WMATA Red, Green & Yellow Lines"
				isFeatured: true
			}
			STN_C10: {
				name:       "Reagan National Airport (DCA)"
				shortName:  "DCA AIRPORT"
				subtitle:   "WMATA Blue & Yellow Lines"
				isFeatured: true
			}
			STN_N10: {
				name:       "Dulles International Airport (IAD)"
				shortName:  "DULLES IAD"
				subtitle:   "WMATA Silver Line"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: "USWAS-WAS", dest: {feed: "wmata-rail", stop: "STN_A01_C01"}},
		{origin: {feed: "wmata-rail", stop: "STN_A01_C01"}, dest: {feed: "wmata-rail", stop: "STN_C10"}},
		{origin: {feed: "wmata-rail", stop: "STN_A01_C01"}, dest: {feed: "wmata-rail", stop: "STN_N10"}},
		{origin: "USWAS-WAS", dest: "USBAL-BAL"},
		{origin: "USWAS-WAS", dest: "USALX-ALX"},
		{origin: "USBAL-BAL", dest: "USBWI-BWI"},
		{origin: "USBAL-CAM", dest: {feed: "mdot-lrt", stop: "s7003"}},
		{origin: {feed: "mdot-metro", stop: "s0001"}, dest: "USBAL-LEX"},
	]
}
