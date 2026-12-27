# Krikbuzz Live

A live cricket match centre. A simulated match between Chennai and Mumbai runs all the time, and everyone watching gets each ball at once. You can predict the next over, chat with other fans and ask questions about the match.

Try it here: https://krikbuzz-live-n0l8.onrender.com
The free server sleeps when idle, so give it a minute the first time.

**Fan login:** fan@test.com / fan12345
**Admin login:** admin@test.com / ADD-YOUR-DEMO-ADMIN-PASSWORD

![Login page]<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/43c4dcba-7832-44bd-98d2-7bee181eaadb" />

![Live match]<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/73c428fb-0ae3-4d79-bf37-e7b649574730" />


## Running it on your machine

You need Node 24.

    npm install
    cp .env.example .env
    node --env-file=.env server.js

Then open http://localhost:3000. Put your LLM key in `GROQ_API_KEY` (I ended up using OpenRouter, the name stayed). Also set `SECRET` and the admin email and password.

Tests: `node --test`
50-client check: `node load.js <url>`

## Workflow

```mermaid
flowchart TD
  A[Server bowls a ball every 2.5 s] --> B[Save it with a sequence number]
  B --> C[Send it to all browsers over WebSocket]
  C --> D[Score and feed update]
  B --> E[Ask the LLM for commentary]
  E --> F[Send commentary when it arrives]
  C --> G{Over finished?}
  G -- Yes --> H[Score predictions and update leaderboard]
  G -- No --> A
  H --> A
```

## Built with

Node.js 24, Express, ws (WebSocket), SQLite (`node:sqlite`), plain HTML, CSS and JavaScript with a canvas background, OpenRouter for AI, hosted on Render.

## Folder structure

    krikbuzz-live/
    ├── server.js              backend: login, match, API, WebSocket, AI
    ├── load.js                50-client check
    ├── package.json
    ├── package-lock.json
    ├── .env.example           sample settings
    ├── .gitignore
    ├── README.md
    ├── ARCHITECTURE.md        design notes
    ├── public/
    │   └── index.html         login page and match page
    ├── test/
    │   └── contract.test.js   API tests
    └── docs/
        ├── login.png
        └── score.png

## How it works

The server bowls a ball every 2.5 seconds, saves it with a sequence number and pushes it to every connected browser over a WebSocket. If your network drops, the browser reconnects with the last number it saw and the server sends what you missed.

AI commentary is requested after the ball has already gone out, so a slow model never delays the score. For "Ask the match", the model only works out what you're asking. The numbers themselves come from the database, so it can't make them up.

Most of the backend is in `server.js`, the whole frontend is `public/index.html`, and the design notes are in `ARCHITECTURE.md`.

## What's missing

- No Redis, so it runs as a single server.
- No innings summary or bonus features.
- Only API contract tests, no separate unit tests.
- The free host wipes the database on restart.
- The free AI quota runs out quickly. After that you see plain commentary, and chat moderation falls back to a small word list.

With 100,000 fans the single WebSocket server would be the first thing to break. I'd run several behind Redis pub/sub and move to Postgres.

## AI usage

Claude (Anthropic) wrote the code, tests and documentation, including this README, from my prompts. I set up the keys and environment, ran and tested the app, chose the design and deployed it.
