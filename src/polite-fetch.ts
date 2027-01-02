import { setTimeout as sleep } from "node:timers/promises"
import { impitFetch } from "@leonardjouve/tutti-api"

/**
 * Creates a fetch that pauses before each request, because the sites block clients that send too many.
 * Await each request before the next one: simultaneous requests are not spaced out.
 * A blocked request waits and tries again, so it can take many minutes but does not fail.
 */
export function createPoliteFetch(
    site: string,
    // tutti refuses the fetch of Node.js, impit passes for a browser.
    { pauseMs = 2000, blockedPauseMs = 10 * 60 * 1000, send = impitFetch as typeof fetch } = {},
): typeof fetch {
    const politeFetch: typeof fetch = async (...request) => {
        await sleep(pauseMs)
        const response = await send(...request)
        if (response.status !== 429) return response

        console.error(`${site} limits the rate, waiting ${blockedPauseMs / 1000} s`)
        await sleep(blockedPauseMs)
        return politeFetch(...request)
    }

    return politeFetch
}
