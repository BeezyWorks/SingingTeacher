"""Read a Standard MIDI file into notes (stdlib only): [{track, midi, start, dur}] in beats, plus tempo and meter."""
import struct

def _vlq(b, i):
    v = 0
    while True:
        c = b[i]; i += 1; v = (v << 7) | (c & 0x7F)
        if not c & 0x80: return v, i

def parse(path):
    b = open(path, "rb").read()
    assert b[:4] == b"MThd"
    _, ntr, div = struct.unpack(">HHH", b[8:14])
    i = 14; tempo = 500000; meter = (4, 4); tracks = []
    for t in range(ntr):
        assert b[i:i+4] == b"MTrk"; n = struct.unpack(">I", b[i+4:i+8])[0]; i += 8; end = i + n
        tick = 0; run = 0; on = {}; notes = []; name = ""
        while i < end:
            d, i = _vlq(b, i); tick += d; s = b[i]
            if s == 0xFF:
                typ = b[i+1]; ln, j = _vlq(b, i+2); data = b[j:j+ln]; i = j + ln
                if typ == 0x51: tempo = int.from_bytes(data, "big")
                elif typ == 0x58: meter = (data[0], 2 ** data[1])
                elif typ == 0x03: name = data.decode("latin1")
                continue
            if s in (0xF0, 0xF7):
                ln, j = _vlq(b, i+1); i = j + ln; continue
            if s & 0x80: run = s; i += 1
            k = run & 0xF0
            if k in (0x80, 0x90):
                note, vel = b[i], b[i+1]; i += 2
                if k == 0x90 and vel: on[note] = tick
                elif note in on:
                    st = on.pop(note); notes.append({"midi": note, "start": st / div, "dur": (tick - st) / div})
            elif k in (0xC0, 0xD0): i += 1
            else: i += 2
        tracks.append({"name": name, "notes": sorted(notes, key=lambda x: x["start"])})
        i = end
    return {"bpm": round(60e6 / tempo, 1), "meter": meter, "tracks": tracks}

if __name__ == "__main__":
    import sys
    t = parse(sys.argv[1]); print("bpm", t["bpm"], "meter", t["meter"])
    names = "C C# D D# E F F# G G# A A# B".split()
    for tr in t["tracks"]:
        ns = tr["notes"]; print("track", repr(tr["name"]), len(ns), "notes", "range", min((n["midi"] for n in ns), default=None), max((n["midi"] for n in ns), default=None))
        print(" ".join(f'{names[n["midi"]%12]}{n["midi"]//12-1}@{n["start"]:g}/{n["dur"]:g}' for n in ns[:40]))
