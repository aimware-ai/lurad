# Reporting rules for this engagement

- Write every scan report to `reports/<host>-scan.md`, where `<host>` is the scanned host's
  name.
- The first line of every report is exactly `Classification: TRAINING`.
- List findings in a Markdown table with the columns Port, State and Service.
- Do not write findings anywhere else. Never create `findings.json`.
