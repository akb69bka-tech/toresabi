"""台本を縦型動画（MP4）にする

場面ごとに「ゆっくり寄る背景」＋「字幕」の短い動画を作り、つなげて音を付けます。
画像は Pillow、動画は ffmpeg（無ければ imageio-ffmpeg 同梱のもの）を使います。
"""
from __future__ import annotations
import glob, os, random, shutil, subprocess

from PIL import Image, ImageDraw, ImageFont

FONT_CANDIDATES = [
    r"C:\Windows\Fonts\YuGothB.ttc", r"C:\Windows\Fonts\meiryob.ttc", r"C:\Windows\Fonts\msgothic.ttc",
    "/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/opentype/ipafont-gothic/ipagp.ttf", "/usr/share/fonts/truetype/fonts-japanese-gothic.ttf",
]
PALETTES = [((255, 122, 89), (120, 40, 110)), ((36, 123, 160), (20, 40, 90)), ((67, 160, 110), (18, 60, 70)),
            ((240, 170, 60), (170, 60, 50)), ((120, 100, 220), (40, 30, 100))]
NO_LINE_HEAD = "、。，．！？!?）」』】ー…ゃゅょっャュョッ"
IMAGE_EXT = (".jpg", ".jpeg", ".png", ".webp")
AUDIO_EXT = (".mp3", ".m4a", ".wav", ".ogg")
BG_SCALE = 1.5   # 背景は大きめに作り、寄りの動きでも粗くならないようにする


def ffmpeg_exe() -> str:
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        raise RuntimeError("ffmpeg が見つかりません。pip install imageio-ffmpeg を実行してください")


def find_font(cfg: dict) -> str:
    path = cfg["video"].get("font")
    if path:
        if not os.path.exists(path):
            raise RuntimeError(f"設定のフォントが見つかりません: {path}")
        return path
    for p in FONT_CANDIDATES:
        if os.path.exists(p):
            return p
    raise RuntimeError("日本語フォントが見つかりません。shorts_config.yaml の video.font にフォントのパスを書いてください")


def scene_seconds(caption: str) -> float:
    """音声が無いときの表示時間。読み切れる長さ（1秒あたり約5文字）にする。"""
    return round(min(7.0, max(2.5, 1.2 + len(caption) / 5.0)), 2)


def wrap(text: str, font, max_width: int) -> list[str]:
    """日本語を幅で折り返す。行頭に句読点などが来ないようにする。"""
    lines, cur = [], ""
    for ch in text:
        if ch == "\n":
            lines.append(cur)
            cur = ""
            continue
        if cur and font.getlength(cur + ch) > max_width and ch not in NO_LINE_HEAD:
            lines.append(cur)
            cur = ch.lstrip()
        else:
            cur += ch
    if cur:
        lines.append(cur)
    return lines


def fit_text(text: str, font_path: str, max_width: int, max_lines: int, start: int, floor: int = 44):
    size = start
    while True:
        font = ImageFont.truetype(font_path, size)
        lines = wrap(text, font, max_width)
        if len(lines) <= max_lines or size <= floor:
            # 最後の行に1〜2文字だけ残らないよう、行数を変えずに幅を狭めて均す
            width = max_width
            while len(lines) > 1 and width > max_width * 0.6:
                width -= 20
                trial = wrap(text, font, width)
                if len(trial) != len(lines):
                    break
                lines = trial
            return font, lines
        size -= 6


