# SingingTeacher

A personal experiment in learning to sing, and eventually to harmonize, with an AI teacher.
Pitch is measured by code in the browser; models are there to teach, not to be the tuner.

See [PLAN.md](PLAN.md) for where this is going.

## So far

- **Lesson 1** (`/lesson1.html`): a calibration lesson. It measures the room and mic, your speaking and comfortable notes and range,
  runs eight pitch-matching notes, and tests blind whether audio models can tell an ordinary, breathy and tight voice apart.
- **Lesson 2** (`/lesson2.html`): find the note. Sing with a guide tone until you land on it, then from memory,
  with points, a streak and three levels of strictness.
- **Lesson 3** (`/lesson3.html`): hold your own. Notes you have missed are tried cold and practised, then you sing
  a fifth or a third above a note that keeps sounding.
- **Hearing test** (`/test.html`): how well models judge one sung note, with and without the measured pitch.

## Run it

1. `cp .env.example .env` and add your OpenRouter key.
2. For the spoken teacher (Kokoro, on your own machine; macOS, Node 20+): `cd tts && npm install`.
   After editing `lesson.json`, delete that line's file in `audio/` and run `node speak.mjs lessons` there.
3. `python3 server.py`, then open http://localhost:8765 and allow the microphone.

Recordings and results are saved in `results/`, which is not committed. `node test_pitch.js` checks the pitch maths.

## Use it from your phone (Tailscale)

Set `TAILNET_HOST` in `.env`, then `tailscale serve --bg --https=8765 http://127.0.0.1:8765`
and open `https://<that name>:8765`.


## The coach (home page)

`/` is now a voice-coach studio: it plans a lesson from what the learner profile says is easy and hard, runs exercises
(siren warm-up, find a note from memory, hold steady, clean starts, five-note scale, harmony ladder), and tracks skills,
XP, streak and spend. Every note has labelled "Your note / Low note / Both" hear buttons (hold to keep sounding; keys 1-3).
Code measures pitch; clean hits get a short remark from the cheap model, misses are sent with the recording to Astra,
which names one physical cue. The older lessons live at `/lessons.html`. Add `?fast` to the URL to shorten every wait (for tests).

## Tunes

`tunes/` (git-ignored, private) holds MIDI files; `tunes.py` turns one into a note list (`python3 tunes.py`), fits it to the
learner's range (put the hard note on an easy pitch), and `studio.py` offers it to the coach as exercises: the hard note
alone, the step into it, holding it, then each line. Lines are scored note by note whatever tempo is sung
(`studio/exercises.js` `alignNotes`, tested by `node test_align.js`); tempo starts slow and rises on hits, and after three
clean takes of the hard line the whole tune moves up a semitone. Add a tune by dropping a MIDI in `tunes/` and a `CATALOG`
entry in `tunes.py`.

## The pitch game

`exGame` in `studio/exercises.js` (drawn by `Roll.drawGame`): your voice is a dot, each note of a tune line is a gate, and you
steer through the gap as it reaches you. Four levels (wide gaps with each note sounding, down to narrow gaps, no guide, full
tempo). Scoring is `gameScorer`, time spent inside the gap per gate (`node test_game.js`). The coach offers an intro game and one per tune.

## Tailoring

Each lesson is planned from the learner profile plus how the last three lessons went (`studio.recent_sessions`). Games and song
lines remember where you got to (`state.difficulty`, `record_difficulty`) and start there. Two cold exercises in a row swap in
an easy win from the plan's `easy_win` before carrying on.
