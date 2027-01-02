// Marmot watches tutti.ch, anibis.ch and ricardo.ch, and shows only the offers worth seeing.
import { appendFile } from "node:fs/promises"
import { setTimeout as sleep } from "node:timers/promises"
import { type Alert, loadConfig, readDiscordWebhookUrl, readLlmSettings } from "./config.ts"
import { postMatch } from "./discord.ts"
import { reviewOffer } from "./review.ts"
import { checkRicardoCategories, fetchRicardoCategories, formatRicardoCategories } from "./ricardo.ts"
import { scanAlert } from "./scan.ts"
import {
    type Candidate,
    checkCategories,
    createClients,
    fetchCategories,
    fetchLocality,
    fetchOffer,
    findCandidates,
    formatCategories,
} from "./listings.ts"

const POLL_INTERVAL_MS = 10 * 60 * 1000
const CONFIG_PATH = "data/alerts.yaml"
const STATE_PATH = "data/state.json"
const RESULTS_PATH = "data/results.jsonl"

const llmSettings = readLlmSettings()
const discordWebhookUrl = readDiscordWebhookUrl()

const clients = createClients()

const ricardoCategories = await fetchRicardoCategories(clients.ricardo)
console.log(`=== Categories of ricardo ===\n${formatRicardoCategories(ricardoCategories)}\n`)

// tutti and anibis have the same categories and places.
const categories = await fetchCategories(clients.tutti)
console.log(`=== Categories of tutti and anibis ===\n${formatCategories(categories)}\n`)

const config = await loadConfig(CONFIG_PATH)
checkCategories(categories, config.alerts)
checkRicardoCategories(ricardoCategories, config.alerts)
const home = await fetchLocality(clients.tutti, config.home)

while (true) {
    for (const alert of config.alerts) {
        try {
            await scanAlert(
                STATE_PATH,
                alert,
                (period) => findCandidates(clients, home, ricardoCategories, alert, period),
                (candidate) => analyze(alert, candidate),
            )
        } catch (error) {
            console.error(`${alert.name}: scan failed, will retry:`, error)
        }
    }

    await sleep(POLL_INTERVAL_MS)
}

async function analyze(alert: Alert, candidate: Candidate) {
    const offer = await fetchOffer(clients, alert, candidate)
    if (!offer) return

    const { match, reason } = await reviewOffer(llmSettings, alert.wish, offer)
    // Post before recording: a failed post is retried, and must not leave a duplicate result.
    if (match && discordWebhookUrl) await postMatch(discordWebhookUrl, alert.name, offer, reason)

    const { title, price, place, url } = offer
    const result = { at: new Date().toISOString(), alert: alert.name, match, reason, title, price, place, url }
    await appendFile(RESULTS_PATH, `${JSON.stringify(result)}\n`)

    const label = match ? "MATCH" : "NO"
    console.log(`${label}: ${title}, ${price}, ${place}\n  ${reason}\n  ${url}`)
}
