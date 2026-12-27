"""Render a local fixed-tempo set, keeping only one track and a fade in memory."""
import json
import math
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import os

import numpy as np

RATE = 48000
FF = ["ffmpeg", "-nostdin", "-v", "error", "-threads", "1"]


def seconds(beats, bpm):
    return beats * 60 / bpm


def decode(path, offset, speed, count):
    # Deck-style speed change. Resample both channels together to keep phase.
    args = FF + ["-protocol_whitelist", "file", "-ss", str(offset), "-i", str(path),
                 "-vn", "-map", "0:a:0", "-ac", "2", "-af",
                 f"aresample={RATE},asetrate={round(RATE * speed)},aresample={RATE}",
                 "-t", str(count / RATE + .15), "-f", "f32le", "pipe:1"]
    proc = subprocess.run(args, capture_output=True, timeout=180)
    if proc.returncode or len(proc.stdout) < count * 8:
        raise ValueError("Source too short or unreadable")
    x = np.frombuffer(proc.stdout, dtype="<f4", count=2 * count).reshape(-1, 2).copy()
    rms = np.sqrt(np.mean(x * x))
    if not np.isfinite(rms) or rms < .001:
        raise ValueError("Invalid or silent source")
    x *= min(.108 / rms, .8 / np.max(np.abs(x)))
    return x


def profile(x, bars, title, bpm, start, fade):
    # Locate sustained changes in low-frequency energy on the prepared bar grid.
    blocks = x[:len(x)//192 * 192].reshape(-1, 192, 2)
    bass = np.mean(blocks, axis=(1, 2))
    levels = np.sqrt(np.mean(blocks**2, axis=(1, 2)))
    bands = np.array([np.sqrt(np.mean(b*b)) for b in np.array_split(bass, bars)])
    bands /= max(.00001, np.mean(bands))
    candidates = []
    for i in range(max(fade + 4, 8), bars - fade - 4):
        diff = float(np.mean(bands[i:i+4]) - np.mean(bands[i-4:i]))
        if diff > .45 and np.mean(bands[i:i+4]) > .75:
            candidates.append((diff, i))
    changes = []
    for diff, i in sorted(candidates, reverse=True):
        hit = start + seconds(i * 4, bpm)
        if all(abs(hit - c["hit"]) >= seconds(64, bpm) for c in changes):
            changes.append(dict(start=hit-seconds(24, bpm), hit=hit, lift=round(38*diff)))
        if len(changes) == 3:
            break
    wave = [round(100*float(b.mean())/float(levels.max())) for b in np.array_split(levels, 96)]
    meter = [min(100, round(500*float(b.mean()))) for b in np.array_split(levels, round(len(x)*5/RATE))]
    return dict(title=title, wave=wave, duration=len(x)/RATE, bpm=bpm, beatOffset=0, meter=meter), changes


def render(manifest, dest):
    spec = json.loads(manifest.read_text())
    bpm, fade, tracks = spec["bpm"], spec["fadeBars"], spec["tracks"]
    if not (50 <= bpm <= 220 and isinstance(fade, int) and 1 <= fade <= 64 and 2 <= len(tracks) <= 200):
        raise ValueError("Check BPM, overlap and track count")
    if dest.exists():
        raise ValueError("Use a fresh output directory")
    dest.parent.mkdir(parents=True, exist_ok=True)
    starts, displays, changes = [], [], []
    bar = seconds(4, bpm)
    cursor = 0
    tail = None
    with TemporaryDirectory(dir=dest.parent) as raw:
        folder = Path(raw)
        audio = folder / "bed.mp3"
        with subprocess.Popen(FF + ["-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "pipe:0",
                                    "-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", "256k",
                                    str(audio)], stdin=subprocess.PIPE) as out:
            for i, track in enumerate(tracks):
                path = manifest.parent / track["file"]
                bars, offset, title = track["bars"], track["offset"], track["title"]
                speed = bpm / track["bpm"]
                if (not path.is_file() or path.is_symlink() or path.suffix.lower() not in
                    (".wav", ".flac", ".mp3", ".aif", ".aiff", ".m4a", ".ogg", ".opus") or
                    not isinstance(bars, int) or not 2*fade+1 <= bars <= 512 or bars*bar > 900 or
                    not .8 <= speed <= 1.2 or not math.isfinite(offset) or offset < 0 or
                    not isinstance(title, str) or not 0 < len(title) <= 48):
                    raise ValueError(f"Check track {i+1}")
                frame = lambda p: round(p * bar * RATE)
                start = frame(cursor)
                end = frame(cursor + bars)
                starts.append(start / RATE)
                print(f"Preparing {i+1}/{len(tracks)} at {start/RATE:.3f}s", flush=True)
                x = decode(path, offset, speed, end-start)
                display, hits = profile(x, bars, title, bpm, start/RATE, fade)
                displays.append(display)
                changes.extend(hits)
                if tail is not None:
                    n = len(tail)
                    phase = np.linspace(0, math.pi/2, n, dtype=np.float32)[:, None]
                    x[:n] *= np.sin(phase)
                    x[:n] += tail * np.cos(phase)
                else:
                    x[:RATE] *= np.linspace(0, 1, RATE)[:, None]
                cursor += bars - fade
                stop = frame(cursor) - start
                if i == len(tracks)-1:
                    stop = len(x)
                    n = min(stop, RATE*6)
                    x[-n:] *= np.linspace(1, 0, n)[:, None]
                tail = x[stop:].copy()
                np.clip(x[:stop], -.87, .87, out=x[:stop])
                out.stdin.write(memoryview(x[:stop]).cast("B"))
                del x
        if out.returncode:
            raise RuntimeError("Audio encoding failed")
        data = dict(length=end/RATE, fade=fade*bar, starts=starts, displays=displays,
                    changes=sorted(changes, key=lambda c: c["hit"]))
        (folder/"set.json").write_text(json.dumps(data, allow_nan=False))
        folder.rename(dest)
        print("Completed", end/RATE, "seconds with", len(changes), "candidate changes")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: python3 scripts/render-set.py MANIFEST.json OUTPUT_DIRECTORY")
    os.umask(0o077)
    render(Path(sys.argv[1]), Path(sys.argv[2]))
