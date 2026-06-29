#!/usr/bin/env python
# -*- coding: utf-8 -*-

"""
Win10 PC 微信聊天记录导出（截图 + 自动 PageUp 翻页）→ 合并为 PDF

注意：
- 不读取微信数据库；仅对屏幕上可见区域截图
- 请把微信聊天窗口置前；导出过程中不要移动/缩放窗口
"""

from __future__ import annotations

import argparse
import datetime as _dt
import hashlib
import json
import shutil
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, Tuple


HERE = Path(__file__).resolve().parent
CONFIG_PATH = HERE / "region_config.win10.json"
OUTPUT_DIR = HERE / "output"


def _ensure_dir(p: Path) -> None:
    p.mkdir(parents=True, exist_ok=True)


def _now_stamp() -> str:
    return _dt.datetime.now().strftime("%Y%m%d_%H%M%S")


def _md5_bytes(b: bytes) -> str:
    return hashlib.md5(b).hexdigest()


@dataclass
class Region:
    x: int
    y: int
    w: int
    h: int

    def as_tuple(self) -> Tuple[int, int, int, int]:
        return (self.x, self.y, self.w, self.h)


def _load_region() -> Optional[Region]:
    if not CONFIG_PATH.exists():
        return None
    try:
        data = json.loads(CONFIG_PATH.read_text("utf-8"))
        return Region(x=int(data["x"]), y=int(data["y"]), w=int(data["w"]), h=int(data["h"]))
    except Exception:
        return None


def _save_region(r: Region) -> None:
    CONFIG_PATH.write_text(
        json.dumps({"x": r.x, "y": r.y, "w": r.w, "h": r.h}, ensure_ascii=False, indent=2),
        "utf-8",
    )


def _select_region_interactively() -> Region:
    """
    用 Tk 全屏画布让用户拖拽选区域（Win10，缩放 100%）。
    """
    import tkinter as tk

    root = tk.Tk()
    root.attributes("-fullscreen", True)
    root.attributes("-topmost", True)
    # 透明度
    root.attributes("-alpha", 0.35)
    root.configure(bg="black")

    canvas = tk.Canvas(root, cursor="cross", bg="black", highlightthickness=0)
    canvas.pack(fill=tk.BOTH, expand=True)

    info = tk.Label(
        root,
        text="拖拽框选“聊天内容区域”（尽量不含顶部栏/输入框），松开鼠标保存。按 Esc 退出。",
        fg="white",
        bg="black",
        font=("Segoe UI", 16),
    )
    info.place(relx=0.5, rely=0.03, anchor="n")

    start: dict[str, int] = {}
    rect_id: list[int] = [0]
    done: dict[str, bool] = {"ok": False}
    result: dict[str, Tuple[int, int, int, int]] = {}

    def on_key(event):
        if event.keysym == "Escape":
            root.destroy()

    def on_button_press(event):
        start["x"] = event.x
        start["y"] = event.y
        if rect_id[0]:
            canvas.delete(rect_id[0])
        rect_id[0] = canvas.create_rectangle(
            event.x,
            event.y,
            event.x + 1,
            event.y + 1,
            outline="red",
            width=3,
        )

    def on_move(event):
        if "x" not in start:
            return
        canvas.coords(rect_id[0], start["x"], start["y"], event.x, event.y)

    def on_button_release(event):
        if "x" not in start:
            return
        x1, y1 = start["x"], start["y"]
        x2, y2 = event.x, event.y
        x = min(x1, x2)
        y = min(y1, y2)
        w = abs(x2 - x1)
        h = abs(y2 - y1)
        if w < 30 or h < 30:
            return
        result["rect"] = (x, y, w, h)
        done["ok"] = True
        root.destroy()

    root.bind("<Key>", on_key)
    canvas.bind("<ButtonPress-1>", on_button_press)
    canvas.bind("<B1-Motion>", on_move)
    canvas.bind("<ButtonRelease-1>", on_button_release)
    root.mainloop()

    if not done["ok"]:
        raise SystemExit("已取消区域选择。")

    x, y, w, h = result["rect"]
    return Region(x=x, y=y, w=w, h=h)


def _ensure_deps() -> None:
    try:
        import pyautogui  # noqa: F401
        import img2pdf  # noqa: F401
    except Exception:
        raise SystemExit("缺少依赖。请先执行：python -m pip install -r requirements.win.txt")


def _capture(region: Region):
    import pyautogui

    # 返回 PIL.Image
    return pyautogui.screenshot(region=region.as_tuple())


def _press_pageup(times: int) -> None:
    import pyautogui

    for _ in range(times):
        pyautogui.press("pageup")
        time.sleep(0.03)


