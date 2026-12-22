import json, os, struct, subprocess, sys, threading, wave
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from types import SimpleNamespace

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from shortsmaker import analyze, pipeline, render, script, trends, voice
from shortsmaker.config import DEFAULTS, _merge, init_config, load_config

NOW = datetime(2026, 12, 3, 3, 0, tzinfo=timezone.utc)


def make_cfg(tmp_path, **over):
    cfg = _merge(DEFAULTS, over)
    cfg["video"].update(out_dir=str(tmp_path / "out"), assets_dir=str(tmp_path / "assets"),
                        width=270, height=480, fps=10)
    cfg["script"]["topics_csv"] = str(tmp_path / "topics.csv")
    cfg["trends"]["manual_csv"] = str(tmp_path / "manual.csv")
    (tmp_path / "topics.csv").write_text(script.TOPICS_EXAMPLE, encoding="utf-8-sig")
    return cfg


# ---- 設定 ----
def test_config_init_and_defaults(tmp_path):
    p = str(tmp_path / "c.yaml")
    assert init_config(p) and not init_config(p)
    assert load_config(p) == DEFAULTS
    (tmp_path / "c.yaml").write_text("channel:\n  theme: 歴史の雑学\n", encoding="utf-8")
    cfg = load_config(p)
    assert cfg["channel"]["theme"] == "歴史の雑学" and cfg["channel"]["name"] == DEFAULTS["channel"]["name"]


# ---- 収集 ----
@pytest.mark.parametrize("iso,sec", [("PT45S", 45), ("PT1M5S", 65), ("PT1H", 3600), ("P1DT1S", 86401), ("", 0), ("x", 0)])
def test_parse_duration(iso, sec):
    assert trends.parse_duration(iso) == sec


class FakeYouTube:
    """search → videos → channels の順に、決まった返事を返す"""
    def __init__(self, fail=False):
        self.calls, self.fail = [], fail

    def get(self, url, params=None, timeout=None):
        self.calls.append((url.rsplit("/", 1)[1], params))
        if self.fail:
            return SimpleNamespace(status_code=403, text="", json=lambda: {"error": {"message": "quotaExceeded"}})
        kind = url.rsplit("/", 1)[1]
        if kind == "search":
            data = {"items": [{"id": {"videoId": "a"}}, {"id": {"videoId": "b"}}]}
        elif kind == "videos":
            data = {"items": [
                {"id": "a", "snippet": {"title": "短い", "channelId": "c1", "publishedAt": "2026-12-01T03:00:00Z"},
                 "statistics": {"viewCount": "1000", "likeCount": "50"}, "contentDetails": {"duration": "PT30S"}},
                {"id": "b", "snippet": {"title": "長い", "channelId": "c1", "publishedAt": "2026-12-01T03:00:00Z"},
                 "statistics": {"viewCount": "9"}, "contentDetails": {"duration": "PT3M30S"}}]}
        else:
            data = {"items": [{"id": "c1", "statistics": {"subscriberCount": "200"}}]}
        return SimpleNamespace(status_code=200, json=lambda: data)


def test_fetch_youtube_filters_long_videos_and_adds_subscribers(tmp_path):
    cfg = make_cfg(tmp_path, trends={"youtube_api_key": "k", "keywords": ["x"]})
    fake = FakeYouTube()
    rows, source = trends.collect(cfg, session=fake, now=NOW)
    assert [r["id"] for r in rows] == ["a"]          # 3分30秒の動画は対象外
    assert rows[0]["views"] == 1000 and rows[0]["followers"] == 200 and rows[0]["comments"] == 0
    assert [c[0] for c in fake.calls] == ["search", "videos", "channels"]
    assert fake.calls[0][1]["videoDuration"] == "short" and fake.calls[0][1]["publishedAfter"] == "2026-11-19T03:00:00Z"
    assert "YouTube" in source


def test_fetch_youtube_error_is_reported(tmp_path):
    cfg = make_cfg(tmp_path, trends={"youtube_api_key": "k", "keywords": ["x"]})
    with pytest.raises(RuntimeError, match="quotaExceeded"):
        trends.fetch_youtube(cfg, session=FakeYouTube(fail=True), now=NOW)


