// Remembers how far each alert was scanned, so that every listing is handled once.
import { readFile, rename, writeFile } from "node:fs/promises"
import type { Alert } from "./config.ts"
import type { Candidate, Period } from "./listings.ts"

// The sites show a listing up to a minute after its publication time. The most recent minutes are left to the next
// scan, so that a late listing is not missed.
const PUBLICATION_DELAY_MS = 5 * 60 * 1000

/** Progress per alert name. */
type State = Record<string, { scannedUntil: string; pending: Candidate[] }>

/**
 * Handles the listings published since the previous scan of the alert, or all of them the first time.
 * Those that fail or are interrupted are handled again by the next scan.
 */
export async function scanAlert(
    statePath: string,
    alert: Alert,
    find: (period: Period) => Promise<Candidate[]>,
    handle: (candidate: Candidate) => Promise<void>,
): Promise<void> {
    const state = await loadState(statePath)
    const previous = state[alert.name]
    const nowMs = Date.now()
    const fromMs = previous ? Date.parse(previous.scannedUntil) : 0
    const untilMs = nowMs - PUBLICATION_DELAY_MS

    const retried = previous?.pending ?? []
    const retriedIds = retried.map(({ id }) => id)
    const published = (await find({ fromMs, untilMs })).filter(({ id }) => !retriedIds.includes(id))
    console.log(`${alert.name}: ${published.length} new listings, ${retried.length} to retry`)

    // Saved before handling, so that an interruption loses nothing.
    const candidates = [...retried, ...published]
    const progress = { scannedUntil: new Date(untilMs).toISOString(), pending: candidates }
    state[alert.name] = progress
    await saveState(statePath, state)

    for (const candidate of candidates) {
        try {
            await handle(candidate)
        } catch (error) {
            console.error(`${alert.name}: listing ${candidate.id} failed, will retry:`, error)
            continue
        }

        progress.pending = progress.pending.filter((pending) => pending !== candidate)
        await saveState(statePath, state)
    }
}

async function loadState(path: string): Promise<State> {
    try {
        return JSON.parse(await readFile(path, "utf8"))
    } catch (error) {
        const isFirstScan = (error as NodeJS.ErrnoException).code === "ENOENT"
        if (isFirstScan) return {}
        throw error
    }
}

async function saveState(path: string, state: State): Promise<void> {
    // Renaming keeps the old file whole if the process stops while writing.
    await writeFile(`${path}.tmp`, JSON.stringify(state, null, 4))
    await rename(`${path}.tmp`, path)
}
