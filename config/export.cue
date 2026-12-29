package config

import (
	"list"
	"waitgrade.org/waitgrade/config/schema"
)

let _targetDate = targetDate
let _regionMeta = regionMeta
let _cityRollupRules = cityRollupRules
let _countryFallbackCities = countryFallbackCities

_agencyList: list.Sort([for _, a in allAgencies {a}], {
	x:    schema.#AgencyConfig
	y:    schema.#AgencyConfig
	less: x.id < y.id
})

_feedList: list.Sort([for k, f in allFeeds {
	id:   k
	file: "\(k).zip"
	for fk, fv in f {
		(fk): fv
	}
}], {
	x:    {id: string, ...}
	y:    {id: string, ...}
	less: x.id < y.id
})

_regionList: list.Sort([for k, r in allRegions {r & {region: k}}], {
	x:    schema.#RegionConfig
	y:    schema.#RegionConfig
	less: x.region < y.region
})

_transfers: allTransfers

exportedConfig: {
	targetDate:            _targetDate
	regionMeta:            _regionMeta
	cityRollupRules:       _cityRollupRules
	countryFallbackCities: _countryFallbackCities
	agencies:              _agencyList
	feeds:                 _feedList
	regions:               _regionList
	transfers:             _transfers
}
