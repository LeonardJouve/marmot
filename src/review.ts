import { readFile } from "node:fs/promises"
import OpenAI from "openai"
import { zodResponseFormat } from "openai/helpers/zod"
import { z } from "zod"
import type { LlmSettings } from "./config.ts"
import type { Offer } from "./listings.ts"

const prompt = await readFile(new URL("prompt.md", import.meta.url), "utf8")

// The reason comes first, so that the model weighs the offer before it decides.
const Verdict = z.object({ reason: z.string().min(1), match: z.boolean() })
type Verdict = z.infer<typeof Verdict>

/** Asks an AI whether an offer is what the user wishes for. */
export async function reviewOffer(settings: LlmSettings, wish: string, offer: Offer): Promise<Verdict> {
    const { baseURL, apiKey, model } = settings
    const llm = new OpenAI({ baseURL, apiKey })
    const text = `<wish>\n${wish}\n</wish>\n\n<offer>\n${offer.title}\n\n${offer.description}\n</offer>`

    const completion = await llm.chat.completions.create({
        model,
        messages: [
            { role: "system", content: prompt },
            {
                role: "user",
                content: [
                    { type: "text", text },
                    ...offer.images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
                ],
            },
        ],
        response_format: zodResponseFormat(Verdict, "verdict"),
    })

    // Not every model behind the proxy enforces the schema.
    return Verdict.parse(JSON.parse(completion.choices[0]?.message.content ?? ""))
}
