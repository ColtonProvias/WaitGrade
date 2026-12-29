package schema

#ModeCode: "HSR" | "RAIL" | "METRO" | "LRT" | "BRT" | "BUS" | "FERRY"

#RegionId: string & =~"^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$"

#CountryCode: string & =~"^[A-Z]{2}$"

#StationCode: string & =~"^[A-Z0-9]{5}-[A-Z0-9]{2,12}$"

#Locode: string & =~"^[A-Z0-9]{5}$"

#IsoDate: string & =~"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"

#HexColor: string & =~"^#[0-9A-Fa-f]{6}$"

#StopSelector: string & !="" & !~"^name:[[:space:]]*$"

#StopMerge: close({
	target:  string & !=""
	aliases: [string & !="", ...(string & !="")]
	name?:   string & !=""
})

#ServiceClass: "urban" | "regional" | "intercity" | "long-distance"

#BrandingKeyMode: "routeId" | "routeIdLower" | "shortNameLower" | "longNameLower"

#RouteBrandingMatch: close({
	routeIds?:         [...(string & !="")]
	routeShortNames?:  [...(string & !="")]
	longNameContains?: string & !=""
})

#RouteBrandingRule: close({
	match:      #RouteBrandingMatch
	key?:       string & !=""
	shortName?: string & !=""
	longName?:  string
	color?:     #HexColor
	textColor?: #HexColor
})

#FeedBrandingConfig: close({
	keyMode?:                #BrandingKeyMode
	collapseKey?:            string & !=""
	defaultShortName?:       string & !=""
	defaultLongName?:        string & !=""
	preferLongName?:         bool
	shortNameSuffix?:        string & !=""
	stripShortNameSuffixes?: [...(string & !="")]
	stripLongNameSuffixes?:  [...(string & !="")]
	titleCaseLongName?:      bool
	defaultColor?:           #HexColor
	defaultTextColor?:       #HexColor
	shortNameOrder?:         [...(string & !="")]
	rules?:                  [...#RouteBrandingRule]
})

#RouteTier: close({
	slug:        string & !=""
	name:        string & !=""
	tagline:     string & !=""
	routeIds:    [string & !="", ...(string & !="")]
	routeNames?: [...(string & !="")]
})

#FeedAuthConfig: close({
	envVar:      string & =~"^[A-Z][A-Z0-9_]*$"
	header?:     string & !=""
	queryParam?: string & !=""
	prefix?:     string
})

#RegionMeta: close({
	label:   string & !=""
	country: #CountryCode
	order:   int & >=0
})

#CoverageSummary: close({
	includedSummary:  string & !=""
	excludedSummary:  string & !=""
	excludesLocalBus: bool | *true
})

#FrequentBusConfig: close({
	enabled:                   bool | *false
	minWeekdayTripsPerDir:     int & >=1 | *45
	maxDaytimeHeadwayMin:      number & >0 | *15
	daytimeStartMin:           int & >=0 & <1440 | *420
	daytimeEndMin:             int & >0 & <=1440 | *1140
	oppositeSidePairMaxMeters: number & >0 & <=150 | *75
})

#FeedLicense: close({
	name:  string & !=""
	url:   string & =~"^https?://"
	spdx?: string & !=""
})

#RedistributionPolicy: "derived_only" | "open"

#AgencyConfig: close({
	id:                  string & =~"^[a-z0-9-]+$"
	name:                string & !=""
	region:              #RegionId
	websiteUrl:          string & =~"^https?://"
	agencyUrl:           string & =~"^https?://"
	publicCommentUrl?:   string & =~"^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^[:space:]]*)?$"
	publicCommentLabel?: string & !=""
	riderAdvocacyUrl?:   string & =~"^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^[:space:]]*)?$"
	riderAdvocacyLabel?: string & !=""
})

#FeedConfig: close({
	id:                      string & =~"^[a-z0-9-]+$"
	agency:                  string & =~"^[a-z0-9-]+$"
	file:                    string & =~"\\.zip$"
	url?:                    string & =~"^https?://"
	redistributionPolicy:    #RedistributionPolicy | *"derived_only"
	name:                    string & !=""
	mode:                    #ModeCode
	region:                  #RegionId
	defaultCity:             string & !=""
	defaultLocode:           #Locode
	tzOffsetMin:             int & >=-720 & <=840
	codePrefix?:             string
	railOnly:                bool | *true
	frequentBuses?:          #FrequentBusConfig
	excludeRouteTypes?:      [...(string & !="")]
	includeRouteIds?:        [...(string & !="")]
	includeRouteShortNames?: [...(string & !="")]
	brtRouteIds?:            [...(string & !="")]
	brtRouteIdPrefixes?:     [...(string & !="")]
	brtRouteShortNames?:     [...(string & !="")]
	auth?:                   #FeedAuthConfig
	mergeTransfers?:         bool
	mergeDirectionalStops?:  bool
	stopMerges?:             [...#StopMerge]
	autoIndexRail:           bool | *true
	defaultAllowTransfers:   bool
	isMultiTimezone?:        bool
	defaultServiceClass?:    #ServiceClass
	transferClass?:          #TransferClass
	minGuaranteedConnMin?:   int & >=0 & <=180
	directionalSlashTokens?: [...(string & !="")]
	stripNameSuffixes?:      [...(string & !="")]
	branding?:               #FeedBrandingConfig
	websiteUrl?:             string & =~"^https?://"
	termsUrl:                string & =~"^https?://"
	licenseName:             string & !=""
	license:                 #FeedLicense
	attribution?:            string & !=""
	attributionText:         string & !=""
	requiredDisclaimer?:     string & !=""
	hostProvider?:           string & !=""
	feedKind:                "gtfs-static-regular" | "gtfs-static-supplemented"
	coverage:                #CoverageSummary
	routeTiers?:             [...#RouteTier]
	stopCities?:             {[#StopSelector]: string & !=""}
	stopLocodes?:            {[string]: #Locode}
})

#TransferClass: "open-turn-up-and-go" | "gated-cross-agency" | "reserved-intercity"

#TransferKind: "in-station" | "same-complex" | "street-walk"

#TransferOverride: close({
	fromFeed:       string & =~"^[a-z0-9-]+$"
	fromStopId:     string & !=""
	toFeed:         string & =~"^[a-z0-9-]+$"
	toStopId:       string & !=""
	walkMin:        int & >=0 & <=30
	kind:           #TransferKind
	label?:         string & !=""
	bidirectional?: bool
	blocked?:       bool
	transferType?:  0 | 1 | 2 | 3
	guaranteed?:    bool
})

#StationOverride: close({
	name?:       string & !=""
	shortName?:  string
	subtitle?:   string
	isFeatured?: bool
})

