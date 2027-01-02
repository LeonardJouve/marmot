// Everything Marmot knows about ricardo.ch, where an offer is to buy, to bid on, or both.
// Its search cannot filter by category, price, place or delivery, but its results tell them, so they are filtered here.
import { type Article, type RicardoClient, RicardoHttpError } from "@leonardjouve/ricardo-api"
import { z } from "zod"
import type { Alert } from "./config.ts"
import type { Offer, Period, RicardoCandidate } from "./listings.ts"
import { fetchDistanceKm } from "./places.ts"

const NEWEST_FIRST = 2
const PICKUP = "get_by_buyer"

// The library leaves most of a listing out of its types.
const Listing = z.object({
    title: z.string(),
    description: z.string().nullish(),
    status: z.string(),
    end_date: z.string(),
    /** In CHF, like the bid. */
    buy_now_price: z.string().nullish(),
    /** The lowest bid that is accepted now. */
    bid_price: z.string().nullish(),
    seller: z.object({ zip_code: z.string().nullish(), city: z.string().nullish() }),
    images: z.array(z.object({ transformations: z.array(z.object({ url: z.string() })) })).nullish(),
})
type Listing = z.infer<typeof Listing>

const Categories = z.array(z.object({ category_id: z.string(), name: z.string(), parent_category_id: z.string().optional() }))

/** Every category by ID. The top ones have no parent. */
export type RicardoCategories = Map<string, { name: string; parentId?: string }>

export async function fetchRicardoCategories(client: RicardoClient): Promise<RicardoCategories> {
    const categories = Categories.parse(await client.categories.tree())
    return new Map(categories.map(({ category_id: id, name, parent_category_id: parentId }) => [id, { name, parentId }]))
}

/** One category per line, its ID then its name, indented under its parent. */
export function formatRicardoCategories(categories: RicardoCategories): string {
    const childrenByParent = Map.groupBy(categories, ([, { parentId }]) => parentId)
    const formatChildren = (parentId: string | undefined, indent: string): string[] =>
        (childrenByParent.get(parentId) ?? []).flatMap(([id, { name }]) => [
            `${indent}${id}: ${name}`,
            ...formatChildren(id, `${indent}  `),
        ])
    return formatChildren(undefined, "").join("\n")
}

/** Throws when an alert has an unknown category, which would never find anything. */
export function checkRicardoCategories(categories: RicardoCategories, alerts: Alert[]): void {
    for (const { name, categories: wanted } of alerts) {
        const category = wanted?.ricardo
        if (category !== undefined && !categories.has(category)) {
            throw new Error(`${name}: unknown ricardo category ${category}`)
        }
    }
}

/** Finds every listing of an alert published in the period, with the right category, price and delivery. */
export async function findOnRicardo(
    client: RicardoClient,
    homePostcode: string,
    categories: RicardoCategories,
    alert: Alert,
    period: Period,
): Promise<RicardoCandidate[]> {
    // A set, because a listing moves to the next page when a new one is published.
    const ids = new Set<string>()
    for (const article of await fetchArticles(client, alert.query, period)) {
        if (!hasRightCategory(article, categories, alert) || !hasRightPrice(article, alert)) continue
        if (await isDeliverable(article, homePostcode, alert)) ids.add(article.id)
    }
    return [...ids].map((id) => ({ site: "ricardo", id }))
}

/** Reads pages until a listing is older than the period. */
async function fetchArticles(client: RicardoClient, query: string, { fromMs, untilMs }: Period): Promise<Article[]> {
    const articles: Article[] = []
    const firstPage = await client.search(query).limit(100).sortingType(NEWEST_FIRST).promoOffer(false).fetch()
    for await (const article of firstPage.paginate()) {
        const publishedMs = Date.parse(article.creation_date ?? "")
        if (publishedMs < fromMs) break
        if (publishedMs < untilMs) articles.push(article)
    }
    return articles
}

/** A listing is also in the categories above its own. */
function hasRightCategory(article: Article, categories: RicardoCategories, alert: Alert): boolean {
    const wanted = alert.categories?.ricardo
    if (wanted === undefined) return true

    let id = article.category_id
    while (id !== undefined && id !== wanted) id = categories.get(id)?.parentId
    return id !== undefined
}

/** A bid only rises: it can be too high, but never too low. */
function hasRightPrice(article: Article, { price }: Alert): boolean {
    const { min = 0, max = Infinity } = price ?? {}
    const { buynow_price: buyCentimes, bid_price: bidCentimes } = article
    const lowestCentimes = bidCentimes ?? buyCentimes ?? 0
    const highestCentimes = buyCentimes ?? Infinity
    return lowestCentimes <= max * 100 && highestCentimes >= min * 100
}

async function isDeliverable(article: Article, homePostcode: string, alert: Alert): Promise<boolean> {
    const options = (article.delivery_options ?? []) as { id: string }[]
    const ships = options.some(({ id }) => id !== PICKUP)
    if (alert.delivery === "shipping") return ships
    if (alert.delivery === undefined && ships) return true

    const canPickUp = options.some(({ id }) => id === PICKUP)
    if (alert.delivery === "pickup" && !canPickUp) return false
    if (alert.radius === undefined) return true

    // Some sellers give no postcode.
    if (!article.zip_code) return false
    const distanceKm = await fetchDistanceKm(homePostcode, article.zip_code)
    return distanceKm !== null && distanceKm <= alert.radius
}

/** Fetches an offer, null if it is offline or over. */
export async function fetchRicardoOffer(client: RicardoClient, id: string): Promise<Offer | null> {
    const listing = await fetchListing(client, id)
    // The status stays open for a while after the end.
    const isOpen = listing?.status === "open" && Date.parse(listing.end_date) > Date.now()
    return isOpen ? toOffer(id, listing) : null
}

async function fetchListing(client: RicardoClient, id: string): Promise<Listing | null> {
    try {
        return Listing.parse(await client.listings.get(id))
    } catch (error) {
        if (error instanceof RicardoHttpError && error.status === 404) return null
        throw error
    }
}

function toOffer(id: string, listing: Listing): Offer {
    const { zip_code: postcode, city } = listing.seller
    return {
        site: "ricardo",
        title: listing.title,
        description: listing.description ?? "",
        price: formatPrice(listing),
        place: `${postcode ?? ""} ${city ?? ""}`.trim(),
        url: `https://www.ricardo.ch/fr/a/${id}`,
        images: (listing.images ?? []).flatMap(({ transformations }) => transformations[0]?.url ?? []),
    }
}

/** Says whether to buy or to bid, in French like the rest of the message. */
function formatPrice({ buy_now_price: buy, bid_price: bid }: Listing): string {
    if (bid && buy) return `Enchère: CHF ${bid}, achat immédiat: CHF ${buy}`
    if (bid) return `Enchère: CHF ${bid}`
    return buy ? `Achat immédiat: CHF ${buy}` : ""
}
