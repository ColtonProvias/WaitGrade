package feeds

feeds: "oc-transpo": {
	agency:               "oc-transpo"
	url:                  "https://oct-gtfs-emasagcnfmcgeham.z01.azurefd.net/public-access/GTFSExport.zip"
	redistributionPolicy: "derived_only"
	name:                 "OC Transpo"
	mode:                 "LRT"
	region:               "ottawa"
	defaultCity:          "Ottawa, ON"
	tzOffsetMin:          -300
	codePrefix:           "OC"
	railOnly:             true
	frequentBuses: {
		enabled:                   true
		maxDaytimeHeadwayMin:      30
		minWeekdayTripsPerDir:     24
		daytimeStartMin:           420
		daytimeEndMin:             1140
		oppositeSidePairMaxMeters: 75
	}
	autoIndexRail:         true
	defaultAllowTransfers: true
	mergeDirectionalStops: true
	websiteUrl:            "https://www.octranspo.com/en/"
	license: {
		name: "Open Government Licence – City of Ottawa"
		url:  "https://open.ottawa.ca/pages/open-data-licence"
	}
	attributionText:    "Schedule data provided by OC Transpo / City of Ottawa."
	requiredDisclaimer: "Contains information licensed under the Open Government Licence – City of Ottawa. WaitGrade is an independent site and is not affiliated with or endorsed by OC Transpo or the City of Ottawa."
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "O-Train Lines 1, 2, and 4 and frequent OC Transpo bus routes (24+ weekday trips/direction or ≤ 30 min daytime headways)."
		excludedSummary:  "Infrequent local buses, peak-only Connexion routes, and Para Transpo."
		excludesLocalBus: false
	}
}
