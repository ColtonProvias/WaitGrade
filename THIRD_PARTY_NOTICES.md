# Third-Party Notices

WaitGrade is dual-licensed (see [LICENSE](LICENSE)):

- Software source code (`src/`, `scripts/`, `tests/`, `config/`, `crates/`,
  `tools/`): MIT License
- Specification, documentation, and visual signage assets (`docs/`,
  `public/brand/`): Creative Commons Attribution 4.0 International (CC BY 4.0)

This file lists third-party open-source dependencies, geographic datasets,
typefaces, and upstream GTFS transit schedule feeds used or referenced by
WaitGrade. These remain subject to their respective owners' licenses and terms.

## Software Dependencies

### Rust Workspace Dependencies

Rust crate licenses are enforced in CI via `cargo deny check licenses` using the
allowlist in [deny.toml](deny.toml):

- Allowed SPDX licenses: `Apache-2.0`, `MIT`, `Unicode-3.0`, `Zlib`.

### npm Package Dependencies

npm dependency licenses are enforced in CI via `npm run lint:licenses` using
[scripts/check-licenses.ts](scripts/check-licenses.ts):

- Allowed SPDX licenses: `0BSD`, `Apache-2.0`, `BlueOak-1.0.0`, `BSD-2-Clause`,
  `BSD-3-Clause`, `CC-BY-3.0`, `CC-BY-4.0`, `CC0-1.0`, `ISC`, `MIT`, `MIT-0`,
  `OFL-1.1`, `PSF-2.0`.
- Reviewed build/dev-only exceptions (defined in `LICENSE_EXCEPTIONS`):
  - `@img/sharp-*` (optional libvips binaries, LGPL; unused at runtime because
    Astro uses `imageService: 'passthrough'`).
  - `lightningcss` and `lightningcss-*` (MPL-2.0; CSS build tool only).
  - `axe-core` and `@axe-core/playwright` (MPL-2.0; development/CI accessibility
    tests only).

## Bundled Typefaces

- **Atkinson Hyperlegible Next** and **Atkinson Hyperlegible Mono** — Copyright
  Braille Institute of America, Inc., licensed under the SIL Open Font License
  1.1 (`OFL-1.1`).

## Geographic & Reference Datasets

- **UN/LOCODE** — United Nations Code for Trade and Transport Locations,
  maintained by UNECE (used for canonical station-code prefixes).