def test_manual_csv_is_merged(tmp_path):
    cfg = make_cfg(tmp_path)
    (tmp_path / "manual.csv").write_text(
        "# メモ\nplatform,url,title,views,likes,comments,duration_sec,published_at,followers\n"
        "instagram,https://example.com/r/1,手入力のリール,\"12,000\",300,,20,2026-12-01,\n,,,,,,,,\n", encoding="utf-8-sig")
    rows, source = trends.collect(cfg, now=NOW)
    manual = [r for r in rows if r["platform"] == "instagram"]
    assert len(manual) == 1 and manual[0]["views"] == 12000 and manual[0]["comments"] == 0
    assert "手入力 1 件" in source and "サンプル" in source


# ---- 分析 ----
def test_enrich_metrics():
    r = analyze.enrich([{"title": "t", "views": 1000, "likes": 40, "comments": 10, "followers": 500,
                         "duration_sec": 20, "published_at": "2026-12-01T03:00:00Z"},
                        {"title": "日付なし", "views": 300, "likes": 0, "comments": 0, "followers": 0,
                         "duration_sec": 0, "published_at": ""}], NOW)
    assert r[0]["views_per_day"] == 500 and r[0]["engagement"] == 0.05 and r[0]["breakout"] == 2.0
    assert r[0]["hour_jst"] == 12
    assert r[1]["views_per_day"] == 300 and r[1]["breakout"] is None and r[1]["hour_jst"] is None


def test_analyze_demo_and_report():
    a = analyze.analyze(trends.demo_rows(NOW), "サンプル", NOW)
    assert a["count"] == 12 and a["top_count"] == 4
    views = [t["views_per_day"] for t in a["top"]]
    assert views == sorted(views, reverse=True)
    easy = next(f for f in a["title_features"] if f["name"].startswith("意外性"))
    assert easy["top"] > easy["rest"]
    assert a["best_duration"] == "16〜30秒"
    assert ("雑学", 1) in a["hashtags"]
    assert any("少ない" in n for n in a["notes"])       # 12 本では偶然の差が出る、と必ず断る
    text = analyze.summary_text(a)
    assert "相関" not in text and "勢い上位" in text
    html = analyze.report_html(a)
    assert "相関であって因果ではない" in html and "<table>" in html


def test_analyze_empty_and_escaping():
    a = analyze.analyze([], "なし", NOW)
    assert a["count"] == 0 and analyze.summary_text(a) == "傾向データなし。"
    analyze.report_html(a)
    row = dict(trends.demo_rows(NOW)[0], title="<script>alert(1)</script>")
    assert "<script>" not in analyze.report_html(analyze.analyze([row], "x", NOW))


# ---- 台本 ----
def test_normalize_trims_and_rejects():
    long = "あ" * 50
    s = script.normalize({"title": " 題 名 ", "hashtags": ["#雑学", "雑学", "＃動物 の雑学"], "description": "d",
                          "scenes": [{"caption": long, "narration": ""}, {"caption": "二"}, {"caption": ""}, {"caption": "三"}]})
    assert s["title"] == "題 名" and s["hashtags"] == ["雑学", "動物の雑学"]
    assert len(s["scenes"]) == 3 and len(s["scenes"][0]["caption"]) == script.MAX_CAPTION
    assert s["scenes"][0]["narration"] == s["scenes"][0]["caption"]
    assert script.normalize({"title": "題", "scenes": [{"caption": "一"}]}) is None


def test_template_scripts_skip_used_titles(tmp_path):
    cfg = make_cfg(tmp_path)
    a = analyze.analyze(trends.demo_rows(NOW), "サンプル", NOW)
    first = script.generate_from_topics(cfg, a, [], 2)
    assert [s["topic"] for s in first] == ["シロクマの肌は実は黒い", "タコには心臓が3つある"]
    assert first[0]["scenes"][-1]["caption"] == cfg["channel"]["call_to_action"]
    assert first[0]["scenes"][1]["caption"].startswith("1. ")
    rest = script.generate_from_topics(cfg, a, [s["topic"] for s in first], 5)
    assert [s["topic"] for s in rest] == ["バナナは植物学ではベリーの仲間"]


