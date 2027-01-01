// Everything Marmot knows about tutti.ch and anibis.ch.
// Both run on the same platform: they share their API, categories, places and listing IDs. Some listings are on both.
import { setTimeout as sleep } from "node:timers/promises"
import { TuttiClient as AnibisClient } from "@leonardjouve/anibis-api"
import { impitFetch, type Listing, type Locality, TuttiClient } from "@leonardjouve/tutti-api"
import { z } from "zod"
import type { Alert } from "./config.ts"

// The library leaves the shape of categories out of its types.
const Category = z.object({
    categoryID: z.string(),
    label: z.string(),
    get children() {
        return z.array(Category).nullable()
    },
})
type Category = z.infer<typeof Category>

export type Site = "tutti" | "anibis"
type Client = TuttiClient | AnibisClient
export type Clients = Record<Site, Client>

/** A listing found by a search, not read yet. */
export type Candidate = { site: Site; id: string; isNear: boolean }

export type Offer = {
    title: string
    description: string
    price: string
    place: string
    url: string
    images: string[]
}

/** From is included, until is not. */
export type Period = { fromMs: number; untilMs: number }

export function createClients(): Clients {
    return {
        tutti: new TuttiClient({ fetch: createPoliteFetch("tutti"), language: "fr" }),
        anibis: new AnibisClient({ fetch: createPoliteFetch("anibis"), language: "fr" }),
    }
}

/**
 * Creates a fetch that spaces out its requests, because the sites block clients that send too many.
 * A blocked request waits and tries again, so it can take many minutes but does not fail.
 */
export function createPoliteFetch(
    site: Site,
    // tutti refuses the fetch of Node.js, impit passes for a browser.
    { pauseMs = 2000, blockedPauseMs = 10 * 60 * 1000, send = impitFetch as typeof fetch } = {},
): typeof fetch {
    let nextRequestMs = 0

    const politeFetch: typeof fetch = async (...request) => {
        const nowMs = Date.now()
        const startMs = Math.max(nowMs, nextRequestMs)
        nextRequestMs = startMs + pauseMs
        await sleep(startMs - nowMs)

        const response = await send(...request)
        if (response.status !== 429) return response

        console.error(`${site} limits the rate, waiting ${blockedPauseMs / 1000} s`)
        nextRequestMs = Date.now() + blockedPauseMs
        return politeFetch(...request)
    }

    return politeFetch
}

export async function fetchLocality(client: Client, place: string): Promise<Locality> {
    const [locality] = await client.localities.search(place)
    if (!locality) throw new Error(`unknown place ${place}`)
    return locality
}

/** Fetches the top categories, which contain the others. */
export async function fetchCategories(client: Client): Promise<Category[]> {
    return z.array(Category).parse(await client.categories.tree())
}

/** One category per line, its ID then its label, indented under its parent. */
export function formatCategories(categories: Category[], indent = ""): string {
    return categories
        .flatMap(({ categoryID, label, children }) => [
            `${indent}${categoryID}: ${label}`,
            ...(children?.length ? [formatCategories(children, `${indent}  `)] : []),
        ])
        .join("\n")
}

/** Throws when an alert has an unknown category, which the sites would only answer with a vague server error. */
export function checkCategories(categories: Category[], alerts: Alert[]): void {
    const knownIds = listIds(categories)
    for (const { name, category } of alerts) {
        if (category !== undefined && !knownIds.includes(category)) {
            throw new Error(`${name}: unknown category ${category}`)
        }
    }
}

function listIds(categories: Category[]): string[] {
    return categories.flatMap(({ categoryID, children }) => [categoryID, ...listIds(children ?? [])])
}

/** Finds every listing of an alert published in the period, on both sites. Without a radius, everything is near. */
export async function findCandidates(
    clients: Clients,
    home: Locality,
    alert: Alert,
    period: Period,
): Promise<Candidate[]> {
    const [onTutti, onAnibis] = await Promise.all([
        findOnSite("tutti", clients.tutti, home, alert, period),
        findOnSite("anibis", clients.anibis, home, alert, period),
    ])

    const tuttiIds = new Set(onTutti.map(({ id }) => id))
    return [...onTutti, ...onAnibis.filter(({ id }) => !tuttiIds.has(id))]
}

async function findOnSite(
    site: Site,
    client: Client,
    home: Locality,
    alert: Alert,
    period: Period,
): Promise<Candidate[]> {
    const search = () => {
        const { query, category, min_price: min, max_price: max } = alert
        const builder = client.search(query).price({ min, max }).sort("timestamp")
        return category === undefined ? builder : builder.category(category)
    }

    if (alert.radius_km === undefined || alert.delivery === "shipping") {
        const ids = await fetchIds(search(), period)
        return ids.map((id) => ({ site, id, isNear: true }))
    }

    const nearIds = await fetchIds(search().location(home).radius(alert.radius_km), period)
    const near = nearIds.map((id) => ({ site, id, isNear: true }))
    if (alert.delivery === "pickup") return near

    // A far offer is still fine when it is shipped, which only the listing itself tells.
    const allIds = await fetchIds(search(), period)
    const far = allIds.filter((id) => !nearIds.includes(id)).map((id) => ({ site, id, isNear: false }))
    return [...near, ...far]
}

/** Reads pages until a listing is older than the period. The search must be sorted newest first. */
async function fetchIds(search: ReturnType<Client["search"]>, { fromMs, untilMs }: Period): Promise<string[]> {
    // A set, because the sites sometimes repeat a listing on the next page.
    const ids = new Set<string>()
    const firstPage = await search.fetch()
    for await (const { listingID, timestamp } of firstPage.paginate()) {
        const publishedMs = Date.parse(timestamp ?? "")
        if (publishedMs < fromMs) break
        if (publishedMs < untilMs) ids.add(listingID)
    }

    return [...ids]
}

/** Fetches the offer of a candidate, null if it is offline or cannot be delivered as the alert wants. */
export async function fetchOffer(clients: Clients, alert: Alert, candidate: Candidate): Promise<Offer | null> {
    // Candidates saved before Marmot watched anibis have no site.
    const { site = "tutti", id, isNear } = candidate
    // The library types leave out that the sites answer null for an unknown listing.
    const listing = (await clients[site].listings.get(id)) as Listing | null
    if (!listing) return null

    const ships = readShipping(listing)
    const isDeliverable = alert.delivery === "shipping" ? ships !== false : isNear || ships === true
    return isDeliverable ? toOffer(site, listing) : null
}

/** undefined when the seller does not say. */
function readShipping(listing: Listing): boolean | undefined {
    const properties = (listing.properties ?? []) as { listingPropertyID?: string; text?: string }[]
    // The ID starts with the category, as in "bicycles_shippingAvailable".
    const shipping = properties.find((property) => property.listingPropertyID?.endsWith("_shippingAvailable"))
    if (shipping?.text === "Oui") return true
    if (shipping?.text === "Non") return false
    return undefined
}

function toOffer(site: Site, listing: Listing): Offer {
    const { title, body = "" } = listing.localization
    const { postcode = "", locationName = "" } = listing.postcodeInformation ?? {}

    return {
        title,
        description: body,
        price: listing.formattedPrice ?? "",
        place: `${postcode} ${locationName}`.trim(),
        url: `https://www.${site}.ch/fr/vi/${listing.listingID}`,
        images: (listing.images ?? []).flatMap((image) => image.rendition?.src ?? []),
    }
}
