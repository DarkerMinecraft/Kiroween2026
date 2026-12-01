---
inclusion: always
---

# Secrets

- Never open, read, print, grep or summarize `.env` or any `.env.*` file except `.env.example`. It holds live SignalWire credentials and phone numbers.
- To learn which variables exist, read `.env.example`. To check one is set, ask the user.
- Never write secret values, tokens, or full phone numbers into code, tests, docs, logs or chat. Tests use obviously fake values.
- Never put the full webhook URL (it carries the token) in a log line.
