import type { EmailSettings } from "./config.ts"
import type { Offer } from "./tutti.ts"

/** Emails a matching offer through CloudMailin. */
export async function emailMatch(settings: EmailSettings, alertName: string, offer: Offer, reason: string) {
    const { username, apiToken, from, to } = settings
    const { title, price, place, url } = offer

    const response = await fetch(`https://api.cloudmailin.com/api/v0.1/${encodeURIComponent(username)}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            from,
            to,
            subject: `${alertName}: ${title}, ${price}`,
            plain: `${title}\n${price}, ${place}\n\n${reason}\n\n${url}\n`,
        }),
        signal: AbortSignal.timeout(30_000),
    })

    if (!response.ok) throw new Error(`CloudMailin: ${response.status} ${await response.text()}`)
}
