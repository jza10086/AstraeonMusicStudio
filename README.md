# Astraeon Music Studio

面向人工微调与 AI 协作的本地多轨 MIDI 工作站。React + TypeScript 负责时间线、钢琴卷帘和混音控制，Python 负责乐谱、音频渲染、工程历史和 MCP。所有操作共用一个本地工程服务。

## Windows 启动

安装 Node.js 22.12 以上版本、uv 和 FFmpeg，确保命令在 PATH。首次运行 `setup.cmd` 会通过 uv 建立 Python 3.12 虚拟环境、安装依赖并构建前端。之后双击 `start.cmd` 打开 [编辑器](http://127.0.0.1:8731/)。`start.cmd --headless` 仅启动服务，关闭浏览器后服务仍可供 AI 使用。

首次启动会复制一份《海上末班车》示例工程。点击左上角工程名新建、切换或重新载入示例副本。每次编辑自动写入 `data/projects/<id>/project.json`。快照和导出结果分别保存在同目录的 `versions` 和 `exports`。同时只运行一个服务实例。不要在服务运行时用文件编辑器覆盖当前乐谱。

- 按空格播放或暂停。点击时间线定位，拖动小节标尺选择范围，再按循环按钮试听。
- 双击卷帘空白处添加音符，或选铅笔单击。拖动改变位置和音高，拖动右边缘改变时值。右键删除，在力度区上下拖动调整力度。
- M 为静音，S 为独奏。轨道锁保护音符和轨道删除，音量、声像及混响仍可调整。
- Ctrl+Z 撤销，Ctrl+Y 重做。切换工程会清空撤销历史。对比编曲时先分别保存快照，点击版本名称载入，载入本身也可以撤销。
- 可把一份自备的 GM SF2 放在 `data/sounds/`，启动时加载按文件名排序的首份 SF2 的 0 和 128 音色库。音源与本地工程不进入 Git。工程引用 SF2 时需保持相同的音源可用。

## AI 与命令行

MCP 客户端以标准输入输出启动项目内的 `.venv/Scripts/python.exe`，传入 `-B` 和 `agent.py` 的绝对路径。服务仅监听 127.0.0.1:8731，MCP 和 CLI 会按需启动。浏览器中直接播放需要先有一次人工交互，后台渲染不需要打开浏览器。

在本机当前安装目录中，若要为 Codex 注册，可执行以下命令。

```powershell
codex mcp add astraeon-music-studio -- F:/AIMusic/AstraeonMusicStudio/.venv/Scripts/python.exe -B F:/AIMusic/AstraeonMusicStudio/agent.py
```

也可以在项目目录直接调用同一组工具。

```powershell
.venv/Scripts/python.exe -B agent.py --help
.venv/Scripts/python.exe -B agent.py get_project
.venv/Scripts/python.exe -B agent.py read_score
```

- `get_project` 获取工程摘要、当前选区、轨道 ID 和 revision。`read_score` 默认读取选区内的当前轨道，传入 track 为 `*` 可读取所有轨道。
- 每四分音符 960 tick。音符使用 `[绝对起点, 时长, MIDI 音高, 力度]`。区间按音符起点计算，含起点、不含终点。速度点为 `[tick, BPM]`，标记为 `[tick, 名称]`。
- `apply_edits` 接收一次提交的变更列表。先取最新 revision，编辑时原样传回。存在新改动时先重新读取乐谱。任一操作失败则整批不提交。一次提交可以用一次 `history` 撤销。
- `render_preview` 返回本地 WAV 路径和峰值、均方根电平。`export_music` 导出完整 MIDI、WAV 或 MP3，音频指定 stem 可单独导出任一轨。
- 例如，先读选区和相邻段落，调用 `save_version`，再用返回的新 revision 提交下面的 changes。示例仅替换《海上末班车》副本的第一小节钟琴。

```json
[
  {"op":"replace","track":"bell","start":0,"end":3840,
   "notes":[[0,960,69,88],[1200,720,74,85],[1920,480,76,80],[2400,1440,78,94]]},
  {"op":"track","track":"bell","fields":{"volume":0.68,"pan":0.15,"reverb":0.28}}
]
```

## 范围和开发

支持固定拍号、变速的标准 MIDI 0/1。导入以音符为主，按乐器拆轨，读取初始音量、声像、混响等，不还原连续控制器、弯音和专属音源效果。MIDI 导出包含全部音轨，音频导出遵循静音和独奏。每次音频渲染最长 12 分钟，单音最长 90 秒。分段预览与导出共用渲染器。MP3 编码使用 FFmpeg。

启动 Python 服务后，运行 `npm run dev` 进行前端开发，运行 `npm run build` 更新桌面启动器使用的静态文件。后端测试执行 `.venv/Scripts/python.exe -B -m unittest discover -s tmp/test`。本地服务使用单进程内存状态，开发时可用环境变量 ASTRAEON_DATA 指定独立工程库。