def _focus_click(region: Region) -> None:
    """
    点击截图区域中心，尽量确保微信获得焦点、PageUp 生效。
    """
    import pyautogui

    cx = region.x + max(1, region.w // 2)
    cy = region.y + max(1, region.h // 2)
    pyautogui.click(cx, cy)
    time.sleep(0.05)


def _img_to_png_bytes(img) -> bytes:
    import io

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()



def _images_to_pdf(images: list[Path], out_pdf: Path) -> None:
    import img2pdf

    with out_pdf.open("wb") as f:
        f.write(img2pdf.convert([str(p) for p in images]))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--name", required=True, help="联系人名称（用于输出文件名）")
    ap.add_argument("--max-pages", type=int, default=500, help="最多截图页数")
    ap.add_argument("--pageup", type=int, default=8, help="每页后按 PageUp 的次数")
    ap.add_argument("--delay", type=float, default=0.35, help="每页翻动后的等待秒数")
    ap.add_argument("--reset-region", action="store_true", help="重新框选截图区域")
    ap.add_argument("--warmup-seconds", type=float, default=2.0, help="开始前缓冲时间")
    ap.add_argument(
        "--same-threshold",
        type=int,
        default=5,
        help="连续多少次截图不变化才停止（默认 5；如果你电脑很快但偶尔会抓到旧画面，可调大）",
    )
    ap.add_argument(
        "--retries",
        type=int,
        default=2,
        help="检测到未变化时，额外重试截图次数（默认 2）",
    )
    ap.add_argument(
        "--retry-wait",
        type=float,
        default=0.6,
        help="未变化时每次重试前等待秒数（默认 0.6）",
    )
    ap.add_argument(
        "--no-focus-click",
        action="store_true",
        help="禁用开始前自动点击聊天区域（不推荐；默认会自动点击以确保 PageUp 生效）",
    )
    args = ap.parse_args()

    _ensure_deps()

    region = None if args.reset_region else _load_region()
    if not region:
        print("需要先框选截图区域……")
        region = _select_region_interactively()
        _save_region(region)
        print(f"已保存区域配置到：{CONFIG_PATH.name}（可用 --reset-region 重新选择）")

    stamp = _now_stamp()
    safe_name = "".join(ch for ch in args.name if ch not in r'\/:*?"<>|').strip() or "wechat"
    run_dir = OUTPUT_DIR / f"wechat_{stamp}_{safe_name}"
    pages_dir = run_dir / "pages"
    _ensure_dir(pages_dir)

    out_pdf = OUTPUT_DIR / f"wechat_{stamp}_{safe_name}.pdf"

    print("\n下一步：请切到微信聊天窗口，并点击一次“聊天内容区域”（确保焦点在聊天里）。")
    input("准备好后按回车开始（或 Ctrl+C 取消）：")
    time.sleep(args.warmup_seconds)

    last_hash: Optional[str] = None
    same_streak = 0
    images: list[Path] = []

    # 尽量确保微信获得焦点
    if not args.no_focus_click:
        try:
            _focus_click(region)
        except Exception:
            # 不致命，继续
            pass

    for i in range(1, args.max_pages + 1):
        img = _capture(region)
        b = _img_to_png_bytes(img)
        h = _md5_bytes(b)

        # 如果截图和上一页完全一致，可能是：
        # - PageUp 没生效（焦点不在聊天区域）
        # - 翻页动画/渲染尚未完成（delay 太短）
        # - 已经到最上方
        if last_hash is not None and h == last_hash:
            changed = False
            for _ in range(max(0, args.retries)):
                time.sleep(args.retry_wait)
                img2 = _capture(region)
                b2 = _img_to_png_bytes(img2)
                h2 = _md5_bytes(b2)
                if h2 != last_hash:
                    b, h = b2, h2
                    changed = True
                    break

            if not changed:
                same_streak += 1
                print(
                    f"截图未变化（{same_streak}/{args.same_threshold}）："
                    "可能未成功翻页或已到顶。将尝试再次聚焦并翻页…"
                )
                if same_streak >= args.same_threshold:
                    print("连续多次未变化，判定已到最上方或 PageUp 无效，停止。")
                    break

                # 再尝试一次：点击聚焦 → PageUp → 等待 → 进入下一轮
                if not args.no_focus_click:
                    try:
                        _focus_click(region)
                    except Exception:
                        pass
                _press_pageup(args.pageup)
                time.sleep(args.delay)
                continue

        # 变化了，保存这一页
        same_streak = 0
        page_idx = len(images) + 1
        out_png = pages_dir / f"page_{page_idx:04d}.png"
        with out_png.open("wb") as f:
            f.write(b)
        images.append(out_png)
        last_hash = h

        print(f"已保存 {out_png.name}")
        _press_pageup(args.pageup)
        time.sleep(args.delay)

    if not images:
        print("没有生成任何截图页，退出。")
        return 2

    print(f"\n开始合并 PDF（{len(images)} 页）……")
    _ensure_dir(OUTPUT_DIR)
    _images_to_pdf(images, out_pdf)
    print(f"完成：{out_pdf}")
    print(f"截图页目录：{pages_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