#TripEndpoint: #StationCode | close({
	feed: string & !=""
	stop: #StopSelector
})

#ComparisonPair: [#TripEndpoint, #TripEndpoint]

#CrosswalkStation: close({
	code:        #StationCode
	name:        string & !=""
	shortName?:  string
	city?:       string & !=""
	subtitle?:   string
	region?:     #RegionId
	aliases?:    [...(string & !="")]
	isFeatured?: bool
	feedStops:   {[string]: #StopSelector | [#StopSelector, ...#StopSelector]}
})

#FeaturedTrip: close({
	origin:       #TripEndpoint
	dest:         #TripEndpoint
	comparisons?: [...#ComparisonPair]
})

#RegionConfig: close({
	region:            #RegionId
	crosswalks:        [...#CrosswalkStation]
	stationOverrides?: {[string]: {[#StopSelector]: #StationOverride}}
	featuredTrips:     [...#FeaturedTrip]
})

#PiecewiseDepSpec: close({
	startHm?:     [int & >=0 & <=28, int & >=0 & <=59]
	endHm?:       [int & >=0 & <=28, int & >=0 & <=59]
	blocks?:      [...[int & >0, number & >0]]
	explicitMin?: [...(number & >=0)]
})

#CuratedDestinationSpec: close({
	destCode?:    #StationCode
	destSlug:     string & !=""
	destName:     string & !=""
	distanceKm:   number & >0
	tFastMin:     number & >0
	mode:         #ModeCode
	operator:     string & !=""
	operatorSlug: string & !=""
	routeLabel:   string & !=""
	note?:        string
	isPartWeek?:  bool
	wdDeps:       #PiecewiseDepSpec
	wkDeps:       #PiecewiseDepSpec
	dirWdDeps?:   #PiecewiseDepSpec
})

#CuratedStationTripRef: close({
	destCode:     #StationCode
	destName:     string & !=""
	distanceKm:   number & >0
	tFastMin:     number & >0
	mode:         #ModeCode
	operator:     string & !=""
	operatorSlug: string & !=""
	routeLabel:   string & !=""
	note?:        string
})

#ServiceSummaryRef: close({
	slug: string & !=""
	name: string & !=""
	mode: #ModeCode
})

#StationServiceBranch: close({
	directionLabel: string & !=""
	destSlugs:      [...(string & !="")]
	position?:      "before" | "after"
})

#StationServiceLine: close({
	id:           string & !=""
	operatorSlug: string & !=""
	operator:     string & !=""
	mode:         #ModeCode
	shortName:    string & !=""
	longName?:    string
	color:        #HexColor
	textColor?:   #HexColor
	wdTrips:      int & >=0
	branches:     [...#StationServiceBranch]
})

#CuratedStationConfig: close({
	code:          #StationCode
	name:          string & !=""
	shortName?:    string
	city:          string & !=""
	subtitle?:     string
	region:        #RegionId
	aliases?:      [...(string & !="")]
	isFeatured:    bool
	weekdayTrips:  int & >=0
	sampleDates:   {[string]: string & !=""}
	services:      [...#ServiceSummaryRef]
	serviceLines?: [...#StationServiceLine]
	destinations:  [...#CuratedDestinationSpec]
	tripRefs?:     [...#CuratedStationTripRef]
})

#CuratedTripTierSpec: close({
	slug:    string & !=""
	name:    string & !=""
	tagline: string & !=""
	durMin:  number & >0
	wdDeps:  #PiecewiseDepSpec
	wkDeps:  #PiecewiseDepSpec
})

#CuratedTripConfig: close({
	originCode:     #StationCode
	destCode:       #StationCode
	distanceKm:     number & >0
	distanceSource: string & !=""
	operators:      [string & !="", ...(string & !="")]
	modes:          [#ModeCode, ...#ModeCode]
	region:         #RegionId
	dates: close({
		weekday:  #IsoDate
		saturday: #IsoDate
		sunday:   #IsoDate
	})
	source:       string & !=""
	tiers:        [#CuratedTripTierSpec, ...#CuratedTripTierSpec]
	comparisons?: [...#ComparisonPair]
})

#CuratedConfig: close({
	id:               string & =~"^[a-z0-9-]+$"
	datasetName:      string & !=""
	agencyName:       string & !=""
	operatorGroup?:   string & !=""
	websiteUrl?:      string & =~"^https?://"
	sourceKind:       "curated-estimate"
	timetableEdition: string & !=""
	sourceUrl:        string & =~"^https?://"
	scopeNote:        string & !=""
	disclaimer:       string & !=""
	coverage:         #CoverageSummary
	region:           #RegionId
	stations?:        [...#CuratedStationConfig]
	trips?:           [...#CuratedTripConfig]
})
