# Krikbuzz Live
A real-time cricket match centre: live score, ball-by-ball feed, over predictions, leaderboard, fan chat and "Ask the match".

**Live:** https://krikbuzz-live-n0l8.onrender.com (free host: the first load can take about a minute)
## Screenshots
### Login
![Login page](docs/login.png)
### Live match
![Live score](docs/score.png)
## Test logins
| Role | Email | Password |
|---|---|---|
| Fan | fan@test.com | fan12345 |
| Admin | admin@test.com | ADD-YOUR-DEMO-ADMIN-PASSWORD |

## Tech stack
Node.js 24, Express, `ws` (WebSocket), SQLite (`node:sqlite`), plain HTML/CSS/JavaScript, an OpenAI-compatible LLM API (OpenRouter).

## How to use
1. Open the site, then sign up or log in.
2. Watch the score and the ball-by-ball feed update by themselves.
3. Pick 0-5, 6-10 or 11+ for the next over. You get 10 points if right, 3 if one bucket off.
4. Chat with other fans (5 messages per 10 seconds; abuse is blocked).
5. Ask: score, run rate, top scorer, top wicket taker, sixes or fours.

## Run locally
    npm install
    cp .env.example .env        (Windows: copy .env.example .env)
    node --env-file=.env server.js

Open http://localhost:3000

| Variable | Meaning |
|---|---|
| GROQ_API_KEY | LLM API key (an OpenRouter key; the name is historical) |
| SECRET | Signs login tokens |
| ADMIN_EMAIL, ADMIN_PASSWORD | Admin account created at startup |
| PORT, DB | Optional port and database file |

## Workflow
```mermaid
sequenceDiagram
  participant S as Simulator
  participant D as SQLite
  participant C as Clients
  participant L as LLM
  S->>D: store ball (new seq)
  S->>C: WebSocket "ball" + score
  S->>D: if over ended, score predictions
  S-->>L: ask for commentary (not awaited)
  L-->>C: WebSocket "commentary"
```

## Code structure
    server.js              backend: auth, AI, match engine, API, WebSocket
    public/index.html      web client
    test/contract.test.js  contract tests
    load.js                50-client realtime check
    ARCHITECTURE.md        diagram, data model, trade-offs

## Code explanation (server.js)
| Part | What it does |
|---|---|
| Table setup | Creates `users`, `balls`, `preds`, `chat`. A unique key on predictions stops doubles. |
| `hash`, `same` | Salted scrypt password hashes, compared in constant time. |
| `session`, `sign` | Builds a 24-hour token signed with HMAC and `SECRET`. |
| `auth` | Checks the token and loads the user; otherwise 401. |
| `llm` | Calls the LLM with a timeout; returns null on failure so the app keeps working. |
| `position` | Works out the next cycle, innings and over from the last stored ball. |
| `openOver` | The first over with no balls yet: the only one open for prediction. |
| `score` | Runs, wickets, overs (legal balls only) and run rate. |
| `bowl` | Picks striker and bowler, creates a random outcome, saves it, broadcasts it, scores predictions, requests commentary. |
| `ask` | The LLM (or a keyword match) picks an intent; database queries produce every number. |
| WebSocket handler | Sends balls after `since`, then adds the client. It is synchronous, so no ball is missed. |
| `setInterval(bowl, 2500)` | Keeps the demo match running forever. |

### Web client
It logs in with `/api/auth`, keeps the token, opens `/ws?matchId=demo&since=<seq>` and draws each ball. If the socket closes, it reconnects with the last `seq` it saw. Match state and leaderboard refresh every 3 seconds.

## Match rules
5 overs per innings, 2 innings, one ball every 2.5 seconds. A wide adds 1 run and is not a legal ball. An innings ends at 30 legal balls or 10 wickets, then the match loops.

## API
| Method | Path | Auth |
|---|---|---|
| GET | /api/health | - |
| POST | /api/auth/signup, /api/auth/login | - |
| GET | /api/matches, /api/matches/demo/balls?since= | - |
| GET | /api/matches/demo/leaderboard | - |
| POST | /api/matches/demo/predictions, /chat, /ask | Bearer |
| POST | /api/matches/demo/simulate | Admin |
| WS | /ws?matchId=demo&since= | - |

## Testing
    node --test
    node load.js https://krikbuzz-live-n0l8.onrender.com

## Feature status
| Item | Status |
|---|---|
| Auth and roles, live feed, WebSocket replay | Done |
| Predictions, leaderboard | Done |
| Chat, rate limit, moderation | Done (word list only if the LLM fails) |
| AI commentary and Ask | Done (plain line when the LLM quota is used up) |
| UI quality | Partial |
| Redis scaling, innings summary, bonus, unit tests | Not done |

## Known limitations
- SQLite is wiped when the free host restarts.
- Free LLM quota is small.
- Single server process; chat history is not replayed after a reload.
- No rate limit on login attempts.

## At 100,000 fans
The single WebSocket process fails first. Next: multiple instances with Redis pub/sub, Postgres, batched chat.

## AI usage log
Claude (Anthropic) wrote the server, web client, tests, load script and documentation from my prompts. I set up the environment and API keys, ran and tested the app, chose the design and deployed it.
