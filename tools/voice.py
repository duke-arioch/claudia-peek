"""Writes everything Claudia says: sounds/<name>.wav, cut from the two performances in tools/takes.

Her own voice lives in its maker's accounts and is not shared (claudia.gallery/use), so this is not a copy of
it. It is an original voice that Qwen3-TTS VoiceDesign (Apache 2.0) made from the description below, then given
more body and air without moving its pitch. The lines for a wait start with the chime. A boop answers at once.

    python tools/voice.py [--out sounds]    needs numpy, scipy, soundfile
    python tools/voice.py --perform DIR     performs anew with the model in DIR; needs qwen-tts and a GPU
"""
import argparse
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.ndimage import gaussian_filter1d
from scipy.signal import butter, resample_poly, sosfiltfilt

ROOT = Path(__file__).parent.parent
TAKES = ROOT / 'tools' / 'takes'

VOICE = (
    'An adult American woman in her late twenties. A soft, breathy, close-to-the-microphone voice with a warm, full '
    'low-mid body and an airy top end. She is an amused storyteller who knows a secret and plays along. Mischievous '
    'and flirtatiously dry, lively pitch that lifts and then drops, lightly laughing under the words, intimate and '
    'unhurried, with comic timing.'
)
SEED = 1
SCRIPTS = {
    'wait': "Hey, you... got a second?\n\nTag! You're it.\n\nMirror, mirror, on the wall... this one is your call.",
    'boop': "Oh! Boop.\n\nHey! That's my nose.\n\nAgain? Really?\n\nOkay, fine. One more.",
}
# Where each line stands in its take, in seconds. A new performance needs new ones.
CUTS = {
    'wait': {'got-a-second': (0.0, 2.8), 'tag': (3.1, 5.4), 'mirror': (5.4, 10.24)},
    'boop': {'boop': (0.0, 1.9), 'boop-nose': (2.05, 5.05), 'boop-again': (5.1, 7.5), 'boop-fine': (7.7, 9.68)},
}

# How her spoken lines in FABLE share their energy, in dB for each band of Hz.
BANDS = [(180, 350), (350, 700), (700, 1200), (1200, 2000), (2000, 3200), (3200, 5000), (5000, 8000)]
HER = np.array([-2.45, -6.35, -9.25, -14.9, -18.1, -18.4, -17.1])
MATCH, BODY_DB = 0.85, 3
RATE, SPEECH_DB, CHIME_LEAD = 22_050, -17, 0.72
WINDOW, HOP = 1024, 256


def perform(model_dir):
    import torch
    from qwen_tts import Qwen3TTSModel

    model = Qwen3TTSModel.from_pretrained(model_dir, device_map='cuda:0', dtype=torch.bfloat16, attn_implementation='sdpa')
    TAKES.mkdir(exist_ok=True)
    for name, text in SCRIPTS.items():
        torch.manual_seed(SEED)
        waves, rate = model.generate_voice_design(text=text, language='English', instruct=VOICE)
        sf.write(TAKES / f'{name}.wav', np.asarray(waves[0]), rate)


def decibels(power):
    return 10 * np.log10(np.maximum(power, 1e-12))


def fuller(x, rate):
    shape = np.hanning(WINDOW)
    padded = np.pad(x, WINDOW)
    starts = range(0, len(padded) - WINDOW, HOP)
    spectra = np.array([np.fft.rfft(shape * padded[i:i + WINDOW]) for i in starts])
    hertz = np.fft.rfftfreq(WINDOW, 1 / rate)
    power = np.abs(spectra) ** 2
    spoken = power[power.sum(1) > np.percentile(power.sum(1), 50)]
    share = np.array([spoken[:, (hertz >= low) & (hertz < high)].sum() for low, high in BANDS])
    octave = np.log2(np.maximum(hertz, 40))
    gain = np.interp(octave, [np.log2(low * high) / 2 for low, high in BANDS], np.clip((HER - decibels(share / share.sum())) * MATCH, -7, 9))
    gain = gaussian_filter1d(gain + BODY_DB * np.exp(-((octave - np.log2(300)) / 0.7) ** 2), 3)
    y, weight = np.zeros(len(padded)), np.zeros(len(padded))
    for i, spectrum in zip(starts, spectra * 10 ** (gain / 20)):
        y[i:i + WINDOW] += shape * np.fft.irfft(spectrum, WINDOW)
        weight[i:i + WINDOW] += shape ** 2

    return (y / np.maximum(weight, 1e-3))[WINDOW:-WINDOW]


def hush(y, rate):
    """The lift at the top lifts the recording's own hiss too, so the top closes wherever she makes no sound."""
    top = sosfiltfilt(butter(4, 3500, 'high', fs=rate, output='sos'), y)
    level = decibels(sosfiltfilt(butter(2, 25, fs=rate, output='sos'), y * y))
    level -= level.max()

    return (y - top) * (0.05 + 0.95 * np.clip((level + 58) / 12, 0, 1)) + top * (0.02 + 0.98 * np.clip((level + 46) / 14, 0, 1))


def trim(x, rate, before=0.05, after=0.15):
    level = np.sqrt(np.convolve(x * x, np.ones(rate // 100) / (rate // 100), 'same'))
    heard = np.flatnonzero(level > level.max() * 10 ** (-38 / 20))
    x = x[max(0, heard[0] - int(before * rate)):heard[-1] + int(after * rate)].copy()
    fade = int(0.02 * rate)
    x[:fade] *= np.linspace(0, 1, fade)
    x[-fade:] *= np.linspace(1, 0, fade)

    return x


def leveled(x):
    loud = np.abs(x) > np.abs(x).max() * 0.05
    x = x * 10 ** (SPEECH_DB / 20) / np.sqrt(np.mean(x[loud] ** 2))

    return np.tanh(x / 0.7) * 0.7


def build(out):
    chime, _ = sf.read(ROOT / 'sounds' / 'chime.wav')
    lead = int(CHIME_LEAD * RATE)
    for take, cuts in CUTS.items():
        x, rate = sf.read(TAKES / f'{take}.wav')
        x = hush(fuller(x, rate), rate)
        for name, (start, end) in cuts.items():
            line = leveled(resample_poly(trim(x[int(start * rate):int(end * rate)], rate), RATE, rate))
            if take == 'wait':
                line = np.pad(line, (lead, 0))
                ring = min(len(chime), len(line))
                line[:ring] += 0.6 * chime[:ring] * np.clip(np.linspace(2.2, 0, ring), 0, 1)
            sf.write(out / f'{name}.wav', line, RATE, subtype='PCM_16')
            print(f'{name}: {len(line) / RATE:.2f} s, peak {np.abs(line).max():.2f}')


parser = argparse.ArgumentParser()
parser.add_argument('--perform', metavar='DIR')
parser.add_argument('--out', type=Path, default=ROOT / 'sounds')
args = parser.parse_args()
if args.perform:
    perform(args.perform)
args.out.mkdir(parents=True, exist_ok=True)
build(args.out)
