## 微信聊天记录导出（Mac，截图转 PDF）

这个小工具通过 **“自动翻页 + 截图”** 的方式，把 Mac 电脑微信里某个联系人的聊天窗口导出为 **多页 PDF**。

特点：
- 不读取/不解析微信数据库，不涉及解密
- 适合“几千条”的量级（本质是多页截图）
- 需要你给微信和终端授予 macOS 的权限（系统要求）

---

### 1. 环境准备

1. 确认有 Python 3：
   - 终端执行：`python3 --version`

2. 安装依赖（只用于把 PNG 合并成 PDF）：
   - `python3 -m pip install --break-system-packages -r requirements.txt`

> 如果你使用 venv，也可以在 venv 里安装依赖。

---

### 2. 授权（必须）

工具需要两类权限：

1. **辅助功能（Accessibility）**：用于模拟按键 `Page Up` 翻页  
2. **屏幕录制（Screen Recording）**：用于截图

路径（macOS）：
- 系统设置 → 隐私与安全性 → 辅助功能：给“终端/你运行脚本的 App（如 iTerm）”勾选
- 系统设置 → 隐私与安全性 → 屏幕录制：同上

改完权限后，通常需要**退出并重新打开终端**。

---

### 3. 使用方式

1. 打开 Mac 电脑微信，进入你要导出的那个人的聊天窗口
2. 把聊天窗口放到一个固定位置（导出过程中不要拖动/缩放窗口）
3. 在终端运行：

```bash
python3 export_wechat_chat.py --name "张三"
```

第一次运行会弹出一个全屏的选框界面：
- 用鼠标拖拽，框选“**聊天内容区域**”（尽量不要包含输入框/顶部栏）
- 松开鼠标后会保存配置

如果你的 Python 环境缺少 `tkinter`（报错类似 `No module named '_tkinter'`），脚本会自动切换到“**鼠标定位**”模式：
- 为了避免 Terminal 抢焦点，脚本会在你回车后自动切到微信，并给你 3 秒倒计时把鼠标移到左上角/右下角后再采样
- 建议把微信窗口放到主屏幕上再选（多显示器下坐标换算更稳定）

然后按提示：
- 回到微信窗口，**点击聊天内容区域一次**（确保焦点在聊天里）
- 回到终端按回车开始

输出会在 `output/` 下生成：
- `output/wechat_<时间戳>_<name>.pdf`
- `output/wechat_<时间戳>_<name>/pages/*.png`（每页截图，方便你复用/检查）

---

### 4. 常用参数

- `--max-pages 500`：最多导出多少页（默认 500）
- `--pageup 8`：每页截图后按多少次 PageUp（默认 8，越大翻得越快但可能漏）
- `--delay 0.35`：每次翻页后的等待时间秒（默认 0.35；机器慢可调大）
- `--reset-region`：重新框选截图区域
- `--same-threshold 5`：连续多少次截图不变化才停止（默认 5；避免第二页误判停止）
- `--out-dir <目录>`：指定输出目录（默认 `output/`；如果写入失败会自动回退到 `/tmp`）
- `--scroll pageup|wheel|drag`：翻页方式；如果发现导出的 PDF 每页都一样，优先改用 `wheel` 或 `drag`
- `--wheel-lines 6`：滚轮模式下每次滚动的“行数”，越大滚得越快
- `--wheel-unit line|pixel`：滚轮单位；`pixel` 往往比 `line` 更像一大段一大段移动
- `--wheel-pause-ms 0`：滚轮事件之间的暂停毫秒数，适合让某些应用更稳定响应
- `--wheel-dir up|down`：滚轮方向；如果发现滚动方向反了或不生效，可尝试 `down`
- `--activate-each`：每页截图前都尝试把微信切到前台（更稳但会打断其它操作）
- `--focus-each`：每页翻页前都点击一次聊天区域中心（解决 PageUp/滚轮不生效，推荐开启）
- `--drag-start-ratio 0.82`：拖拽模式起点，表示从聊天区域顶部往下的相对位置
- `--drag-end-ratio 0.28`：拖拽模式终点，表示从聊天区域顶部往下的相对位置
- `--drag-x-padding 7`：拖拽模式抓滚动条时距离右边缘的距离
- `--drag-dir up|down`：拖拽方向；如果发现方向反了，改成 `down`
- `--test-scroll-once`：只执行一次翻动/拖拽，不截图，适合先肉眼验证方向和是否抓到滚动条

示例（更稳、更慢）：

```bash
python3 export_wechat_chat.py --name "张三" --pageup 6 --delay 0.6
```

如果导出的 PDF 每页都一样（常见于 PageUp 在你的微信版本里不生效），请用滚轮模式：

```bash
python3 export_wechat_chat.py --name "张三" --pageup 8 --scroll wheel --wheel-lines 6 --delay 0.4 --focus-each
```

如果滚轮能动，但只是一行行慢慢滚，改用“像素级大步滚动”：

```bash
python3 export_wechat_chat.py --name "张三" --scroll wheel --wheel-unit pixel --wheel-lines 120 --pageup 8 --delay 0.4 --activate-each --focus-each
```

如果滚轮已经能动，但一行行滚太慢，改用滚动条拖拽模式：

```bash
python3 export_wechat_chat.py --name "张三" --scroll drag --delay 0.5 --activate-each
```

如果拖拽距离太小或太大，可以调整这两个参数：

```bash
python3 export_wechat_chat.py --name "张三" --scroll drag --drag-start-ratio 0.88 --drag-end-ratio 0.18 --delay 0.5 --activate-each
```

如果拖拽方向反了：

```bash
python3 export_wechat_chat.py --name "张三" --scroll drag --drag-dir down --delay 0.5 --activate-each
```

如果不确定到底有没有抓到滚动条，先用单步测试：

```bash
python3 export_wechat_chat.py --name "张三" --scroll drag --drag-dir up --activate-each --test-scroll-once
```

---

### 5. 常见问题

1) 一开始就停止，只导出 1 页  
通常是微信窗口没获得焦点，PageUp 没生效：
- 确保你点过“聊天内容区域”
- 确保终端有“辅助功能”权限

2) 截图区域偏移/大小不对  
- 运行时带 `--reset-region` 重新框选
- 导出过程中不要移动/缩放微信窗口

3) 到顶后怎么判断结束？  
工具会比较前后截图，如果连续两页完全相同，会认为已经到最上方并停止。
