"""読み上げ音声（任意）

VOICEVOX（無料の読み上げソフト）をパソコンで起動しておくと、その音声を使います。
起動していなければ字幕のみの動画になります。
VOICEVOX の音声を公開するときは、話者ごとの利用規約とクレジット表記（例: VOICEVOX:ずんだもん）に従ってください。
"""
from __future__ import annotations
import wave


def wav_seconds(path: str) -> float:
    with wave.open(path, "rb") as w:
        return w.getnframes() / float(w.getframerate())


def voicevox_available(url: str) -> bool:
    import requests
    try:
        return requests.get(f"{url}/version", timeout=2).status_code == 200
    except requests.RequestException:
        return False


def synth_voicevox(text: str, out_path: str, url: str, speaker: int) -> float:
    """1文を WAV にして、長さ（秒）を返す。"""
    import requests
    q = requests.post(f"{url}/audio_query", params={"text": text, "speaker": speaker}, timeout=30)
    q.raise_for_status()
    r = requests.post(f"{url}/synthesis", params={"speaker": speaker}, json=q.json(), timeout=120)
    r.raise_for_status()
    with open(out_path, "wb") as f:
        f.write(r.content)
    return wav_seconds(out_path)