class FakeClaude:
    def __init__(self, payload=None, stop_reason="end_turn"):
        self.kwargs, self.payload, self.stop_reason = None, payload, stop_reason
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))
        self.messages = SimpleNamespace(create=self._create)

    def _create(self, **kwargs):
        self.kwargs = kwargs
        return SimpleNamespace(stop_reason=self.stop_reason,
                               content=[SimpleNamespace(type="thinking", thinking=""),
                                        SimpleNamespace(type="text", text=json.dumps(self.payload))])


CLAUDE_SCRIPT = {"scripts": [{"title": "富士山の山頂は誰のもの？", "description": "説明", "hashtags": ["雑学"], "check": "出典を確かめる",
                              "scenes": [{"caption": f"場面{i}", "narration": f"読み{i}"} for i in range(5)]}]}


def test_claude_request_shape_and_result(tmp_path):
    cfg = make_cfg(tmp_path)
    fake = FakeClaude(CLAUDE_SCRIPT)
    out, how = script.generate(cfg, None, "傾向の要約", ["前に作った題名"], 1, client=fake)
    assert how == "Claude" and out[0]["title"] == "富士山の山頂は誰のもの？" and len(out[0]["scenes"]) == 5
    k = fake.kwargs
    assert k["model"] == "claude-opus-5-5" and k["fallbacks"] == "default"
    assert k["output_config"]["format"]["type"] == "json_schema"
    assert "thinking" not in k and "temperature" not in k
    prompt = k["messages"][0]["content"]
    assert "傾向の要約" in prompt and "前に作った題名" in prompt and cfg["channel"]["theme"] in prompt


def test_claude_refusal_falls_back_to_template(tmp_path):
    cfg = make_cfg(tmp_path)
    out, how = script.generate(cfg, None, "", [], 1, client=FakeClaude(CLAUDE_SCRIPT, "refusal"))
    assert how.startswith("雛形（Claude がこの依頼を断りました") and out[0]["topic"] == "シロクマの肌は実は黒い"


def test_other_models_do_not_send_fallbacks(tmp_path):
    cfg = make_cfg(tmp_path, script={"model": "claude-haiku-5-5"})
    fake = FakeClaude(CLAUDE_SCRIPT)
    script.generate(cfg, None, "", [], 1, client=fake)
    assert "fallbacks" not in fake.kwargs and "betas" not in fake.kwargs


# ---- 音声 ----
def _wav_bytes(seconds, path):
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(24000)
        w.writeframes(struct.pack("<h", 0) * int(24000 * seconds))
    with open(path, "rb") as f:
        return f.read()


@pytest.fixture
def voicevox(tmp_path):
    data = _wav_bytes(1.5, str(tmp_path / "src.wav"))

    class H(BaseHTTPRequestHandler):
        def _send(self, body, ctype):
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            self._send(b'"0.0"', "application/json")

        def do_POST(self):
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if self.path.startswith("/audio_query"):
                self._send(b'{"q": 1}', "application/json")
            else:
                self._send(data, "audio/wav")

        def log_message(self, *a):
            pass

    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_port}"
    srv.shutdown()


def test_voicevox_client(voicevox, tmp_path):
    assert voice.voicevox_available(voicevox)
    assert not voice.voicevox_available("http://127.0.0.1:9")
    assert voice.synth_voicevox("こんにちは", str(tmp_path / "o.wav"), voicevox, 3) == pytest.approx(1.5)


# ---- 動画 ----
def test_wrap_and_scene_seconds():
    from PIL import ImageFont
    font = ImageFont.truetype(render.find_font(DEFAULTS), 40)
    lines = render.wrap("あいうえお、かきくけこ。", font, 205)     # 1 行に 5 文字ぶんの幅
    assert lines[0] == "あいうえお、" and all(not ln.startswith(("、", "。")) for ln in lines)
    assert "".join(lines) == "あいうえお、かきくけこ。"
    assert render.scene_seconds("短い") == 2.5 and render.scene_seconds("あ" * 34) == 7.0


