# Lab exercises (`labs/exercises`)

One folder per exercise, named by its id, holding `exercise.json`:

```json
{
  "id": "hello-lab",
  "title": "Hello lab",
  "summary": "Find the services running on the target host.",
  "attackBox": { "image": "attack-box" },
  "targets": [{ "name": "target", "image": "hello-target" }],
  "scope": [{ "host": "target", "ports": [8080] }]
}
```

`attackBox.image` and each target's `image` name a folder in `labs/images`. Target names are
the hostnames the attack box sees. `scope` lists what the agent may touch; the Lab Controller
checks that it names only the exercise's targets, and the policy plugin enforces it per call.
Tasks, checks and skill files arrive in Phase 3.
