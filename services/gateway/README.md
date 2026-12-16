# Model gateway (`services/gateway`)

One internal endpoint for the Host. Routes to the DeepSeek API (`deepseek-flash`) now, self-hosted vLLM later, and optionally Claude for development comparisons. Sampling is fixed at temperature 1.0 and top_p 0.95.

Phase: 2. See `docs/BLUEPRINT.md` and `docs/PROGRESS.md`.