def _probe(path):
    ffprobe = render.ffmpeg_exe().replace("ffmpeg", "ffprobe")
    if not os.path.exists(ffprobe):
        pytest.skip("ffprobe なし")
    out = subprocess.run([ffprobe, "-v", "error", "-show_entries", "stream=codec_type,width,height,duration,nb_frames",
                          "-of", "json", path], capture_output=True, text=True, check=True).stdout
    return {s["codec_type"]: s for s in json.loads(out)["streams"]}


def test_pipeline_makes_video_without_any_keys(tmp_path):
    cfg = make_cfg(tmp_path, script={"use_claude": False, "per_run": 1})
    logs = []
    r = pipeline.run_once(cfg, log=logs.append)
    assert r["how"] == "雛形" and len(r["videos"]) == 1
    v = r["videos"][0]
    scenes = json.load(open(os.path.join(v["folder"], "script.json"), encoding="utf-8"))["scenes"]
    assert v["seconds"] == pytest.approx(sum(render.scene_seconds(s["caption"]) for s in scenes), abs=0.5)
    s = _probe(v["video"])
    assert (s["video"]["width"], s["video"]["height"]) == (270, 480)
    assert float(s["video"]["duration"]) == pytest.approx(v["seconds"], abs=0.11)   # 映像と音の長さがそろっている
    assert float(s["audio"]["duration"]) == pytest.approx(v["seconds"], abs=0.11)
    post = open(os.path.join(v["folder"], "投稿文.txt"), encoding="utf-8").read()
    assert v["title"] in post and "投稿前に確かめること" in post and "音がありません" in post
    assert os.path.exists(os.path.join(v["folder"], "thumbnail.jpg")) and os.path.exists(r["report"])
    assert not os.path.exists(os.path.join(v["folder"], "_work"))
    # 2 回目は別のネタになり、通し番号が続く
    r2 = pipeline.run_once(cfg, log=logs.append)
    assert r2["videos"][0]["title"] != v["title"] and "_002_" in r2["videos"][0]["folder"]


def test_pipeline_with_claude_voice_bgm_and_own_background(tmp_path, voicevox):
    from PIL import Image
    cfg = make_cfg(tmp_path, voice={"engine": "voicevox", "voicevox_url": voicevox}, script={"per_run": 1})
    os.makedirs(tmp_path / "assets" / "backgrounds")
    os.makedirs(tmp_path / "assets" / "bgm")
    Image.new("RGB", (640, 360), (200, 80, 40)).save(tmp_path / "assets" / "backgrounds" / "a.jpg")
    _wav_bytes(2.0, str(tmp_path / "assets" / "bgm" / "music.wav"))
    r = pipeline.run_once(cfg, client=FakeClaude(CLAUDE_SCRIPT), log=lambda *_: None)
    v = r["videos"][0]
    assert r["how"] == "Claude" and v["voiced"] and v["bgm"] == "music.wav" and v["own_backgrounds"]
    assert v["seconds"] == pytest.approx(5 * (1.5 + 0.35), abs=0.3)      # 場面の長さは音声に合わせる
    s = _probe(v["video"])
    assert float(s["audio"]["duration"]) == pytest.approx(v["seconds"], abs=0.11)
    post = open(os.path.join(v["folder"], "投稿文.txt"), encoding="utf-8").read()
    assert "VOICEVOX" in post and "music.wav" in post and "出典を確かめる" in post


def test_pipeline_survives_trend_failure(tmp_path, monkeypatch):
    cfg = make_cfg(tmp_path, script={"use_claude": False, "per_run": 0})
    monkeypatch.setattr(trends, "collect", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("quota")))
    logs = []
    r = pipeline.run_once(cfg, log=logs.append)
    assert "取得に失敗" in r["source"] and any("quota" in m for m in logs)
