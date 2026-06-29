#!/usr/bin/env python3
# -*- coding: utf-8 -*-

"""
Mac 微信聊天记录导出（截图 + 自动 PageUp 翻页）→ 合并为 PDF

注意：
- 不读取微信数据库；仅对屏幕上可见区域截图
- 需要 macOS “屏幕录制”权限（截图）与 “辅助功能”权限（模拟按键）
"""

from __future__ import annotations

import argparse
import datetime as _dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, Tuple


HERE = Path(__file__).resolve().parent
CONFIG_PATH = HERE / "region_config.json"
OUTPUT_DIR = HERE / "output"
FALLBACK_OUTPUT_DIR = Path("/tmp") / "wechat-chat-exporter-output"


def _run(cmd: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)


def _md5_file(p: Path) -> str:
    h = hashlib.md5()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _ahash_file(p: Path, size: int = 16) -> Optional[int]:
    """
    用感知哈希（average hash）判断“画面是否变化”，避免因为光标闪烁/滚动条闪动导致 MD5 变化。
    返回一个整数位图；如果 Pillow 不可用则返回 None。
    """
    try:
        from PIL import Image
    except Exception:
        return None

    try:
        img = Image.open(p)
        img = img.convert("L").resize((size, size))
        pixels = list(img.getdata())
        avg = sum(pixels) / len(pixels)
        bits = 0
        for px in pixels:
            bits = (bits << 1) | (1 if px >= avg else 0)
        return bits
    except Exception:
        return None


