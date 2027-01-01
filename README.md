# Marmot

Marmot watches [tutti.ch](https://www.tutti.ch) and [anibis.ch](https://www.anibis.ch), and tells you only about the offers worth seeing.
Every 10 minutes, it searches for new listings, asks an AI whether each one is what you want, and posts the matches on Discord.

## Run

1. Copy [`compose.example.yaml`](compose.example.yaml) to `compose.yaml`, and fill in your credentials.
2. Copy [`data/alerts.example.yaml`](data/alerts.example.yaml) to `data/alerts.yaml`, and describe what you look for.
3. Start Marmot: `docker compose up -d`

## Run on Kubernetes

1. Write your settings in `my-values.yaml`. [`chart/values.yaml`](chart/values.yaml) explains each one.
2. Install or update Marmot:

    ```sh
    helm upgrade --install marmot oci://ghcr.io/leonardjouve/charts/marmot --namespace marmot --create-namespace -f my-values.yaml
    ```

3. The first time, create a secret with your API keys, `DISCORD_WEBHOOK_URL` only for Discord. Marmot starts once it exists.

    ```sh
    kubectl create secret generic marmot --namespace marmot --from-literal=LLM_API_KEY=... --from-literal=DISCORD_WEBHOOK_URL=...
    ```

Marmot restarts when the settings change. After a change to the secret, run `kubectl rollout restart deployment marmot --namespace marmot`.

## Create the Discord webhook

In the settings of the channel, open Integrations, then Webhooks. Create one and copy its URL: this is `DISCORD_WEBHOOK_URL`.
Keep it secret: anyone who has it can post in the channel.

## Files in `data`

| File | Content |
|---|---|
| `alerts.yaml` | Your alerts |
| `results.jsonl` | Every reviewed offer, match or not, with the reason |
| `state.json` | How far each alert was scanned. Delete it to start over. |

The first scan of an alert covers every offer online, so it can take a while. A renamed alert counts as new.

## Develop

You need Node.js 24 or later.

1. Copy `.env.example` to `.env`, and fill in your accounts.
2. Copy `data/alerts.example.yaml` to `data/alerts.yaml`, and describe what you look for.
3. Install the dependencies: `npm ci`
4. Start Marmot: `npm start`. Stop it with Ctrl+C.

Each commit first runs `npm run typecheck` and `npm test`, and is refused if one fails.

## Release

Push a version tag. GitHub runs the checks, then publishes the image as `1.2.3` and `latest`, and the Helm chart as `1.2.3`:

```sh
git tag v1.2.3
git push origin v1.2.3
```
