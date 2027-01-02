import { z } from "zod"
import { createPoliteFetch } from "./polite-fetch.ts"

const Places = z.object({ results: z.array(z.object({ attrs: z.object({ lat: z.number(), lon: z.number() }) })) })
type Position = { lat: number; lon: number }

const EARTH_RADIUS_KM = 6371

// The wrapper reads the global fetch at each call, so that tests can replace it.
const politeFetch = createPoliteFetch("geo.admin.ch", {
    pauseMs: 500,
    send: (url) => fetch(url, { signal: AbortSignal.timeout(30_000) }),
})

/** Known positions per postcode, null for a postcode outside Switzerland. */
const positions = new Map<string, Position | null>()

/** Distance as the crow flies from home, null if the other postcode is unknown. */
export async function fetchDistanceKm(homePostcode: string, postcode: string): Promise<number | null> {
    const home = await fetchPosition(homePostcode)
    if (!home) throw new Error(`unknown postcode ${homePostcode}`)

    const position = await fetchPosition(postcode)
    return position && computeDistanceKm(home, position)
}

/** Asks swisstopo, the federal office of topography. */
async function fetchPosition(postcode: string): Promise<Position | null> {
    const known = positions.get(postcode)
    if (known !== undefined) return known

    const query = new URLSearchParams({ searchText: postcode, type: "locations", origins: "zipcode", sr: "4326" })
    const response = await politeFetch(`https://api3.geo.admin.ch/rest/services/api/SearchServer?${query}`)
    if (!response.ok) throw new Error(`geo.admin.ch: ${response.status} ${await response.text()}`)

    const position = Places.parse(await response.json()).results[0]?.attrs ?? null
    positions.set(postcode, position)
    return position
}

/** Haversine formula. */
function computeDistanceKm(start: Position, end: Position): number {
    const toRadians = (degrees: number) => (degrees * Math.PI) / 180
    const sinHalfLat = Math.sin(toRadians(end.lat - start.lat) / 2)
    const sinHalfLon = Math.sin(toRadians(end.lon - start.lon) / 2)
    const a = sinHalfLat ** 2 + Math.cos(toRadians(start.lat)) * Math.cos(toRadians(end.lat)) * sinHalfLon ** 2
    return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a))
}
