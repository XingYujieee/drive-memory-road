# Drive · 一条穿过记忆的路

开一辆旅行车，穿过七处由照片和地形资料重建的场景。这是 Blender 阶段 1 总装工程，包含七个可编辑站点和一个 three.js 走查页。

[机位对照](#机位对照) · [打开 Blender 工程](#打开-blender-工程) · [浏览器走查](#浏览器走查) · [制作记录与素材来源](#制作记录与素材来源)

[![Drive 九机位总览，包含牧场、月牙泉、雪山、北京、南京、吉萨、上海、旅行车尾随和工作总览](审计/阶段1地形总装/九机位总装复验.jpg)](审计/阶段1地形总装/九机位总装复验.jpg)

## 机位对照

点开机位查看前后变化，点击图片可打开大图。帧号对应 `world.blend` 时间轴。

<details>
<summary><strong>01 / 08 · 牧场出发与旅行车尾随</strong>（第 1 / 211 帧）</summary>

谷仓周围换成 Färlev 缓丘与草甸微地形。临时碎石路和草地共用高度场，牧径与草墩可以从斜俯视角度细看。

[![01 和 08 机位的新旧并排，显示旧山体和道路黑缝消失](审计/阶段1总装修正/01与08_并排对照.jpg)](审计/阶段1总装修正/01与08_并排对照.jpg)

[01 原图](审计/阶段1地形总装/总装01.png) · [08 原图](审计/阶段1地形总装/总装08.png) · [牧径细看](审计/阶段1总装修正/ST01_牧径细看.png)

</details>

<details>
<summary><strong>02 · 月牙泉</strong>（第 31 帧）</summary>

按鸣沙山高程定沙丘体量。木楼后方沙脊的迎风面为 12.5°，背风落沙面为 32.0°。主机位可见湖盆两端和木楼倒影。

[![月牙泉的新沙脊、木楼与月牙形水面](审计/阶段1地形总装/总装02.png)](审计/阶段1地形总装/总装02.png)

[沙脊剖面](审计/阶段1总装修正/ST02_沙脊剖面.png) · [沙脊侧看](审计/阶段1总装修正/ST02_沙脊侧看.png) · [02 与 03 新旧并排](审计/阶段1总装修正/02与03_并排对照.jpg)

</details>

<details>
<summary><strong>03 · 隔谷望梅里雪山</strong>（第 61 帧）</summary>

同一份远峰反照率和法线支持换光。可分别点开清晨与黄昏参考，观察卡瓦格博的刃脊、岩肋与中景林坡。

| 清晨 | 黄昏 |
| --- | --- |
| [![清晨，卡瓦格博东坡受到阳光照射](审计/阶段1地形总装/ST03_清晨.png)](审计/阶段1地形总装/ST03_清晨.png) | [![黄昏，同机位的背光山峰](审计/阶段1地形总装/ST03_黄昏.png)](审计/阶段1地形总装/ST03_黄昏.png) |

[03 总装机位](审计/阶段1地形总装/总装03.png) · [02 与 03 新旧并排](审计/阶段1总装修正/02与03_并排对照.jpg)

</details>

<details>
<summary><strong>04–07 · 北京、南京、吉萨、上海</strong></summary>

| 机位 | 时间轴 | 画面 |
| --- | ---: | --- |
| 04 北京 | 91 | [银杏中轴与角楼](审计/ST04封版/验收.md) |
| 05 南京 | 121 | [梧桐老路参考](References/ST05_南京/) |
| 06 吉萨 | 151 | [隔河望吉萨参考](References/ST06_吉萨/) |
| 07 上海 | 181 | [浦江西岸参考](References/ST07_上海/) |

第 241 帧是工作总览。

</details>

## 打开 Blender 工程

[下载完整工程 ZIP](https://github.com/XingYujieee/drive-memory-road/archive/refs/heads/main.zip)。也可以用 Git 克隆。

```sh
git clone https://github.com/XingYujieee/drive-memory-road.git
```

用 **Blender 4.5 LTS** 打开根目录的 [`world.blend`](world.blend)，保持 `stations/` 和 `shared/` 的相对路径，以便总装载入链接库。

<details>
<summary><strong>展开目录说明</strong></summary>

| 目录 | 内容 |
| --- | --- |
| [`stations/`](stations/) | 七站的 Blender 文件与高度图 |
| [`shared/`](shared/) | 链接材质、道具、植被与环境 |
| [`export/`](export/) | glTF、LOD、16 位高度图和运行时清单 |
| [`runtime/`](runtime/) | 正式行车页（`runtime/drive/`）与 three.js 白模走查页 |
| [`审计/`](审计/) | 机位出图、对照与复验记录 |

</details>

## 浏览器：正式行车页

在工程根目录启动本地服务器，打开 [行车页](http://localhost:8000/runtime/drive/)。七站按 `world_manifest.json` 摆放，随车流式加载；天空、太阳、雾和色调随太阳钟走，每站用自己的主时相。

```sh
python3 -m http.server 8000
```

| 操作 | 键盘 | 触屏 |
| --- | --- | --- |
| 油门 / 刹车倒车 | W ↑ / S ↓ | 右半屏按住 / 右下三分之一按住 |
| 转向 | A D / ← → | 左半屏左右拖 |
| 加速、手刹 | Shift、空格 | — |
| 环视、回到路上 | 鼠标拖动、R | — |

**在线版**：<https://xingyujieee.github.io/drive-memory-road/>（手机可直接打开）。站点由 `tools/build_pages.sh` 生成，发布在 `gh-pages` 分支。

到站时会弹出这一站的旅行照片：Enter 或点卡片打开，← → 翻页，Esc 回到车上。

网址参数：`?auto` 自动沿路线巡游；`?cam=01`…`09` 放到 Blender 主机位（与渲染对照用）；`?phase=0..4` 指定时相；`?q=low|high` 指定画质档。旧的白模走查页仍在 [`runtime/`](http://localhost:8000/runtime/)。

## 制作记录与素材来源

[阶段 1 逐图复验](审计/阶段1总装修正/逐图复验.md) · [阶段制作约定与待办](docs/阶段1制作约定.md) · [素材来源与各自许可](素材来源.md)
