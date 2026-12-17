# @whizurai/cli

Schema-driven execution client for the WhizAI platform.

## Installation

`@whizurai/cli` is published to GitHub Packages (from 1.4.1). With the token described under [Installing from GitHub Packages](#installing-from-github-packages):

```bash
npm install -g @whizurai/cli --registry https://npm.pkg.github.com
```

Or build it from source:

```bash
git clone https://github.com/whizurai/cli && cd cli
pnpm install && pnpm build && npm link   # puts `whizzy` on your PATH
```

## Authentication

```bash
# Set your API key
whizzy auth set-key sk_live_...

# Or log in interactively
whizzy auth login

# Check status and which API URL is active
whizzy auth status
```

For scripts and CI, `WHIZ_API_KEY` overrides the saved key for that process
(it is never written to `~/.whizurai/config.json`).

## Installing from GitHub Packages

`@whizurai/cli` depends on `@whizurai/sdk-js`, which is published to GitHub
Packages. The repo's `.npmrc` maps the `@whizurai` scope there; put a token with
`read:packages` on the whizurai org in your user `~/.npmrc`
(`//npm.pkg.github.com/:_authToken=<token>`).

## Targeting a local or staging API

Three ways to override the API URL (highest precedence first):

```bash
# 1. Env var — one-off or in your shell profile
WHIZ_API_URL=http://localhost:3000 whizzy run image.edit --input cat.png --prompt "cinematic"

# 2. Persistent config — survives across sessions
whizzy auth set-url http://localhost:3000

# 3. Check what URL is currently active
whizzy auth status
# API URL:  http://localhost:3000
```

## Core commands

### `whizzy run` — execute a capability

`<target>` is a capability slug or a spec file. Workflows are not run directly:
app API keys get `403 WORKFLOW_EXECUTION_FORBIDDEN` from `POST /v1/workflows/run`,
so run the capability that wraps the workflow (find it with `whizzy inspect`).

```bash
# Interactive — prompts for required fields from schema
whizzy run image.edit

# Non-interactive with flags
whizzy run image.edit --input cat.png --prompt "cinematic lighting"

# Stream progress until done
whizzy run video.generate --input frame.png --prompt "slow push in" --duration 5 --watch

# Return immediately, get run ID
whizzy run video.generate --input frame.png --prompt "slow push in" --async

# Validate spec without submitting
whizzy run image.edit --input cat.png --prompt "test" --dry-run

# Execute a saved spec file
whizzy run spec.json

# Download artifacts on completion
whizzy run image.edit --input cat.png --prompt "cinematic" --download --output ./results
```

### `whizzy inspect` — explore capability schemas

```bash
# List all published capabilities
whizzy inspect

# Filter by category
whizzy inspect --category video

# Show full input schema for a capability
whizzy inspect image.edit

# Raw JSON
whizzy inspect image.edit --json
```

### `whizzy video-routes` — which video models each route tier can land on

```bash
# Tier defaults, then every reachable model (automatic or explicit-only)
whizzy video-routes

# Raw GET /v1/model-router/video-routes
whizzy video-routes --json
```

### `whizzy files` — upload input files, download result files

```bash
# Prints an id and a URL to use as a file or image input (at most 50 MB each)
whizzy files upload lines.csv receipts.csv

whizzy files get <id>

# Saves under its own name; never replaces a file without --force
whizzy files download <id> -o ./results
```

### `whizzy speech` — register a recording to clone a voice from

```bash
# A PCM mono WAV, 1 to 60 s, at most 16 MB. Prints the artifact id to send as
# referenceAudioArtifactId to speech:synthesize (qwen3-tts, chatterbox).
whizzy speech register-reference fefe.wav --name "FeFe, kept audition"
```

Voice conversion (`chatterbox-vc`, `speech:synthesize@v4`) takes two registered
recordings: the voice to speak in as `referenceAudioArtifactId` and the
performance to re-voice (30 s at most) as `performanceAudioArtifactId`.
Register each with this command; the id it prints is good for either field.

```bash
whizzy speech register-reference take.wav --name "Line 3, my read"
```

The same application registering the same recording again gets the same
artifact. A registered reference does not expire. The platform checks ownership
and format only, never whether the speaker agreed to be cloned.

### `whizzy models` — which models a run may name as `model`

```bash
# Every operation: its default (marked *), then each model's id, label, provider,
# lifecycle, quality and price ($/image with the day it was read)
whizzy models

# One operation (image_generate | image_edit | text)
whizzy models --operation image_edit

# Raw GET /v1/model-router/catalog
whizzy models --json
```

### `whizzy models provider-catalog` — synced kie.ai and Wivy models, with prices

```bash
# Every runnable synced model (candidate: runs only when named; validated: may be routed to),
# with its status, modality, use cases and published prices
whizzy models provider-catalog

# One use case (talking-picture | image-to-video | text-to-video | text-to-image | image-edit),
# host (kieai | wivy) or status (candidate | validated | unlisted | retired)
whizzy models provider-catalog --use-case talking-picture --host kieai

# Raw GET /v1/model-router/provider-catalog (modes, input fields, prices)
whizzy models provider-catalog --use-case talking-picture --json
```

A model's `id` (`host/model`) is accepted as `model` by a video capability that reads the
provider catalogue. Platform doc: `whizai-platform/docs/provider-catalog.md`.

### `whizzy automations` — start a run when another finishes, a step succeeds, on a schedule or when a primitive is created

```bash
# The rule is JSON: name, event, source and action (run_outcome | run_capability | run_workflow).
# Sources: outcome | capability | workflow (run.succeeded / run.failed), saved_asset (asset.saved),
# step (step.succeeded), schedule (schedule.fired: cron, timezone, missed) and
# primitive (primitive.created: type and/or slug). An API key cannot set up run_workflow.
whizzy automations create --json-file rule.json
whizzy automations list
whizzy automations test <id> <runId>
whizzy automations executions --automation <id>

# One downstream run from one exact run. run-source says whether a run page is a
# capability_run or a workflow_run, and which outputs it has.
whizzy automations run-source <runId>
whizzy automations use <runId> --kind capability_run --json-file shot.json

# What an action may run, with each version's inputs, outputs and steps
whizzy automations targets capability document:export-text

# The app's daily budget, shared by every automation in it
whizzy automations budget 20
```

### `whizzy outcomes` — run a published outcome and get its result

```bash
# Find an outcome and see what a run of it takes and returns
whizzy outcomes list                       # your organization's; --marketplace for the marketplace
whizzy outcomes list --search poster --limit 5
whizzy outcomes get product-shot           # inputs (the keys for --input) and declared results
whizzy outcomes versions product-shot      # published versions, newest first
whizzy outcomes get product-shot --outcome-version v2

# Author an outcome: a draft from a JSON file, checked, then published as a version
whizzy outcomes draft create --file draft.json      # { "name", "composition": { "steps", "fields", "results" } }
whizzy outcomes draft validate <draftId>            # lists what stops a publish; exits 1 if anything does
whizzy outcomes draft update <draftId> --expected-revision 1 --file change.json
whizzy outcomes draft publish <draftId> --expected-revision 2   # prints the version to pin
whizzy outcomes draft new-version product-shot      # a draft of a published outcome's next version

# Or start from a description: an operation plans the draft; nothing is published or run
whizzy outcomes draft generate "A poster from a product photo and a headline" --wait
whizzy outcomes operation <operationId> --wait       # the same operation, read later

# Start a run and wait for it: prints status changes, then the result and assets.
# Exits 1 if the run FAILED or was CANCELLED.
whizzy outcomes run product-shot --input prompt="a red bicycle" --input n=2 --wait

# Inputs from a file (each --input overrides a key), a variant, a replay-safe key
whizzy outcomes run product-shot --inputs-json inputs.json --variant square --idempotency-key order-1234

# Machine-readable: {"outcomeRun": {...}, "assets": [...]} with --wait
whizzy outcomes run product-shot -i prompt="a red bicycle" --wait --json

# Give it files: each is uploaded first; repeat a key for a list
whizzy outcomes run multiwave-pledge-packing-manifest -f pledge_lines=lines.csv -f receipts=receipts.csv --wait

# What a run would hold from the balance and whether it would start now; starts nothing.
# Inputs may be incomplete; same --input/--inputs-json/--variant/--app-id as run.
# --outcome-version v2 on run or quote pins an exact published version (latest when omitted).
whizzy outcomes quote product-shot -i prompt="a red bicycle"   # --json for {"quote": {...}}

# A run started elsewhere
whizzy outcomes status <runId>
whizzy outcomes assets <runId>
```

- `draft generate` prints the draft it made, whether it can be published, and what stops it.
  Without `--wait` it prints the operation id and returns at once. It exits 1 when planning failed.
- `draft update` and `draft publish` need `--expected-revision`, the revision you last read. If
  the draft has changed since, nothing is written and the command prints the current revision.
  The key needs the `outcomes.write` scope, and `outcomes.publish` to publish.
- `--input key=value` takes the outcome's unlocked `fieldKey`s. The value is
  parsed as JSON when it parses (`n=2` → 2, `hd=true` → true), else kept as a
  string; quote it to force a string (`zip='"02134"'`).
- `--wait` polls every `--interval` ms (default 2000) up to `--timeout` ms
  (default 600000). Without it, `run` prints the run id and returns.
- Insufficient balance prints the error code and the link to add ACU.
- `quote` prints the estimated ACU and its source, the available balance, whether
  the run can start now and, if not, the refusal code (e.g. `INSUFFICIENT_BALANCE`).
  One credit is one ACU.
- Goes through `@whizurai/sdk-js` (`client.outcomes`).

#### Interactive outcome runs

An interactive outcome runs as item invocations you authorize one command at a
time (platform doc: whizai-platform `docs/interactive-outcome-runs.md`).

```bash
# Review as you go: only the first step (the plan) is authorized
whizzy outcomes run interactive-five-shot-story -i idea="a fox learns to fly" --execution-policy review

# Items, every slot's chosen version and freshness, next actions, spend
whizzy outcomes workspace <runId>          # --json for the full workspace

# One command; prints {"result": ..., "workspace": ...}
whizzy outcomes command <runId> --json '{"action":"generate","operation":"image","targets":[{"itemId":"<itemId>"}]}'
whizzy outcomes command <runId> --json '{"action":"finish_remaining","expectedControlRevision":3,"preview":true}'
whizzy outcomes command <runId> --json '{"action":"pause","expectedControlRevision":3}' --client-action-id pause-0001
```

- `--json` takes one `InteractiveCommand` (`@whizurai/types`): `apply_edit`,
  `choose_version`, `generate`, `regenerate_item`, `regenerate_plan`,
  `replace_plan`, `finish_remaining`, `revise`, `pause`, `cancel`, `retry`.
- A `clientActionId` is generated unless you pass `--client-action-id`
  (previews send none). Reusing your own key replays the original result.
- A stale command (409 `STATE_CHANGED` and friends) prints the code and the
  current control revision; re-read the workspace and send it again.

##### Revise a finished result

A finished (`SUCCEEDED`) interactive run is revised in a revision run. `status`
shows `Revisable: yes` when it can be.

```bash
# Open a revision (or get the one already open): prints the new run id
whizzy outcomes revise <runId>             # --json for {"outcomeRun": ..., "statusUrl": ..., "workspace": ...}
whizzy outcomes workspace <revisionRunId>

# Preview the edits: writes nothing; result.preview is the plan (affected, retained, work, estimateAcu)
whizzy outcomes command <revisionRunId> --json '{"action":"revise","expectedControlRevision":3,"preview":true,"edits":[{"itemId":"<itemId>","slot":"description","expectedRevisionId":"<revisionId>","fields":{"<field>":"<new value>"}}]}'

# Apply them and authorize exactly that work, within a cap
whizzy outcomes command <revisionRunId> --json '{"action":"revise","expectedControlRevision":3,"budgetAcu":40,"edits":[...]}'
```

- `revise` takes 1 to 50 edits, at most one per slot. A run input is
  `"itemId":""`, `"slot":"input:<fieldKey>"`, `"fields":{"value":"..."}`.
- `revise <runId>` is 409 `NOT_REVISABLE` for a run that has not succeeded and
  404 `not_available` where revisions are not enabled.
- `status` and `workspace` show `Revises: <runId>` on a revision run. A workspace
  that returns named results instead of one assembled video lists them under
  `Results:`.


```bash
# Generate a spec template from schema
whizzy generate image.edit

# Save to file and edit before running
whizzy generate image.edit > spec.json

# Pre-fill flags into the spec
whizzy generate video.generate \
  --input frame.png \
  --prompt "slow push in" \
  --duration 5 \
  --provider kieai \
  --model kling-v2-6 > spec.json

# Execute the saved spec
whizzy run spec.json
```

### `whizzy watch` — attach to an existing run

```bash
whizzy watch run_abc123

# Output JSON on completion
whizzy watch run_abc123 --json
```

## Shared flags

These flags work across `run`, `generate`, and related commands:

| Flag | Description |
|---|---|
| `--input <asset>` | Primary asset: local file, URL, `asset_id:xxx`, or `artifact_id:xxx` |
| `--ref <asset>` | Reference asset |
| `--mask <asset>` | Mask asset |
| `--prompt <text>` | Prompt text |
| `--provider <name>` | Provider override (routing detail, not command taxonomy) |
| `--model <name>` | Model override |
| `--duration <n>` | Duration in seconds (video) |
| `--aspect <ratio>` | Aspect ratio e.g. `16:9` |
| `--size <value>` | Output size e.g. `1024x1024` |
| `--seed <n>` | Random seed |
| `--async` | Submit and return immediately |
| `--watch` | Stream progress until completion |
| `--dry-run` | Print resolved spec without submitting |
| `--json` | Output raw JSON result to stdout |
| `--output <path>` | Directory or file for downloaded artifacts |
| `--download` | Auto-download artifacts on completion |
| `--idempotency-key <key>` | Deduplication key |
| `--webhook-url <url>` | Callback URL on completion |
| `--meta <key=value>` | Metadata pair (repeatable) |

## Platform admin commands

```bash
whizzy auth login / logout / status / set-key / set-url
whizzy project list / create / show / delete
whizzy usage stats / realtime / cost / alerts
whizzy scaffold list / create
whizzy proxy start
```

## License

MIT

### Private processing storage

Applications enabled for private processing can verify storage before sending inputs or spending processing credits. `GET /v1/files/privacy` requires the application's API key and read permission; it returns `storage.access = private-signed-v1`, `ready = true`, and `grantSeconds`. Unavailable or unconfigured storage fails with 409/503. Uploads opt in with `storageAccess: private`; capability runs use `runFlags.storageAccess: private`, and synchronous image requests use `metadata.storageAccess: private`. Private URLs are bounded grants: keep identifiers and fetch through authenticated file access rather than publishing grants. Other runs retain their existing storage policy.

```sh
whizzy files privacy --json
whizzy files upload pet.png --private
```