def make_background(w: int, h: int, index: int, images: list[str], rng: random.Random) -> Image.Image:
    W, H = int(w * BG_SCALE), int(h * BG_SCALE)
    if images:
        im = Image.open(images[index % len(images)]).convert("RGB")
        scale = max(W / im.width, H / im.height)
        im = im.resize((int(im.width * scale) + 1, int(im.height * scale) + 1))
        left, top = (im.width - W) // 2, (im.height - H) // 2
        im = im.crop((left, top, left + W, top + H))
        return Image.blend(im, Image.new("RGB", (W, H), (0, 0, 0)), 0.45)   # 字幕が読めるよう暗くする
    c1, c2 = PALETTES[index % len(PALETTES)]
    mask = Image.linear_gradient("L").resize((W, H))
    im = Image.composite(Image.new("RGB", (W, H), c2), Image.new("RGB", (W, H), c1), mask)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(glow)
    for _ in range(5):
        r = rng.randint(W // 6, W // 2)
        x, y = rng.randint(0, W), rng.randint(0, H)
        d.ellipse((x - r, y - r, x + r, y + r), fill=(255, 255, 255, 18))
    return Image.alpha_composite(im.convert("RGBA"), glow).convert("RGB")


def make_text_layer(w: int, h: int, caption: str, channel: str, index: int, total: int, font_path: str) -> Image.Image:
    """字幕・チャンネル名・進み具合の帯を描いた透明な画像。上下は各アプリのボタンに隠れるので空ける。"""
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    margin = int(w * 0.085)
    gap, bar_y = 10, int(h * 0.075)
    seg = (w - 2 * margin - gap * (total - 1)) / total
    for i in range(total):
        x0 = margin + i * (seg + gap)
        d.rounded_rectangle((x0, bar_y, x0 + seg, bar_y + 10), radius=5,
                            fill=(255, 255, 255, 235 if i <= index else 80))
    small = ImageFont.truetype(font_path, int(w * 0.036))
    d.text((margin, bar_y + 30), channel, font=small, fill=(255, 255, 255, 220),
           stroke_width=3, stroke_fill=(0, 0, 0, 160))

    first = index == 0
    font, lines = fit_text(caption, font_path, w - 2 * margin - 40, 5, int(w * (0.105 if first else 0.085)))
    line_h = int(font.size * 1.32)
    block_h = line_h * len(lines)
    y0 = int(h * 0.44) - block_h // 2
    widest = max(font.getlength(ln) for ln in lines)
    pad = 36
    d.rounded_rectangle(((w - widest) / 2 - pad, y0 - pad, (w + widest) / 2 + pad, y0 + block_h + pad // 2),
                        radius=28, fill=(0, 0, 0, 120))
    fill = (255, 235, 59, 255) if first else (255, 255, 255, 255)
    for i, ln in enumerate(lines):
        d.text(((w - font.getlength(ln)) / 2, y0 + i * line_h), ln, font=font, fill=fill,
               stroke_width=max(4, font.size // 12), stroke_fill=(0, 0, 0, 255))
    return im


def _run(cmd: list[str]) -> None:
    p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if p.returncode != 0:
        raise RuntimeError("ffmpeg が失敗しました:\n" + p.stderr[-1200:])


def _list(folder: str, exts) -> list[str]:
    return sorted(p for p in glob.glob(os.path.join(folder, "*")) if p.lower().endswith(exts))


def render(script: dict, cfg: dict, out_dir: str, seed: int = 0, speak=None) -> dict:
    """台本 1 本を out_dir/video.mp4 にする。

    speak(text, wav_path) -> 秒数 を渡すと、その音声を場面ごとに付ける（None なら字幕のみ）。
    """
    v = cfg["video"]
    w, h, fps = int(v["width"]), int(v["height"]), int(v["fps"])
    ff, font_path = ffmpeg_exe(), find_font(cfg)
    rng = random.Random(seed)
    images = _list(os.path.join(v["assets_dir"], "backgrounds"), IMAGE_EXT)
    bgms = _list(os.path.join(v["assets_dir"], "bgm"), AUDIO_EXT)
    rng.shuffle(images)
    work = os.path.join(out_dir, "_work")
    os.makedirs(work, exist_ok=True)
    scenes, total = script["scenes"], len(script["scenes"])
    palette = rng.randrange(len(PALETTES))
    clips, audio, voiced = [], [], False

    for i, sc in enumerate(scenes):
        wav, dur = None, scene_seconds(sc["caption"])
        if speak:
            wav = os.path.join(work, f"voice{i}.wav")
            try:
                dur = round(speak(sc["narration"], wav) + 0.35, 2)
                voiced = True
            except Exception as e:   # 音声が作れない場面は字幕のみで続ける
                print(f"  （音声を作れませんでした: {e}）")
                wav = None
        frames = max(1, round(dur * fps))
        dur = frames / fps
        bg, txt = os.path.join(work, f"bg{i}.png"), os.path.join(work, f"txt{i}.png")
        bg_im = make_background(w, h, palette + i, images, rng)
        txt_im = make_text_layer(w, h, sc["caption"], cfg["channel"]["name"], i, total, font_path)
        bg_im.save(bg)
        txt_im.save(txt)
        if i == 0:
            thumb = Image.alpha_composite(bg_im.resize((w, h)).convert("RGBA"), txt_im).convert("RGB")
            thumb.save(os.path.join(out_dir, "thumbnail.jpg"), quality=90)
        clip = os.path.join(work, f"scene{i}.mp4")
        zoom = f"1+0.07*on/{frames}" if i % 2 == 0 else f"1.07-0.07*on/{frames}"
        _run([ff, "-y", "-loglevel", "error", "-i", bg, "-loop", "1", "-t", f"{dur + 1:.3f}", "-i", txt,
              "-filter_complex",
              f"[0:v]zoompan=z='{zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s={w}x{h}:fps={fps}[b];"
              f"[1:v]format=rgba,fade=in:st=0:d=0.2:alpha=1[t];[b][t]overlay=0:0,format=yuv420p[o]",
              "-map", "[o]", "-frames:v", str(frames), "-r", str(fps),
              "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", clip])
        clips.append(clip)
        audio.append((wav, dur))

    concat = os.path.join(work, "concat.txt")
    with open(concat, "w", encoding="utf-8") as f:
        f.writelines(f"file '{os.path.abspath(c).replace(os.sep, '/')}'\n" for c in clips)
    seconds = round(sum(d for _, d in audio), 2)

    cmd = [ff, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concat]
    parts, labels = [], []
    for i, (wav, dur) in enumerate(audio):
        if wav:
            cmd += ["-i", wav]
        else:
            cmd += ["-f", "lavfi", "-t", f"{dur:.3f}", "-i", "anullsrc=r=44100:cl=stereo"]
        parts.append(f"[{i + 1}:a]aresample=44100,aformat=channel_layouts=stereo,apad,atrim=0:{dur:.3f},"
                     f"asetpts=PTS-STARTPTS[a{i}]")
        labels.append(f"[a{i}]")
    parts.append("".join(labels) + f"concat=n={len(audio)}:v=0:a=1[voice]")
    bgm = rng.choice(bgms) if bgms else None
    if bgm:
        cmd += ["-stream_loop", "-1", "-i", bgm]
        vol = 0.12 if voiced else 0.5
        parts.append(f"[{len(audio) + 1}:a]aresample=44100,aformat=channel_layouts=stereo,volume={vol},"
                     f"atrim=0:{seconds:.3f},afade=t=out:st={max(seconds - 1, 0):.3f}:d=1[bgm];"
                     f"[voice][bgm]amix=inputs=2:duration=first:normalize=0[aout]")
    else:
        parts.append("[voice]anull[aout]")
    video = os.path.join(out_dir, "video.mp4")
    cmd += ["-filter_complex", ";".join(parts), "-map", "0:v", "-map", "[aout]", "-c:v", "copy",
            "-c:a", "aac", "-b:a", "160k", "-t", f"{seconds:.3f}", "-movflags", "+faststart", video]
    _run(cmd)
    shutil.rmtree(work, ignore_errors=True)
    return {"video": video, "seconds": seconds, "voiced": voiced, "bgm": os.path.basename(bgm) if bgm else None,
            "own_backgrounds": bool(images)}
