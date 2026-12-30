package config

targetDate: "2026-12-09"

regionMeta: {
	"nyc":          {label: "NYC Metro", country: "US", order: 1}
	"bay-area":     {label: "Bay Area", country: "US", order: 2}
	"chicago":      {label: "Chicago", country: "US", order: 3}
	"boston":       {label: "Boston", country: "US", order: 4}
	"dc-baltimore": {label: "DC–Baltimore", country: "US", order: 5}
	"philadelphia": {label: "Philadelphia", country: "US", order: 6}
	"los-angeles":  {label: "Los Angeles", country: "US", order: 7}
	"toronto":      {label: "Toronto", country: "CA", order: 8}
	"seattle":      {label: "Seattle", country: "US", order: 9}
	"montreal":     {label: "Montreal", country: "CA", order: 10}
	"national":     {label: "US National", country: "US", order: 11}
	"japan":        {label: "Japan", country: "JP", order: 12}
	"switzerland":  {label: "Switzerland", country: "CH", order: 13}
	"france":       {label: "France", country: "FR", order: 14}
	"germany":      {label: "Germany", country: "DE", order: 15}
	"portland":     {label: "Portland", country: "US", order: 16}
	"denver":       {label: "Denver", country: "US", order: 17}
	"minneapolis":  {label: "Minneapolis–Saint Paul", country: "US", order: 18}
	"atlanta":      {label: "Atlanta", country: "US", order: 19}
	"san-diego":    {label: "San Diego", country: "US", order: 20}
	"vancouver":    {label: "Vancouver", country: "CA", order: 21}
	"ottawa":       {label: "Ottawa", country: "CA", order: 22}
}

cityRollupRules: {
	US: {
		"Brooklyn, NY":      "New York, NY"
		"Manhattan, NY":     "New York, NY"
		"Queens, NY":        "New York, NY"
		"The Bronx, NY":     "New York, NY"
		"Staten Island, NY": "New York, NY"
	}
	CH: {
		"Zürich, Switzerland": "Zurich, Switzerland"
		"Genève, Switzerland": "Geneva, Switzerland"
		"Luzern, Switzerland": "Lucerne, Switzerland"
	}
	DE: {
		"Frankfurt am Main, Germany": "Frankfurt, Germany"
		"München, Germany":           "Munich, Germany"
		"Köln, Germany":              "Cologne, Germany"
		"Hannover, Germany":          "Hanover, Germany"
	}
	JP: {
		"Shinagawa-ku, Japan": "Tokyo, Japan"
		"Setagaya, Japan":     "Tokyo, Japan"
	}
}

countryFallbackCities: [
	"United States",
	"Canada",
	"Japan",
	"Switzerland",
	"France",
	"Germany",
]
