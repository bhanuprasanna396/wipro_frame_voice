"""Regenerate bundled speech with system libespeak-ng (synchronous retrieval)."""
from array import array
import ctypes as c
from pathlib import Path
import wave

out = Path(__file__).resolve().parents[1] / "public/fixtures"
lib = c.CDLL("libespeak-ng.so.1")
rate = lib.espeak_Initialize(2, 0, None, 0)
samples = array("h")

@c.CFUNCTYPE(c.c_int, c.POINTER(c.c_short), c.c_int, c.c_void_p)
def collect(data, count, events):
    if data and count:
        samples.extend(data[:count])
    return 0

lib.espeak_SetSynthCallback(collect)
for name, sentence in {
    "ask": "What color is the card?",
    "change": "What changed?",
}.items():
    del samples[:]
    raw = sentence.encode()
    lib.espeak_Synth(raw, len(raw) + 1, 0, 1, 0, 1, None, None)
    lib.espeak_Synchronize()
    active = [i for i, v in enumerate(samples) if abs(v) >= 120]
    clip = samples[active[0]:active[-1] + 1]
    pcm = array("h", (clip[min(len(clip)-1, i * rate // 24000)] for i in range(len(clip)*24000//rate)))
    with wave.open(str(out / (name + ".wav")), "wb") as w:
        w.setparams((1, 2, 24000, 0, "NONE", ""))
        w.writeframes(pcm.tobytes())
