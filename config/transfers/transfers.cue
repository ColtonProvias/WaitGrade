package transfers

import "waitgrade.org/waitgrade/config/schema"

transfers: [...schema.#TransferOverride]
transfers: [
	{
		fromFeed:   "lirr"
		fromStopId: "349"
		toFeed:     "mnr"
		toStopId:   "1"
		walkMin:    9
		kind:       "same-complex"
		label:      "Grand Central Madison escalators"
	},
	{
		fromFeed:   "lirr"
		fromStopId: "349"
		toFeed:     "mta-subway"
		toStopId:   "631"
		walkMin:    9
		kind:       "same-complex"
		label:      "Grand Central Madison concourse"
	},
	{
		fromFeed:   "mnr"
		fromStopId: "1"
		toFeed:     "amtrak"
		toStopId:   "NYP"
		walkMin:    24
		kind:       "street-walk"
		label:      "Midtown walk (Grand Central ↔ Penn Station)"
	},
	{
		fromFeed:   "mnr"
		fromStopId: "1"
		toFeed:     "njt-rail"
		toStopId:   "105"
		walkMin:    24
		kind:       "street-walk"
		label:      "Midtown walk (Grand Central ↔ Penn Station)"
	},
	{
		fromFeed:   "amtrak"
		fromStopId: "CHI"
		toFeed:     "metra"
		toStopId:   "OTC"
		walkMin:    10
		kind:       "street-walk"
		label:      "West Loop walk (Union Station ↔ Ogilvie)"
	},
	{
		fromFeed:   "metra"
		fromStopId: "CUS"
		toFeed:     "metra"
		toStopId:   "OTC"
		walkMin:    10
		kind:       "street-walk"
		label:      "West Loop walk (Union Station ↔ Ogilvie)"
	},
	{
		fromFeed:   "caltrain"
		fromStopId: "san_francisco"
		toFeed:     "bart"
		toStopId:   "MONT"
		walkMin:    22
		kind:       "street-walk"
		label:      "SoMa walk (4th & King ↔ Montgomery St)"
	},
	{
		fromFeed:   "caltrain"
		fromStopId: "san_francisco"
		toFeed:     "bart"
		toStopId:   "POWL"
		walkMin:    26
		kind:       "street-walk"
		label:      "SoMa walk (4th & King ↔ Powell St)"
	},
	{
		fromFeed:   "si-ferry"
		fromStopId: "whitehall"
		toFeed:     "nyc-ferry"
		toStopId:   "87"
		walkMin:    8
		kind:       "street-walk"
		label:      "Lower Manhattan waterfront walk (Whitehall ↔ Pier 11)"
	},
	{
		fromFeed:   "nyc-ferry"
		fromStopId: "87"
		toFeed:     "mta-subway"
		toStopId:   "230"
		walkMin:    5
		kind:       "street-walk"
		label:      "Wall St walk (Pier 11 ↔ Wall St 2/3)"
	},
	{
		fromFeed:   "nyc-ferry"
		fromStopId: "136"
		toFeed:     "path"
		toStopId:   "26734"
		walkMin:    6
		kind:       "street-walk"
		label:      "Battery Park City walk (Brookfield Place ↔ WTC)"
	},
	{
		fromFeed:   "nyc-ferry"
		fromStopId: "138"
		toFeed:     "mta-subway"
		toStopId:   "726"
		walkMin:    7
		kind:       "street-walk"
		label:      "West Side walk (Pier 79 / W 39th ↔ 34 St–Hudson Yards)"
	},
	{
		fromFeed:   "rioc-tram"
		fromStopId: "2436149"
		toFeed:     "mta-subway"
		toStopId:   "629"
		walkMin:    5
		kind:       "street-walk"
		label:      "Midtown East walk (Tramway Plaza ↔ Lexington Ave/59 St)"
	},
	{
		fromFeed:   "sf-bay-ferry"
		fromStopId: "7201"
		toFeed:     "bart"
		toStopId:   "EMBR"
		walkMin:    6
		kind:       "street-walk"
		label:      "Embarcadero promenade (Ferry Building ↔ Embarcadero BART)"
	},
	{
		fromFeed:   "sf-bay-ferry"
		fromStopId: "7201"
		toFeed:     "muni"
		toStopId:   "7217"
		walkMin:    6
		kind:       "street-walk"
		label:      "Embarcadero promenade (Ferry Building ↔ Embarcadero Muni)"
	},
	{
		fromFeed:   "gg-ferry"
		fromStopId: "LFT"
		toFeed:     "smart"
		toStopId:   "3478108"
		walkMin:    5
		kind:       "street-walk"
		label:      "Sir Francis Drake pedestrian bridge (Ferry ↔ SMART Larkspur)"
	},
	{
		fromFeed:   "ac-transit-brt"
		fromStopId: "6181"
		toFeed:     "bart"
		toStopId:   "FTVL"
		walkMin:    3
		kind:       "street-walk"
		label:      "International Blvd walk (Fruitvale Tempo ↔ Fruitvale BART)"
	},
	{
		fromFeed:   "mbta"
		fromStopId: "place-sstat"
		toFeed:     "mbta"
		toStopId:   "Boat-Long"
		walkMin:    9
		kind:       "street-walk"
		label:      "Boston Harborwalk (South Station ↔ Long Wharf)"
	},
	{
		fromFeed:   "patco"
		fromStopId: "14"
		toFeed:     "septa-metro"
		toStopId:   "32140"
		walkMin:    3
		kind:       "same-complex"
		label:      "Center City underground concourse (15-16th & Locust ↔ Walnut-Locust)"
	},
	{
		fromFeed:      "sound-transit"
		fromStopId:    "SS01"
		toFeed:        "sound-transit"
		toStopId:      "C09"
		walkMin:       3
		kind:          "same-complex"
		label:         "King Street Station ↔ Int'l District / Chinatown Link"
		bidirectional: true
	},
	{
		fromFeed:      "sound-transit"
		fromStopId:    "SS07"
		toFeed:        "sound-transit"
		toStopId:      "T01"
		walkMin:       2
		kind:          "same-complex"
		label:         "Tacoma Dome Sounder ↔ T Line Link"
		bidirectional: true
	},
	{
		fromFeed:      "wsf"
		fromStopId:    "7"
		toFeed:        "kc-metro-rapid"
		toStopId:      "481"
		walkMin:       6
		kind:          "street-walk"
		label:         "Colman Dock WSF Terminal ↔ 3rd Ave & Columbia St RapidRide"
		bidirectional: true
	},
	{
		fromFeed:      "sound-transit"
		fromStopId:    "C03"
		toFeed:        "kc-metro-rapid"
		toStopId:      "26680"
		walkMin:       2
		kind:          "street-walk"
		label:         "Westlake Link Station ↔ South Lake Union Streetcar Hub"
		bidirectional: true
	},
	{
		fromFeed:      "sound-transit"
		fromStopId:    "C07"
		toFeed:        "wsf"
		toStopId:      "7"
		walkMin:       7
		kind:          "street-walk"
		label:         "Pioneer Square Link Station ↔ Colman Dock WSF Terminal"
		bidirectional: true
	},
	{
		fromFeed:      "stm"
		fromStopId:    "STATION_M252"
		toFeed:        "exo-trains"
		toStopId:      "MTL3A"
		walkMin:       6
		kind:          "same-complex"
		label:         "Bonaventure / Gare Centrale ↔ Gare Lucien-L'Allier (RÉSO underground)"
		bidirectional: true
	},
	{
		fromFeed:      "caltrain"
		fromStopId:    "sunnyvale"
		toFeed:        "vta"
		toStopId:      "864"
		walkMin:       2
		kind:          "same-complex"
		label:         "Walk across Evelyn Ave between Sunnyvale Caltrain & Sunnyvale Transit Center"
		bidirectional: true
	},
]