- **GeoNames** — Postal code and populated-place centroids incorporated in
  build-time `.cache/geo/places.tsv` ([geonames.org](https://www.geonames.org),
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- **Who's On First** — Administrative locality and borough boundary polygons
  incorporated in build-time `.cache/geo/admin-boundaries.json`
  ([whosonfirst.org](https://whosonfirst.org),
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) / source-specific
  [CC BY 4.0](https://github.com/whosonfirst-data/whosonfirst-data/blob/master/LICENSE.md)).
- **US Census Bureau 2024 ZCTA Gazetteer** — ZIP Code Tabulation Area centroids
  (public domain).
- **OpenStreetMap** — Map data and street-network context (© OpenStreetMap
  contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)).
- **Timezone boundaries** — `tzf-dist`, bundled by `tzf-rs` in the GTFS compiler
  to map stop coordinates to IANA timezones, derived from
  [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder)
  (© OpenStreetMap contributors,
  [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)).

## Upstream GTFS Transit Schedule Feeds (53 Feeds)

WaitGrade is an independent project and is not affiliated with, sponsored by, or
endorsed by any transit agency listed below. Feed metadata mirrors
`config/feeds/*.cue`.

| Feed ID | Name | Agency | Region | License | Attribution |
| --- | --- | --- | --- | --- | --- |
| `ac-transit-brt` | AC Transit Tempo | Alameda-Contra Costa Transit District (AC Transit) | bay-area | [AC Transit Open GTFS Schedule Data](https://www.actransit.org/terms-of-use) | Line 1T Tempo BRT schedules provided by AC Transit via Mobility Database. |
| `ace-rail` | ACE Rail | San Joaquin Regional Rail Commission (Altamont Corridor Express) | bay-area | [ACE Public GTFS Schedule Data](https://acerail.com/schedules/) | Altamont Corridor Express (ACE) commuter rail schedules published by SJRRC via Mobility Database. |
| `amtrak` | Amtrak | National Railroad Passenger Corporation (Amtrak) | national | [Amtrak GTFS Schedule Feed](https://www.amtrak.com/terms-of-use.html) | Schedule data published by Amtrak (GTFS Schedule). |
| `bart` | BART | San Francisco Bay Area Rapid Transit District (BART) | bay-area | [BART Developer License Agreement](https://www.bart.gov/schedules/developers/developer-license-agreement) | Schedule data provided by San Francisco Bay Area Rapid Transit District (BART). |
| `caltrain` | Caltrain | Peninsula Corridor Joint Powers Board (Caltrain) | bay-area | [Caltrain Developer License Agreement](https://www.caltrain.com/developer-resources) | Schedule data provided by Peninsula Corridor Joint Powers Board (Caltrain), hosted via Trillium / Optibus. |
| `ch-sbb` | SBB / Swiss National Rail | Swiss Federal Railways / Schweizerische Bundesbahnen (SBB CFF FFS) | switzerland | [Swiss Open Government Data (opentransportdata.swiss Terms of Use)](https://opentransportdata.swiss/en/terms-of-use/) | Data provided by opentransportdata.swiss / SBB CFF FFS. |
| `community-transit-swift` | Community Transit Swift | Community Transit | seattle | [Community Transit Open Data](https://www.communitytransit.org/open-data) | Schedule data provided by Community Transit Open Data (Swift BRT). |
| `cta` | CTA 'L' | Chicago Transit Authority (CTA) | chicago | [CTA Developer License Agreement and Terms of Use](https://www.transitchicago.com/developers/terms/) | Data provided by Chicago Transit Authority. |
| `ctrail-hartford` | CTrail Hartford Line | Connecticut Department of Transportation (CTDOT) | nyc | [CTDOT Open Transit Data](https://ctrides.com/developer-resources/) | CTrail Hartford Line commuter rail schedule data provided by the Connecticut Department of Transportation. |
| `de-fernverkehr` | DB Fernverkehr (ICE / IC / EC) | DB Fernverkehr AG (via DELFI e.V. / gtfs.de) | germany | [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/) (`CC-BY-4.0`) | Data provided by DELFI e.V. via gtfs.de (CC BY 4.0). |
| `de-vbb` | VBB Berlin-Brandenburg (S-Bahn / U-Bahn / Tram / RE) | Verkehrsverbund Berlin-Brandenburg (VBB) | germany | [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/) (`CC-BY-4.0`) | Data provided by Verkehrsverbund Berlin-Brandenburg (VBB) (CC BY 4.0). |
| `exo-trains` | exo Trains | exo (Autorité régionale de transport métropolitain) | montreal | [exo Open Data Licence (CC BY 4.0)](https://exo.quebec/en/about/open-data) (`CC-BY-4.0`) | Schedule data provided by exo via Mobility Database. |
| `fr-idfm` | Île-de-France Mobilités (Paris Métro / RER / Tram) | Île-de-France Mobilités (IDFM) | france | [Licence Ouverte / Open Licence 2.0 (Etalab)](https://www.etalab.gouv.fr/wp-content/uploads/2018/11/open-licence.pdf) (`etalab-2.0`) | Data provided by Île-de-France Mobilités (Licence Ouverte 2.0 / etalab-2.0). |
| `fr-sncf` | SNCF National Rail | SNCF Voyageurs | france | [Open Database License 1.0 (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/) (`ODbL-1.0`) | Data provided by SNCF Open Data (ODbL 1.0). |
| `gg-ferry` | Golden Gate Ferry | Golden Gate Bridge, Highway and Transportation District (Golden Gate Ferry) | bay-area | [Golden Gate Transit Open Data](https://www.goldengate.org/terms-of-use/) | Golden Gate Ferry schedule data provided by the Golden Gate Bridge, Highway and Transportation District. |
| `go-transit` | GO Transit | Metrolinx / GO Transit | toronto | [Metrolinx Open Data](https://www.metrolinx.com/en/about-us/open-data) | Schedule data provided by Metrolinx Open Data for GO Transit. |
| `kc-metro-rapid` | King County Metro RapidRide, Streetcar & Water Taxi | King County Metro Transit & Seattle Streetcar | seattle | [King County Metro Open Data](https://kingcounty.gov/en/dept/metro/rider-tools/mobile-and-web-apps) | Schedule data provided by King County Metro Transit (RapidRide, Seattle Streetcar, and King County Water Taxi). |
| `lametro-brt` | LA Metro BRT | Los Angeles County Metropolitan Transportation Authority (LA Metro) | los-angeles | [LA Metro Open Data Agreement](https://developer.metro.net/terms-of-use/) | Metro G Line (Orange) and J Line (Silver) BRT schedule data provided by LA Metro. |
| `lametro-rail` | LA Metro Rail | Los Angeles County Metropolitan Transportation Authority (LA Metro) | los-angeles | [LA Metro Open Data Agreement](https://developer.metro.net/terms-of-use/) | Metro Rail (A, B, C, D, E, K Lines) schedule data provided by LA Metro. |
| `lirr` | LIRR | Metropolitan Transportation Authority — Long Island Rail Road (MTA LIRR) | nyc | [MTA Data Feeds Terms and Conditions](https://www.mta.info/developers/terms-and-conditions) | Schedule data provided by the Metropolitan Transportation Authority (MTA LIRR), including short-term service adjustments. |
| `marc` | MARC Train | Maryland Transit Administration (MDOT MTA) | dc-baltimore | [MDOT MTA Open Transit Data](https://www.mta.maryland.gov/developer-data) | MARC commuter rail schedules provided by Maryland Transit Administration (MDOT MTA). |
| `mbta` | MBTA | Massachusetts Bay Transportation Authority (MBTA) | boston | [MassDOT Developers License Agreement](https://www.mbta.com/developers/gtfs) | Schedule data provided by the Massachusetts Bay Transportation Authority (MBTA). |
| `mdot-lrt` | Baltimore Light Rail | Maryland Transit Administration (MDOT MTA) | dc-baltimore | [MDOT MTA Open Transit Data](https://www.mta.maryland.gov/developer-data) | Light RailLink schedule data provided by Maryland Transit Administration (MDOT MTA). |
| `mdot-metro` | Baltimore Metro | Maryland Transit Administration (MDOT MTA) | dc-baltimore | [MDOT MTA Open Transit Data](https://www.mta.maryland.gov/developer-data) | Metro SubwayLink schedule data provided by Maryland Transit Administration (MDOT MTA). |
| `metra` | Metra | Northeast Illinois Regional Commuter Railroad Corporation (Metra) | chicago | [Metra Developer License Agreement](https://metra.com/gtfs-realtime-api-key-request-license-agreement) | Schedule data provided by Metra. |
| `metrolink` | Metrolink | Southern California Regional Rail Authority (Metrolink) | los-angeles | [SCRRA Metrolink Open Transit Data](https://metrolinktrains.com/about/agency/open-data/) | Metrolink regional rail schedule data provided by the Southern California Regional Rail Authority. |
| `mnr` | Metro-North | Metropolitan Transportation Authority — Metro-North Railroad (MTA MNR) | nyc | [MTA Data Feeds Terms and Conditions](https://www.mta.info/developers/terms-and-conditions) | Schedule data provided by the Metropolitan Transportation Authority (MTA Metro-North Railroad; East-of-Hudson lines, with short-term service adjustments). |
| `mta-subway` | NYC Subway | Metropolitan Transportation Authority — New York City Transit (MTA Subway) | nyc | [MTA Data Feeds Terms and Conditions](https://www.mta.info/developers/terms-and-conditions) | Regular GTFS schedule data provided by the Metropolitan Transportation Authority (MTA NYC Transit; excludes temporary weekend/construction reroutes). |
| `muni` | Muni Metro | San Francisco Municipal Transportation Agency (SFMTA) | bay-area | [SFMTA Transit Data License Agreement](https://www.sfmta.com/reports/gtfs-transit-data) | Reproduced with permission granted by the City and County of San Francisco (SFMTA Muni Metro). |
| `njt-rail` | NJ Transit Rail | NJ Transit Corporation (NJ Transit Rail) | nyc | [NJ Transit Developer Terms and Conditions](https://developer.njtransit.com/terms/) | Schedule data provided by NJ Transit Corporation (includes West-of-Hudson Port Jervis and Pascack Valley rail lines). |
| `ny-waterway` | NY Waterway | NY Waterway | nyc | [NY Waterway GTFS Schedule Data](https://www.nywaterway.com/TermsAndConditions.aspx) | Hudson River ferry schedule data provided by NY Waterway. |
| `nyc-ferry` | NYC Ferry | NYC Ferry (New York City Economic Development Corporation) | nyc | [NYC Ferry Open GTFS Schedule Data](https://www.ferry.nyc/developer-tools/) | Ferry schedule data provided by NYC Ferry (NYCEDC). |
| `pace-pulse` | Pace Pulse BRT | Pace Suburban Bus | chicago | [Pace Suburban Bus Open Data Agreement](https://www.pacebus.com/developer-tools) | Pulse Milwaukee Line (100) and Pulse Dempster Line (101) BRT schedules provided by Pace Suburban Bus. |
| `patco` | PATCO Speedline | Port Authority Transit Corporation (PATCO) | philadelphia | [PATCO Public GTFS Schedule Data](https://www.ridepatco.org/schedules/) | PATCO Speedline schedule data provided by the Delaware River Port Authority / PATCO. |
| `path` | PATH | Port Authority Trans-Hudson Corporation (PATH) | nyc | [PATH GTFS Schedule Feed](https://www.panynj.gov/port-authority/en/general-information/terms-of-use.html) | Schedule data published for Port Authority Trans-Hudson (PATH), hosted via Trillium / Optibus. |
| `rem` | REM | Réseau express métropolitain (REM / GPMM) | montreal | [REM / GPMM Open Data Licence](https://rem.info/en/open-data) | Schedule data published by Réseau express métropolitain (GPMM). |
| `rioc-tram` | Roosevelt Island Tram | Roosevelt Island Operating Corporation (RIOC) | nyc | [RIOC Public GTFS Schedule Feed](https://rioc.ny.gov/) | Roosevelt Island Aerial Tramway schedule data provided by the Roosevelt Island Operating Corporation (RIOC). |
| `seattle-monorail` | Seattle Monorail | Seattle Monorail Services / City of Seattle | seattle | [Seattle Monorail Services GTFS Open Data](https://www.seattlemonorail.com/) | Schedule data published by Seattle Monorail Services. |
| `septa-metro` | SEPTA Metro | Southeastern Pennsylvania Transportation Authority (SEPTA) | philadelphia | [SEPTA GTFS Open Data Terms](https://www.septa.org/terms-of-use/) | SEPTA Metro (MFL, BSL, NHSL, and Trolley lines) GTFS schedule data provided by SEPTA. |
| `septa-rail` | SEPTA Regional Rail | Southeastern Pennsylvania Transportation Authority (SEPTA) | philadelphia | [SEPTA GTFS Open Data Terms](https://www.septa.org/terms-of-use/) | SEPTA Regional Rail GTFS schedule data provided by the Southeastern Pennsylvania Transportation Authority. |
| `sf-bay-ferry` | SF Bay Ferry | San Francisco Bay Area Water Emergency Transportation Authority (WETA / SF Bay Ferry) | bay-area | [SF Bay Ferry Open GTFS Schedule Data](https://sanfranciscobayferry.com/terms-of-use/) | Ferry schedule data provided by the San Francisco Bay Area Water Emergency Transportation Authority (SF Bay Ferry). |
| `si-ferry` | Staten Island Ferry | New York City Department of Transportation (NYC DOT) | nyc | [NYC DOT Open Data Feed Terms](https://www.nyc.gov/html/dot/html/about/datafeeds.shtml) | Staten Island Ferry schedule data provided by the New York City Department of Transportation. |
| `smart` | SMART | Sonoma-Marin Area Rail Transit District (SMART) | bay-area | [SMART GTFS Schedule Feed](https://www.sonomamarintrain.org/) | Schedule data published for Sonoma-Marin Area Rail Transit (SMART), hosted via Trillium / Optibus. |
| `sound-transit` | Sound Transit | Central Puget Sound Regional Transit Authority (Sound Transit) | seattle | [Sound Transit OTD Terms of Use](https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd/otd-terms-of-use) | Transit schedule data provided by permission of Sound Transit. |
| `south-shore` | South Shore Line | Northern Indiana Commuter Transportation District (NICTD / South Shore Line) | chicago | [NICTD South Shore Line GTFS Schedule Feed](https://www.mysouthshoreline.com/about-us/) | South Shore Line commuter rail schedules provided by the Northern Indiana Commuter Transportation District (NICTD). |
| `stm` | STM | Société de transport de Montréal (STM) | montreal | [STM Open Data Terms of Use](https://www.stm.info/en/about/developers/terms-use) | Schedule data provided by Société de transport de Montréal (STM). |
| `toei-rail` | Toei Subway & Rail | Toei Transportation (Tokyo Metropolitan Bureau of Transportation) | japan | [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/) (`CC-BY-4.0`) | Data provided by Tokyo Metropolitan Bureau of Transportation (Toei) via ODPT Public Open Data (CC BY 4.0). |
| `ttc` | TTC | Toronto Transit Commission (TTC) | toronto | [Open Government Licence – Toronto](https://open.toronto.ca/open-data-license/) | Schedule data provided by Toronto Transit Commission (TTC) via City of Toronto Open Data and Mobility Database. |
| `up-express` | UP Express | Metrolinx / Union Pearson Express | toronto | [Metrolinx Open Data](https://www.metrolinx.com/en/about-us/open-data) | Schedule data provided by Metrolinx Open Data for Union Pearson Express. |
| `vre` | VRE | Virginia Railway Express (VRE) | dc-baltimore | [VRE Public GTFS Schedule Data](https://www.vre.org/about/gtfs/) | Commuter rail schedules provided by Virginia Railway Express (VRE). |
| `vta` | VTA | Santa Clara Valley Transportation Authority (VTA) | bay-area | [VTA Open Data Policy (AS-IT-PL-5240)](https://www.vta.org/about/open-data) | Schedule data provided by Santa Clara Valley Transportation Authority (VTA). |
| `wmata-rail` | WMATA Metrorail | Washington Metropolitan Area Transit Authority (WMATA) | dc-baltimore | [WMATA Developer API License Terms (via Mobility Database)](https://developer.wmata.com/license) | Metrorail schedule data provided by WMATA via Mobility Database. |
| `wsf` | Washington State Ferries | Washington State Ferries (WSDOT) | seattle | [WSDOT Open Data Terms of Use](https://wsdot.wa.gov/about/data-and-information/open-data-portal-terms-use) | Schedule data provided by Washington State Ferries (WSDOT). |
