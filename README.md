# Krikbuzz Live
Real-time cricket match centre with AI commentary, predictions and fan chat.

## Run
Node 24+.

    npm install
    copy .env.example .env      (macOS/Linux: cp)
    node --env-file=.env server.js

Open http://localhost:3000. Tests: `node --test`

## Design
- Node, Express, `ws`, SQLite (`node:sqlite`).
- Every ball has an increasing `seq`. On connect the server replays balls after `since` and adds the socket in one synchronous block, so nothing is missed or reordered.
- AI commentary is requested after the ball is sent, so the feed never waits.
- Ask the match: the LLM only picks an intent. Numbers come from database queries.
- Predictions lock at the first ball of the over. A database unique key stops duplicates.

## At 100,000 fans
The single WebSocket process fails first (connections and fan-out). Next steps: several instances with Redis pub/sub, batched chat, shared database.

## Limitations
No Redis scaling or innings summary yet. Free LLM limits are low; a plain commentary line is used when the LLM fails. No separate unit tests yet.
