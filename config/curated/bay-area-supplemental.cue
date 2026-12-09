package curated

curated: "bay-area-supplemental": {
	"id":               "bay-area-supplemental"
	"datasetName":      "Altamont Corridor Express (ACE Rail Supplemental)"
	"sourceKind":       "curated-estimate"
	"timetableEdition": "Curated 4-trip eastbound PM-peak weekday summary at San Jose Diridon"
	"sourceUrl":        "https://acerail.com/schedules/"
	"scopeNote":        "Covers eastbound PM-peak weekday departures from San Jose Diridon toward Fremont/Stockton only (0 weekend trains); not compiled from live GTFS."
	"disclaimer":       "Independent curated timetable summary; not affiliated with or endorsed by San Joaquin Regional Rail Commission (SJRRC) or ACE."
	"region":           "bay-area"
	"supplementalDestinations": [
		{
			"stationCode":  "USSJC-DIR"
			"destSlug":     "fremont-stockton"
			"destName":     "Fremont · Stockton"
			"distanceKm":   117
			"durMin":       132
			"operator":     "ACE Rail"
			"operatorSlug": "ace"
			"mode":         "RAIL"
			"routeLabel":   "ACE Rail (Eastbound)"
			"note":         "4 PM-peak WD trips · 0 WE"
			"isPartWeek":   true
			"wdDeps": {
				"explicitMin": [
					935,
					995,
					1055,
					1115,
				]
			}
			"wkDeps": {
				"explicitMin": []
			}
		}
	]
}
