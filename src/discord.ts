import type { Offer } from "./listings.ts"

/** Posts a matching offer in the Discord channel of the webhook. */
export async function postMatch(webhookUrl: string, alertName: string, offer: Offer, reason: string) {
    const { site, title, price, place, url, images } = offer
    const [image] = images

    const embed = {
        author: { name: `${alertName} · ${site}.ch` },
        title,
        url,
        description: `${price}, ${place}\n\n${reason}`,
        image: image ? { url: image } : undefined,
    }
    const response = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ embeds: [embed] }),
        signal: AbortSignal.timeout(30_000),
    })

    if (!response.ok) throw new Error(`Discord: ${response.status} ${await response.text()}`)
}
