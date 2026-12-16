# SingingTeacher

A personal experiment in learning to sing, and eventually to harmonize, with an AI teacher.
Pitch is measured by code in the browser; models are there to teach, not to be the tuner.

**So far:** a hearing test that checks how well audio models judge a sung note, with and without the measured pitch.

## Run it

1. `cp .env.example .env` and add your OpenRouter key.
2. `python3 server.py`, then open http://localhost:8765 and allow the microphone.

Each take goes to three models, with and without measured pitch (6 calls). Takes and replies are saved in `results/`.
`node test_pitch.js` checks the pitch detector.

## Use it from your phone (Tailscale)

Set `TAILNET_HOST` in `.env`, then `tailscale serve --bg --https=8765 http://127.0.0.1:8765`
and open `https://<that name>:8765`.
