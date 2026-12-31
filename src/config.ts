import { readFile } from "node:fs/promises"
import { parse } from "yaml"
import { z } from "zod"

const Alert = z.strictObject({
    name: z.string().min(1),
    query: z.string().min(1),
    category: z.string().min(1).optional(),
    wish: z.string().min(1),
    min_price: z.number().optional(),
    max_price: z.number().optional(),
    radius_km: z.number().positive().optional(),
    delivery: z.enum(["shipping", "pickup"]).optional(),
})

const Config = z.strictObject({
    // YAML reads a postcode as a number.
    home: z.union([z.string().min(1), z.number()]).transform(String),
    // Progress is saved under the name of the alert.
    alerts: z.array(Alert).min(1).refine(haveUniqueNames, "two alerts have the same name"),
})

function haveUniqueNames(alerts: { name: string }[]): boolean {
    return new Set(alerts.map(({ name }) => name)).size === alerts.length
}

export type Alert = z.infer<typeof Alert>
export type LlmSettings = { baseURL: string; apiKey: string; model: string }
export type EmailSettings = { username: string; apiToken: string; from: string; to: string }

export async function loadConfig(path: string) {
    return Config.parse(parse(await readFile(path, "utf8")))
}

export function readLlmSettings(): LlmSettings {
    return {
        baseURL: requireEnv("LLM_BASE_URL"),
        apiKey: requireEnv("LLM_API_KEY"),
        model: requireEnv("LLM_MODEL"),
    }
}

export function readEmailSettings(): EmailSettings | null {
    if (!process.env.CLOUDMAILIN_USERNAME) return null

    return {
        username: requireEnv("CLOUDMAILIN_USERNAME"),
        apiToken: requireEnv("CLOUDMAILIN_API_TOKEN"),
        from: requireEnv("EMAIL_FROM"),
        to: requireEnv("EMAIL_TO"),
    }
}

function requireEnv(name: string): string {
    const value = process.env[name]
    if (!value) throw new Error(`${name} is required`)
    return value
}
