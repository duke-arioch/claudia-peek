"""Writes sounds/chime.wav, the two soft notes Claudia plays when Claude waits on you.

PCM WAV, because that is the only format the desktop app takes from a Windows session.
"""
import math
import struct
import wave
from pathlib import Path

RATE = 22_050
SECONDS = 0.8
PEAK = 0.28
NOTES = ((0.0, 659.26), (0.14, 987.77))


def note(t, hertz):
    if t < 0:
        return 0.0
    attack = min(1.0, t / 0.008)
    tone = math.sin(2 * math.pi * hertz * t) + 0.22 * math.sin(4 * math.pi * hertz * t) * math.exp(-9 * t)

    return attack * math.exp(-6.5 * t) * tone


def sample(i):
    t = i / RATE
    fade = min(1.0, (SECONDS - t) / 0.05)

    return PEAK * fade * sum(note(t - start, hertz) for start, hertz in NOTES)


out = Path(__file__).parent.parent / 'sounds' / 'chime.wav'
samples = [sample(i) for i in range(int(RATE * SECONDS))]
with wave.open(str(out), 'wb') as f:
    f.setnchannels(1)
    f.setsampwidth(2)
    f.setframerate(RATE)
    f.writeframes(b''.join(struct.pack('<h', round(32_767 * s)) for s in samples))
print(f'{out.name}: {out.stat().st_size} bytes, peak {max(map(abs, samples)):.2f}')
