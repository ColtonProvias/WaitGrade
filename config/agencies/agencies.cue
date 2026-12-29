package agencies

import "waitgrade.org/waitgrade/config/schema"

agencies: [string]~(ID,_): schema.#AgencyConfig & {id: ID}
