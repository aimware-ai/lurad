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

## Targets

`targets` may be empty (a workspace-only exercise such as `files-lab`) and lists at most 16
machines. A target with `"system": true` runs with a looser profile (its own `/tmp` tmpfs and
no read-only root, cap-drop or no-new-privileges), because images that need a real init or a
running `sshd` — like `ssh-target` — cannot start under the hardened defaults. Use it only for
images that genuinely need it; ordinary targets stay hardened.

## Workspace seeding

An optional `workspace/` folder is copied into the student's working directory
(`/home/student/work`) when the lab starts, preserving its tree. Files under a `bin/` folder and
any `*.sh` are made executable; everything else is read/write but not executable. Limits: at most
2000 files, 16 MiB total, 12 directories deep.

An optional `setup.sh` next to `exercise.json` runs once in the workspace, as the `student` user,
after the files are copied (300 s timeout). Use it for things that should not be committed as
static files: generated logs, a git repository with history, or large fixtures. If it exits
non-zero the lab is torn down.

## Example layout

```
web-lab/
  exercise.json
  workspace/
    wordlists/web-paths.txt
files-lab/
  exercise.json
  setup.sh                 # builds logs and a git repo at lab start
  workspace/
    challenge/encoded.txt
    scanner/ports.js       # a small project with failing tests to fix
```

Eval tasks that use these exercises live in `evals/tasks`. Flags baked into the deliberately
vulnerable images are fixed per image so a task's checks can match them.
