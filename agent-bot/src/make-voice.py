"""Records the drone's fixed lines with Kokoro-82M (Apache-2.0) into agent-bot/voice/.

Visitors only download these small MP3s, never the model. Run it again after
changing a line, then raise the ?v= number in index.html.

    pip install kokoro-onnx soundfile        (ffmpeg must be installed too)
    Download kokoro-v1.0.onnx and voices-v1.0.bin into this folder from
    https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0
    python make-voice.py
"""
import pathlib
import subprocess
import tempfile

import soundfile
from kokoro_onnx import Kokoro

HERE = pathlib.Path(__file__).parent
OUT = HERE.parent / 'voice'
VOICE, SPEED = 'am_michael', 1.0

# The model guesses names wrong, so these are spelled out in sounds (IPA).
SAY = {
    'Prahlad': 'pɹəhlˈɑːd',
    'Gurgaon': 'ɡʊɹɡˈaʊn',
}
# file name: (line, longest it may last). The show moves on by itself, see STORY in hologram.js.
LINES = {
    'hello': ("Hi! I'm Prahlad's AI agent. Ask me about his work, projects, or skills.", 8),
    'face': ('Meet Prahlad Singh, a full-stack developer who builds products from start to finish.', 6.6),
    'number': ('He has shipped more than twenty projects.', 3.4),
    'globe': ("He's based in Gurgaon, India. Pick a project to open it.", 8),
}


def phonemes(engine, text):
    """Swaps each hard name for a plain stand-in, then puts the right sounds back."""
    for name, sounds in SAY.items():
        guess = engine.tokenizer.phonemize(name, 'en-us').strip()
        if name in text:
            said = engine.tokenizer.phonemize(text, 'en-us')
            assert guess in said, f'{name} is said differently inside this line: {said}'
            yield guess, sounds


def main():
    engine = Kokoro(str(HERE / 'kokoro-v1.0.onnx'), str(HERE / 'voices-v1.0.bin'))
    OUT.mkdir(exist_ok=True)
    for name, (text, longest) in LINES.items():
        said = engine.tokenizer.phonemize(text, 'en-us')
        for guess, sounds in phonemes(engine, text):
            said = said.replace(guess, sounds)
        audio, rate = engine.create(said, voice=VOICE, speed=SPEED, is_phonemes=True)
        seconds = len(audio) / rate
        print(f'{name}: {seconds:.1f}s  {said}')
        assert seconds <= longest, f'"{name}" lasts {seconds:.1f}s; keep it under {longest}s'
        with tempfile.NamedTemporaryFile(suffix='.wav') as wav:
            soundfile.write(wav.name, audio, rate)
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', wav.name, '-af', 'loudnorm=I=-17:TP=-2', '-ac', '1', '-ar', '24000',
                            '-b:a', '48k', '-map_metadata', '-1', str(OUT / f'{name}.mp3')], check=True)


if __name__ == '__main__':
    main()
