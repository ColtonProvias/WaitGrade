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
]