def _hamming(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def _ensure_dir(p: Path) -> None:
    p.mkdir(parents=True, exist_ok=True)


def _is_writable_dir(p: Path) -> bool:
    try:
        _ensure_dir(p)
        test = p / ".write_test"
        test.write_text("ok", encoding="utf-8")
        test.unlink(missing_ok=True)
        return True
    except Exception:
        return False


def _now_stamp() -> str:
    return _dt.datetime.now().strftime("%Y%m%d_%H%M%S")


def _osascript(script: str) -> subprocess.CompletedProcess:
    return _run(["osascript", "-e", script])


def _press_pageup(times: int) -> None:
    # key code 116 = Page Up
    # 需要系统设置 → 隐私与安全性 → 辅助功能，给运行脚本的终端授权
    for _ in range(times):
        _osascript('tell application "System Events" to key code 116')
        time.sleep(0.03)


def _activate_wechat() -> None:
    """
    尽量把微信切到前台，减少“回车导致 Terminal 抢焦点/窗口切换”带来的选区误差。
    """
    # Mac 微信 App 名一般是 WeChat；少数系统可能显示为“微信”
    _osascript('try\n  tell application "WeChat" to activate\nend try')
    _osascript('try\n  tell application "微信" to activate\nend try')


def _click_point(x: float, y: float) -> None:
    """
    用 CoreGraphics 在当前屏幕坐标系点击（x,y 以 point 计）。
    该点击用于确保滚动作用在聊天区域上。
    """
    # 说明：CGEvent 坐标通常以主屏幕左下为原点（point）。
    # 这里不做跨屏转换，建议把微信放主屏幕并在主屏幕框选区域。
    script = (
        'ObjC.import("CoreGraphics");'
        f"var x={float(x)}, y={float(y)};"
        "var pt=$.CGPointMake(x,y);"
        # move
        "var mv=$.CGEventCreateMouseEvent(null,$.kCGEventMouseMoved,pt,$.kCGMouseButtonLeft);"
        "$.CGEventPost($.kCGHIDEventTap,mv);"
        # down
        "var dn=$.CGEventCreateMouseEvent(null,$.kCGEventLeftMouseDown,pt,$.kCGMouseButtonLeft);"
        "$.CGEventPost($.kCGHIDEventTap,dn);"
        # up
        "var up=$.CGEventCreateMouseEvent(null,$.kCGEventLeftMouseUp,pt,$.kCGMouseButtonLeft);"
        "$.CGEventPost($.kCGHIDEventTap,up);"
    )
    _jxa(script)


def _top_to_cg_y(y_top: float) -> Optional[float]:
    """
    将“从屏幕顶部开始的 y 坐标（point）”转换为 CoreGraphics 的“从底部开始的 y 坐标”。
    """
    size = _get_main_screen_size_points()
    if not size:
        return None
    _, screen_h = size
    return screen_h - y_top


def _focus_chat_region(region: Region) -> None:
    """
    激活微信并点击聊天区域中心，确保后续 PageUp / 滚轮对聊天区域生效。
    """
    _activate_wechat()
    # region.x/y 是 point 坐标（逻辑坐标）；其 y 是“从上往下”坐标，需要换到 CG 的“从下往上”
    cy = _top_to_cg_y(region.y + max(1, region.h / 2.0))
    if cy is None:
        return
    cx = region.x + max(1, region.w / 2.0)
    _click_point(cx, cy)
    time.sleep(0.05)


def _drag_point(x1: float, y1: float, x2: float, y2: float, steps: int = 18) -> None:
    """
    用 CoreGraphics 进行鼠标拖拽。
    坐标使用 CG 坐标系（原点左下）。
    """
    steps = max(3, int(steps))
    script = (
        'ObjC.import("CoreGraphics");'
        f"var x1={float(x1)}, y1={float(y1)}, x2={float(x2)}, y2={float(y2)};"
        f"var steps={steps};"
        "function post(type, x, y){"
        "  var pt=$.CGPointMake(x,y);"
        "  var e=$.CGEventCreateMouseEvent(null, type, pt, $.kCGMouseButtonLeft);"
        "  $.CGEventPost($.kCGHIDEventTap, e);"
        "}"
        "post($.kCGEventMouseMoved, x1, y1);"
        "post($.kCGEventLeftMouseDown, x1, y1);"
        "for (var i=1;i<=steps;i++){"
        "  var t=i/steps;"
        "  var x=x1+(x2-x1)*t;"
        "  var y=y1+(y2-y1)*t;"
        "  post($.kCGEventLeftMouseDragged, x, y);"
        "}"
        "post($.kCGEventLeftMouseUp, x2, y2);"
    )
    _jxa(script)


def _drag_scrollbar(
    region: Region,
    start_ratio: float = 0.82,
    end_ratio: float = 0.28,
    x_padding: float = 7.0,
    steps: int = 18,
    direction: str = "up",
) -> None:
    """
    抓住聊天区域右侧的滚动条并向上拖动一大段。

    参数说明：
    - start_ratio / end_ratio: 在聊天区域内部，从上到下的相对位置（0~1）
    - x_padding: 距离右边缘多少 point 处尝试抓滚动条
    - steps: 拖拽细分步数
    """
    _activate_wechat()

    x = region.x + max(1.0, region.w - x_padding)
    if direction == "down":
        start_ratio, end_ratio = end_ratio, start_ratio

    start_top = region.y + max(2.0, region.h * start_ratio)
    end_top = region.y + max(2.0, region.h * end_ratio)

    y1 = _top_to_cg_y(start_top)
    y2 = _top_to_cg_y(end_top)
    if y1 is None or y2 is None:
        return

    _drag_point(x, y1, x, y2, steps=steps)
    time.sleep(0.08)


def _scroll_wheel(
    ticks: int,
    lines_per_tick: int = 6,
    direction: str = "up",
    unit: str = "line",
    pause_ms: int = 0,
) -> None:
    """
    通过 CoreGraphics 发送“滚轮滚动”事件（更贴近触控板/鼠标滚动）。
    - up_ticks: 滚动次数（每次一个事件）
    - lines_per_tick: 每次滚动的“行数”，越大滚得越快

    说明：
    - 在部分版本的 Mac 微信里，PageUp 不一定能滚动聊天记录，但滚轮通常可以。
    - 该方式也可能需要“辅助功能”权限。
    """
    # delta：正负方向在不同系统可能存在差异；
    # - up: 期望聊天记录向上移动（更早消息出现）
    # - down: 相反
    sign = 1 if direction == "up" else -1
    delta = int(sign * max(1, lines_per_tick))

    # 用 JXA 调 CoreGraphics 发滚轮事件
    # `line` 更像传统鼠标滚轮；`pixel` 往往能在部分应用里跳得更大更自然
    unit_expr = "$.kCGScrollEventUnitPixel" if unit == "pixel" else "$.kCGScrollEventUnitLine"
    sleep_expr = ""
    if pause_ms > 0:
        sleep_expr = f"  delay({pause_ms}/1000.0);"

    script = (
        'ObjC.import("CoreGraphics");'
        f"var unit={unit_expr};"
        f"for (var i=0;i<{int(ticks)};i++){{"
        f"  var e=$.CGEventCreateScrollWheelEvent(null, unit, 1, {delta});"
        f"  $.CGEventPost($.kCGHIDEventTap, e);"
        f"{sleep_expr}"
        f"}}"
    )
    _jxa(script)

def _countdown(seconds: float, tip: str) -> None:
    if seconds <= 0:
        return
    end = time.time() + seconds
    while True:
        remain = end - time.time()
        if remain <= 0:
            break
        # 只打印少量提示，避免刷屏
        sys.stdout.write(f"\r{tip} {remain:0.1f}s ")
        sys.stdout.flush()
        time.sleep(0.1)
    sys.stdout.write("\r" + " " * 40 + "\r")
    sys.stdout.flush()


def _jxa(script: str) -> subprocess.CompletedProcess:
    """
    用 JXA(JavaScript for Automation) 执行脚本并返回结果。
    仅依赖 macOS 自带 osascript，不依赖 tkinter。
    """
    return _run(["osascript", "-l", "JavaScript", "-e", script])


def _jxa_text(cp: subprocess.CompletedProcess) -> str:
    """
    osascript 在 JXA 模式下，`console.log()` 往往输出到 stderr。
    为了稳妥，这里合并取 stdout/stderr（优先 stdout）。
    """
    out = (cp.stdout or "").strip()
    if out:
        return out
    return (cp.stderr or "").strip()


def _get_main_screen_size_points() -> Optional[Tuple[float, float]]:
    """
    返回主屏幕宽高（point/逻辑坐标）。
    """
    # 用 CoreGraphics 获取主屏幕尺寸；相比 Cocoa，在部分环境下更稳定
    cp = _jxa(
        'ObjC.import("CoreGraphics");'
        "var r=$.CGDisplayBounds($.CGMainDisplayID());"
        'console.log(String(r.size.width)+","+String(r.size.height));'
    )
    if cp.returncode != 0:
        return None
    try:
        text = _jxa_text(cp)
        w, h = text.split(",", 1)
        return (float(w), float(h))
    except Exception:
        return None


def _get_mouse_pos_points() -> Optional[Tuple[float, float]]:
    """
    返回鼠标位置（point/逻辑坐标），通常原点在屏幕左下角（CoreGraphics 坐标系）。
    """
    cp = _jxa(
        'ObjC.import("CoreGraphics");'
        "var p=$.CGEventGetLocation($.CGEventCreate(null));"
        'console.log(String(p.x)+","+String(p.y));'
    )
    if cp.returncode != 0:
        return None
    try:
        text = _jxa_text(cp)
        x, y = text.split(",", 1)
        return (float(x), float(y))
    except Exception:
        return None


def _get_primary_screen_scale() -> float:
    """
    估算“屏幕像素 / 逻辑宽度(点)”比例。
    Retina 通常 ~2.0；非 Retina 通常 ~1.0。
    """
    # 优先用 tkinter 取逻辑宽度；如果缺失（Homebrew Python 常见），用 JXA 取主屏幕宽度
    w_pt: Optional[float] = None
    try:
        import tkinter as tk  # tkinter 可能不存在（例如 Homebrew Python 未带 _tkinter）

        root = tk.Tk()
        root.withdraw()
        w_pt = float(root.winfo_screenwidth())
        root.destroy()
    except Exception:
        size = _get_main_screen_size_points()
        if size:
            w_pt = float(size[0])

    tmp = HERE / ".tmp_fullscreen.png"
    try:
        _run(["screencapture", "-x", "-t", "png", str(tmp)])
        # 用 sips 读像素宽度（macOS 自带）
        out = _run(["sips", "-g", "pixelWidth", str(tmp)]).stdout
        # 格式：pixelWidth:  3024
        px = None
        for line in out.splitlines():
            if "pixelWidth:" in line:
                px = int(line.split(":")[1].strip())
                break
        if not px or not w_pt or w_pt <= 0:
            return 1.0
        ratio = px / float(w_pt)
        # 吸附到常见比例
        if 1.6 <= ratio <= 2.4:
            return 2.0
        if 0.9 <= ratio <= 1.1:
            return 1.0
        return ratio
    finally:
        try:
            tmp.unlink(missing_ok=True)
        except Exception:
            pass


@dataclass
class Region:
    x: int
    y: int
    w: int
    h: int
    scale: float = 1.0  # Tk 坐标转换到 screencapture -R 坐标的倍率

    def to_screencapture_R(self) -> str:
        # screencapture -R 需要整数
        x = int(round(self.x * self.scale))
        y = int(round(self.y * self.scale))
        w = int(round(self.w * self.scale))
        h = int(round(self.h * self.scale))
        return f"{x},{y},{w},{h}"


def _get_main_screen_size_pixels(scale: float) -> Optional[Tuple[int, int]]:
    """
    返回主屏幕像素尺寸（用于对 -R 区域做边界裁剪）。
    """
    size_pt = _get_main_screen_size_points()
    if not size_pt:
        return None
    w_pt, h_pt = size_pt
    try:
        return (int(round(w_pt * scale)), int(round(h_pt * scale)))
    except Exception:
        return None


def _clamp_screencapture_region(r: str, scale: float) -> Tuple[str, str]:
    """
    将 `x,y,w,h`（像素）裁剪到主屏幕范围内。
    返回：(裁剪后的 region 字符串, 说明信息)
    """
    parts = r.split(",")
    if len(parts) != 4:
        return (r, "region 格式异常，未裁剪")
    try:
        x, y, w, h = [int(float(p.strip())) for p in parts]
    except Exception:
        return (r, "region 解析失败，未裁剪")

    screen_px = _get_main_screen_size_pixels(scale)
    if not screen_px:
        return (r, "无法读取屏幕尺寸，未裁剪")
    max_w, max_h = screen_px

    # 裁剪到屏幕范围
    x2 = x + w
    y2 = y + h
    x = max(0, min(x, max_w - 1))
    y = max(0, min(y, max_h - 1))
    x2 = max(x + 1, min(x2, max_w))
    y2 = max(y + 1, min(y2, max_h))
    w = x2 - x
    h = y2 - y

    rr = f"{x},{y},{w},{h}"
    return (rr, f"screen={max_w}x{max_h}, clamped={rr}")


def _load_region() -> Optional[Region]:
    if not CONFIG_PATH.exists():
        return None
    try:
        data = json.loads(CONFIG_PATH.read_text("utf-8"))
        return Region(
            x=int(data["x"]),
            y=int(data["y"]),
            w=int(data["w"]),
            h=int(data["h"]),
            scale=float(data.get("scale", 1.0)),
        )
    except Exception:
        return None


def _save_region(r: Region) -> None:
    CONFIG_PATH.write_text(
        json.dumps(
            {"x": r.x, "y": r.y, "w": r.w, "h": r.h, "scale": r.scale},
            ensure_ascii=False,
            indent=2,
        ),
        "utf-8",
    )


def _select_region_by_mouse_corners() -> Region:
    """
    当 tkinter 不可用时的兜底方案：
    通过“移动鼠标到两个角 + 回车确认”的方式选择区域。

    注意：该方法按“主屏幕坐标”换算 y（从下往上）到 screencapture 所需的“从上往下”坐标。
    多显示器/非主屏幕场景可能需要你把微信放在主屏幕上再选。
    """
    scale = _get_primary_screen_scale()
    size = _get_main_screen_size_points()
    if not size:
        # 额外输出 JXA 诊断，帮助用户排查 osascript/JXA 被禁用的问题
        diag = _jxa('console.log("JXA_OK")')
        err_hint = ""
        if diag.returncode != 0:
            err = (diag.stderr or "").strip()
            if err:
                err_hint = f"\nJXA 错误信息：{err}\n"
        raise SystemExit(
            "无法读取主屏幕尺寸（JXA 失败）。"
            "请先确认系统允许终端运行自动化脚本（osascript），或换用带 tkinter 的 Python。"
            f"{err_hint}"
        )

    screen_w, screen_h = size
    print(
        "\n检测到当前 Python 没有 tkinter（缺少 _tkinter）。将改用“鼠标定位”方式选择区域：\n"
        "1) 把微信聊天窗口放到主屏幕\n"
        "2) 将鼠标移到“聊天内容区域”的左上角（尽量不含顶部栏/输入框），回车确认\n"
        "3) 将鼠标移到同一区域的右下角，回车确认\n"
        "提示：两次定位之间请把鼠标移动到明显不同的位置（左上角/右下角相距要足够大）。\n"
    )

    # 循环重试，避免用户误按导致区域过小直接退出
    while True:
        input("按回车后，脚本会切到微信；请在 3 秒内把鼠标移到【左上角】并停住：")
        _activate_wechat()
        _countdown(3.0, "请移动到左上角，采样倒计时")
        p1 = _get_mouse_pos_points()
        if not p1:
            raise SystemExit("无法读取鼠标位置（JXA 失败）。")

        input("按回车后，脚本会切到微信；请在 3 秒内把鼠标移到【右下角】并停住：")
        _activate_wechat()
        _countdown(3.0, "请移动到右下角，采样倒计时")
        p2 = _get_mouse_pos_points()
        if not p2:
            raise SystemExit("无法读取鼠标位置（JXA 失败）。")

        x1, y1 = p1
        x2, y2 = p2

        # CoreGraphics: 通常 (0,0) 在左下；screencapture: y 从上往下
        y1_top = screen_h - y1
        y2_top = screen_h - y2

        x = int(min(x1, x2))
        y = int(min(y1_top, y2_top))
        w = int(abs(x2 - x1))
        h = int(abs(y2_top - y1_top))

        if w < 30 or h < 30:
            print(
                f"选择区域过小：{w}x{h}。\n"
                f"- 记录到的两点（点坐标）：p1=({x1:.1f},{y1:.1f}) p2=({x2:.1f},{y2:.1f})\n"
                "请重试：确保第一次在区域左上角，第二次在区域右下角。\n"
            )
            continue

        print(f"已选择区域：x={x}, y={y}, w={w}, h={h}（scale={scale:g}）")
        return Region(x=x, y=y, w=w, h=h, scale=scale)


def _select_region_interactively() -> Region:
    """
    用 Tk 全屏画布让用户拖拽选区域，返回 Tk 坐标（点/逻辑像素）。
    """
    try:
        import tkinter as tk
    except Exception:
        # Homebrew Python 等环境可能没有 _tkinter
        return _select_region_by_mouse_corners()

    scale = _get_primary_screen_scale()

    root = tk.Tk()
    root.attributes("-fullscreen", True)
    root.attributes("-topmost", True)
    # 半透明遮罩
    root.attributes("-alpha", 0.35)
    root.configure(bg="black")

    canvas = tk.Canvas(root, cursor="cross", bg="black", highlightthickness=0)
    canvas.pack(fill=tk.BOTH, expand=True)

    info = tk.Label(
        root,
        text="拖拽框选“聊天内容区域”（尽量不含顶部栏/输入框），松开鼠标保存。按 Esc 退出。",
        fg="white",
        bg="black",
        font=("Helvetica", 16),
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
    r = Region(x=x, y=y, w=w, h=h, scale=scale)
    return r


def _capture_region(region: Region, out_png: Path) -> None:
    r0 = region.to_screencapture_R()
    r, clamp_info = _clamp_screencapture_region(r0, region.scale)
    # 避免因“已有同名文件/权限异常/历史残留”导致写入失败
    try:
        if out_png.exists():
            out_png.unlink(missing_ok=True)
    except Exception:
        pass
    cp = _run(["screencapture", "-x", "-t", "png", "-R", r, str(out_png)])
    if cp.returncode != 0:
        raise RuntimeError(f"screencapture 失败：{cp.stderr.strip()}")
    # 部分环境下 screencapture 可能返回 0 但未落盘（例如路径/权限/坐标异常）
    if not out_png.exists():
        detail = (cp.stderr or cp.stdout or "").strip()
        raise RuntimeError(
            "screencapture 未生成截图文件。"
            f"输出路径：{out_png}\n"
            f"区域：{r}（原始 {r0}；{clamp_info}）\n"
            f"错误信息：{detail or '(空)'}\n"
            "建议：\n"
            "1) 重新选择截图区域（--reset-region），确保框选在主屏幕可见范围内\n"
            "2) 微信窗口放在主屏幕、不要跨显示器/不同空间(Spaces)\n"
            "3) 若仍失败，先用命令验证该区域是否能截到：\n"
            f"   screencapture -x -t png -R {r} /tmp/wechat_region_test.png"
        )
    if out_png.stat().st_size == 0:
        detail = (cp.stderr or cp.stdout or "").strip()
        raise RuntimeError(
            "screencapture 生成了空文件（0 字节）。"
            f"输出路径：{out_png}\n"
            f"区域：{r}（原始 {r0}；{clamp_info}）\n"
            f"错误信息：{detail or '(空)'}"
        )


def _ensure_img2pdf() -> None:
    try:
        import img2pdf  # noqa: F401
    except Exception:
        raise SystemExit(
            "缺少依赖 img2pdf/Pillow。请先执行：\n"
            "python3 -m pip install --break-system-packages -r requirements.txt"
        )


def _images_to_pdf(images: list[Path], out_pdf: Path) -> None:
    _ensure_img2pdf()
    import img2pdf

    with out_pdf.open("wb") as f:
        f.write(img2pdf.convert([str(p) for p in images]))


def _print_permissions_hint() -> None:
    print(
        "\n如果脚本无法翻页或无法截图，请检查 macOS 权限：\n"
        "1) 系统设置 → 隐私与安全性 → 辅助功能：给“终端/iTerm”等运行脚本的 App 授权\n"
        "2) 系统设置 → 隐私与安全性 → 屏幕录制：同上\n"
        "改完权限后通常需要退出并重开终端。\n"
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--name", required=True, help="联系人名称（用于输出文件名）")
    ap.add_argument("--max-pages", type=int, default=500, help="最多截图页数")
    ap.add_argument("--pageup", type=int, default=8, help="每页后按 PageUp 的次数")
    ap.add_argument("--delay", type=float, default=0.35, help="每页翻动后的等待秒数")
    ap.add_argument("--reset-region", action="store_true", help="重新框选截图区域")
    ap.add_argument("--warmup-seconds", type=float, default=2.0, help="开始前给你切回微信的缓冲时间")
    ap.add_argument(
        "--out-dir",
        default="",
        help="输出目录（默认使用脚本目录下 output/；如果写入失败会自动回退到 /tmp）",
    )
    ap.add_argument(
        "--same-threshold",
        type=int,
        default=5,
        help="连续多少次截图不变化才停止（默认 5；避免第二页误判停止）",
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
        "--scroll",
        choices=["pageup", "wheel", "drag"],
        default="pageup",
        help="翻页方式：pageup=按 PageUp；wheel=发送滚轮事件；drag=拖拽右侧滚动条",
    )
    ap.add_argument(
        "--wheel-lines",
        type=int,
        default=6,
        help="滚轮模式下每次滚动的幅度（默认 6；在 line 模式下可理解为行数）",
    )
    ap.add_argument(
        "--wheel-unit",
        choices=["line", "pixel"],
        default="line",
        help="滚轮事件单位：line=按行滚；pixel=按像素滚（通常更像一大段一大段移动）",
    )
    ap.add_argument(
        "--wheel-pause-ms",
        type=int,
        default=0,
        help="滚轮模式下每个滚动事件之间的暂停毫秒数（默认 0）",
    )
    ap.add_argument(
        "--wheel-dir",
        choices=["up", "down"],
        default="up",
        help="滚轮方向：up=尝试向上翻到更早消息；down=反方向（用于少数系统方向相反的情况）",
    )
    ap.add_argument(
        "--activate-each",
        action="store_true",
        help="每一页截图前都尝试把微信切到前台（更稳但会打断其它操作）",
    )
    ap.add_argument(
        "--focus-each",
        action="store_true",
        help="每一页翻页前都点击一次聊天区域中心（解决滚动/按键不生效，推荐开启）",
    )
    ap.add_argument(
        "--drag-start-ratio",
        type=float,
        default=0.82,
        help="拖拽模式：滚动条起始位置相对聊天区域顶部的比例（默认 0.82）",
    )
    ap.add_argument(
        "--drag-end-ratio",
        type=float,
        default=0.28,
        help="拖拽模式：滚动条结束位置相对聊天区域顶部的比例（默认 0.28）",
    )
    ap.add_argument(
        "--drag-x-padding",
        type=float,
        default=7.0,
        help="拖拽模式：距离聊天区域右边缘多少 point 处抓滚动条（默认 7）",
    )
    ap.add_argument(
        "--drag-steps",
        type=int,
        default=18,
        help="拖拽模式：一次拖拽拆分的步数（默认 18）",
    )
    ap.add_argument(
        "--drag-dir",
        choices=["up", "down"],
        default="up",
        help="拖拽模式方向：up=向上翻到更早消息；down=反方向",
    )
    ap.add_argument(
        "--test-scroll-once",
        action="store_true",
        help="只执行一次翻动/拖拽用于目测测试，不截图、不导出 PDF",
    )
    args = ap.parse_args()

    _print_permissions_hint()

    # 选择输出目录：优先用户指定，其次脚本内 output/，写入失败则回退到 /tmp
    out_root = Path(args.out_dir).expanduser().resolve() if args.out_dir else OUTPUT_DIR
    if not _is_writable_dir(out_root):
        out_root = FALLBACK_OUTPUT_DIR
        if not _is_writable_dir(out_root):
            raise SystemExit("无法写入输出目录（output 与 /tmp 均不可写）。请检查磁盘权限或换一个 --out-dir。")

    region = None if args.reset_region else _load_region()
    if not region:
        print("需要先框选截图区域……")
        region = _select_region_interactively()
        _save_region(region)
        print(f"已保存区域配置到：{CONFIG_PATH.name}（可用 --reset-region 重新选择）")

    stamp = _now_stamp()
    # 避免在某些系统/终端环境下因 Unicode 路径导致 screencapture 落盘失败：
    # 目录与 pdf 文件名默认使用 ASCII slug + hash；原始联系人名会打印提示并写入 meta.json
    ascii_slug = re.sub(r"[^A-Za-z0-9._-]+", "_", args.name).strip("_")
    name_hash = hashlib.md5(args.name.encode("utf-8")).hexdigest()[:8]
    safe_tag = (ascii_slug[:24] if ascii_slug else "wechat") + "_" + name_hash

    run_dir = out_root / f"wechat_{stamp}_{safe_tag}"
    pages_dir = run_dir / "pages"
    _ensure_dir(pages_dir)

    out_pdf = out_root / f"wechat_{stamp}_{safe_tag}.pdf"
    try:
        (run_dir / "meta.json").write_text(
            json.dumps(
                {"contact_name": args.name, "stamp": stamp},
                ensure_ascii=False,
                indent=2,
            ),
            "utf-8",
        )
    except Exception:
        pass

    print(f"\n联系人：{args.name}")
    print(f"输出 PDF 文件名（为兼容性已做安全化）：{out_pdf.name}")
    if out_root != OUTPUT_DIR:
        print("提示：检测到 output/ 目录不可写，已自动把导出内容写到 /tmp 下的临时目录。")

    print("\n下一步：请切到微信聊天窗口，并点击一次“聊天内容区域”（确保焦点在聊天里）。")
    print(f"你有 {args.warmup_seconds:g} 秒缓冲时间，然后脚本会开始循环截图 + 翻页。")
    input("准备好后按回车开始（或 Ctrl+C 取消）：")
    time.sleep(args.warmup_seconds)

    if args.test_scroll_once:
        if args.activate_each:
            _activate_wechat()
        if args.focus_each:
            _focus_chat_region(region)

        print("测试模式：执行一次翻动/拖拽，请直接观察微信聊天窗口是否按预期移动。")
        if args.scroll == "wheel":
            _scroll_wheel(
                args.pageup,
                lines_per_tick=args.wheel_lines,
                direction=args.wheel_dir,
                unit=args.wheel_unit,
                pause_ms=args.wheel_pause_ms,
            )
        elif args.scroll == "drag":
            _drag_scrollbar(
                region,
                start_ratio=args.drag_start_ratio,
                end_ratio=args.drag_end_ratio,
                x_padding=args.drag_x_padding,
                steps=args.drag_steps,
                direction=args.drag_dir,
            )
        else:
            _press_pageup(args.pageup)
        print("测试完成：如果微信窗口没有明显移动，请调整方向或拖拽参数后再试。")
        return 0

    # 用感知哈希作为“画面是否变化”的判断依据；Pillow 不可用时退回 MD5
    last_ahash: Optional[int] = None
    last_md5: Optional[str] = None
    same_streak = 0
    images: list[Path] = []

    # 不使用“.tmp.png”这类点文件名，少数环境下可能触发奇怪的落盘限制/冲突
    tmp_png = run_dir / f"_tmp_capture_{os.getpid()}.png"
    try:
        for i in range(1, args.max_pages + 1):
            if args.activate_each:
                _activate_wechat()
            if args.focus_each:
                _focus_chat_region(region)
            _capture_region(region, tmp_png)
            md5 = _md5_file(tmp_png)
            ah = _ahash_file(tmp_png)

            # 判定“是否变化”：优先用感知哈希（允许微小变化），否则退回 MD5
            same = False
            if ah is not None and last_ahash is not None:
                # 距离越小越相似；阈值 10 在 16x16 ahash 下通常已经很相似
                same = _hamming(ah, last_ahash) <= 10
            elif last_md5 is not None:
                same = md5 == last_md5

            if same:
                # 可能翻页慢、抓到旧画面，重试几次
                changed = False
                for _ in range(max(0, args.retries)):
                    time.sleep(args.retry_wait)
                    _capture_region(region, tmp_png)
                    md5_2 = _md5_file(tmp_png)
                    ah_2 = _ahash_file(tmp_png)

                    if ah is not None and last_ahash is not None and ah_2 is not None:
                        if _hamming(ah_2, last_ahash) > 10:
                            md5 = md5_2
                            ah = ah_2
                            changed = True
                            break
                    elif last_md5 is not None and md5_2 != last_md5:
                        md5 = md5_2
                        changed = True
                        break

                if not changed:
                    same_streak += 1
                    print(
                        f"截图未变化（{same_streak}/{args.same_threshold}）：可能未成功翻页或已到最上方。"
                    )
                    if same_streak >= args.same_threshold:
                        print("连续多次未变化，判定已到最上方或 PageUp 无效，停止。")
                        break
                    # 尝试继续翻页再进入下一轮
                    if args.scroll == "wheel":
                        _scroll_wheel(
                            args.pageup,
                            lines_per_tick=args.wheel_lines,
                            direction=args.wheel_dir,
                            unit=args.wheel_unit,
                            pause_ms=args.wheel_pause_ms,
                        )
                    elif args.scroll == "drag":
                        _drag_scrollbar(
                            region,
                            start_ratio=args.drag_start_ratio,
                            end_ratio=args.drag_end_ratio,
                            x_padding=args.drag_x_padding,
                            steps=args.drag_steps,
                            direction=args.drag_dir,
                        )
                    else:
                        _press_pageup(args.pageup)
                    time.sleep(args.delay)
                    continue

            same_streak = 0

            out_png = pages_dir / f"page_{i:04d}.png"
            shutil.move(str(tmp_png), str(out_png))
            images.append(out_png)
            last_md5 = md5
            last_ahash = ah if ah is not None else last_ahash

            print(f"已保存 {out_png.name}")
            if args.scroll == "wheel":
                _scroll_wheel(
                    args.pageup,
                    lines_per_tick=args.wheel_lines,
                    direction=args.wheel_dir,
                    unit=args.wheel_unit,
                    pause_ms=args.wheel_pause_ms,
                )
            elif args.scroll == "drag":
                _drag_scrollbar(
                    region,
                    start_ratio=args.drag_start_ratio,
                    end_ratio=args.drag_end_ratio,
                    x_padding=args.drag_x_padding,
                    steps=args.drag_steps,
                    direction=args.drag_dir,
                )
            else:
                _press_pageup(args.pageup)
            time.sleep(args.delay)

    finally:
        try:
            tmp_png.unlink(missing_ok=True)
        except Exception:
            pass

    if not images:
        print("没有生成任何截图页，退出。")
        return 2

    print(f"\n开始合并 PDF（{len(images)} 页）……")
    _images_to_pdf(images, out_pdf)
    print(f"完成：{out_pdf}")
    print(f"截图页目录：{pages_dir}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
