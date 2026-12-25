package feeds

feeds: "pace-pulse": {
	"id":            "pace-pulse"
	"file":          "pace-pulse.zip"
	"url":           "https://www.pacebus.com/gtfsdownload"
	"name":          "Pace Pulse BRT"
	"mode":          "BRT"
	"region":        "chicago"
	"defaultCity":   "Chicago, IL"
	"defaultLocode": "USCHI"
	"tzOffsetMin":   -360
	"codePrefix":    "PP"
	"railOnly":      true
	"frequentBuses": {
		"enabled": true
	}
	"brtRouteIds": [
		"100",
		"101",
	]
	"brtRouteShortNames": [
		"100",
		"101",
		"Pulse Milwaukee",
		"Pulse Dempster",
	]
	"mergeDirectionalStops": true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Pace Suburban Bus"
	"websiteUrl":            "https://www.pacebus.com/pulse"
	"agencyUrl":             "https://www.pacebus.com/pulse"
	"termsUrl":              "https://www.pacebus.com/developer-tools"
	"licenseName":           "Pace Suburban Bus Open Data Agreement"
	"license": {
		"name": "Pace Suburban Bus Open Data Agreement"
		"url":  "https://www.pacebus.com/developer-tools"
	}
	"attributionText":    "Pulse Milwaukee Line (100) and Pulse Dempster Line (101) BRT schedules provided by Pace Suburban Bus."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by Pace Suburban Bus or RTA. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Pace Suburban Bus"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Pace Pulse Milwaukee Line (Route 100) and Pulse Dempster Line (Route 101) arterial rapid transit corridors, plus frequent Pace bus routes (45+ weekday trips/direction or ≤15 min daytime headways)."
		"excludedSummary":  "Infrequent local suburban buses, peak-only I-90 express buses, and paratransit."
		"excludesLocalBus": false
	}
	"stopMerges": [
		{
			"target": "101w0001"
			"aliases": [
				"101e0001",
			]
			"name": "Dempster-Skokie CTA Station"
		},
		{
			"target": "250e0005"
			"aliases": [
				"250w0635",
			]
			"name": "Des Plaines Metra Station"
		},
	]
	"stopCities": {
		"101n0001": "Rosemont, IL"
		"101w0001": "Skokie, IL"
		"213n0005": "Evanston, IL"
		"220n0071": "Des Plaines, IL"
		"220n0115": "Des Plaines, IL"
		"220s0205": "Niles, IL"
		"220s0477": "Des Plaines, IL"
		"220s0520": "Des Plaines, IL"
		"250e0080": "Park Ridge, IL"
		"250e0105": "Park Ridge, IL"
		"250e0135": "Park Ridge, IL"
		"250e0155": "Niles, IL"
		"250e0235": "Niles, IL"
		"250e0260": "Morton Grove, IL"
		"250e0330": "Morton Grove, IL"
		"250e0475": "Skokie, IL"
		"250e0525": "Skokie, IL"
		"250e0580": "Evanston, IL"
		"250e0005": "Des Plaines, IL"
		"250w0059": "Evanston, IL"
		"250w0115": "Skokie, IL"
		"250w0165": "Skokie, IL"
		"250w0315": "Morton Grove, IL"
		"250w0380": "Morton Grove, IL"
		"250w0412": "Niles, IL"
		"250w0490": "Niles, IL"
		"250w0510": "Park Ridge, IL"
		"250w0540": "Park Ridge, IL"
		"250w0565": "Park Ridge, IL"
		"270n0110": "Niles, IL"
		"270n0135": "Niles, IL"
		"270n0160": "Niles, IL"
		"270n0205": "Niles, IL"
		"270n0237": "Niles, IL"
		"270s0176": "Niles, IL"
		"270s0205": "Niles, IL"
		"270s0250": "Niles, IL"
		"270s0275": "Niles, IL"
		"270s0295": "Niles, IL"
	}
}
