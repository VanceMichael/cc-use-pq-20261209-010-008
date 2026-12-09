# 商品图档证据核查台

同一商品既可有平铺参照和实拍细节，也可有标注来源的场景渲染。值班人员收到的是自有格式的图档，先核对字节、身份、商品版次与参照，再从指定像素区域判断是否需要退回。商品显示计划须分别满足原图、细节、场景和披露条件。项目使用合成像素，不联网，不推断真实照片是不是 AI 生成。来源以受信任操作员登记的声明为准。

## 入门

使用 Node.js 22.15 或较新 22.x，在安装锁定依赖后运行 `npm test`。执行 `npm run build && npm run acceptance` 可看两件合成商品的完整办理流程。命令通过 `npm start -- --help` 查看。

- `pack EDITABLE IMAGE` 转换合成编辑图到二进制。`inspect` 查看身份，`layout` 回查头、元数据、图块和摘要。`preview` 可输出完整或指定区域的 PPM，`sample` 查询明确坐标，`patch` 输出两份同款同版图档的绝对色差图。
- `browse IMAGE OUT [FACTOR [X Y WIDTH HEIGHT [BROWSE-ID]]]` 由原寸图派生低分辨率浏览档（`SWBR`），记录来源图身份、缩小倍数与可查看范围 `view`/`coverage`；`inspect-browse` 回查浏览档。浏览档与原寸图分开校验摘要，损坏或夸大覆盖的资料不会被采信。
- `archive CATALOGUE NOTICES EVIDENCE [IMAGE ...]` 核对身份并制作完整可重放的证据档。相同字节仅保存一份。损坏图档或归属冲突不会替换原来的档案。原寸图（`SWCH`）与浏览档（`SWBR`）分节存放：仅含原寸图时为 v1，含浏览档时升为 v2，正式核查只读原寸分节。
- `audit EVIDENCE REPORT` 写出商品、图档和比对区域的结论。用 `verify` 核对报告与同一档案，差异退出码为 2。`compare` 可对照两次办理。`product`、`area`、`trace` 追查当前结果的独立依据。`issues`、`actions` 和 `summary` 分别列出问题、待办和总体状态。
- `display` 仅列出已通过的商品。`shelf EVIDENCE CHANNEL` 按声明的渠道要求选择有效主图和细节图。`issue` 为已通过商品写出带摘要的发布清单，`recheck` 独立复算。这里的发布为本地文件，摘要用于发现变动，不是公钥认证。
- `screen EVIDENCE TRIAGE` 仅依据浏览档给出可进入人工预览的候选清单（shortlist），并回报常驻内存相对空载的增量；`rescreen` 独立复算该清单，差异退出码为 2；`triage EVIDENCE PRODUCT` 追查单款的浏览结论、覆盖范围与保留意见。浏览结论与正式展示结论分开回查，通过浏览稿不会让商品进入 `display`、`shelf` 或 `issue`。

## 浏览档与人工预览

上架高峰先到的是缩小的浏览档，原寸图随后补齐。浏览档把每款图缩小（按倍数对图块取整通道平均），低分辨率足以判断整体配色偏移，但靠近缝边的局部变化会被平均掉，因此每份浏览档都明确写出它代表的原寸图 `source`、缩小倍数 `factor` 以及可查看的像素范围 `view`，并给出实际覆盖 `coverage`。

- 只覆盖局部的浏览档会保留 `fullView:false` 与范围说明，仍可进入人工预览，但不会被当成整图结论。
- 与本轮原寸图重新派生结果不一致的缩略图记为 `stale`，声明范围超出原图的记为 `overclaimed`，缺少原寸来源的记为 `unsourced`；这三类以及整体配色超差都会把该款挡在候选清单之外，且不能升格为正式结论。
- 损坏的浏览档在归档时即被拒绝；混在筛查输入里的损坏片会列入 `damaged`，不产生有效结论。
- 同一轮补原寸时，错版缩略图只作为浏览轨迹保留，原寸分节的完整核查（`audit` 起）继续可用且互不影响。
- 在测试用 64 份商品图档上，`screen` 的常驻内存相对空载增量不超过 48 MiB；处理逐份进行，不同时展开全部像素。

## 输入契约

商品册包含 `collection` 和 `variants`。每款填写 `id`、`revision`、`title`、`reference`、`requireDetail`、获准人员数组 `contributors` 和比较区域 `areas`。每条比较区域填写 `id`、`box`、通道允许差 `maxDelta` 和区域允许的超差像素数 `maxMisses`。比较使用同一坐标与各通道最大绝对差，超过允许值的像素才记为超差。比较范围缺失会保留待定。披露资料是 `image`、`origin` 与 `label` 的列表。渠道文件填写 `outlet`、`permitsRender`、`needsDetail`、`heroLimit`、`products`。选中列表为空时核对全册。

编辑图提供 `id`、`product`、`revision`、`author`、`origin`（`photograph` 或 `render`）、`purpose`（`reference`、`detail` 或 `hero`）、`source`（原图留空）、`width`、`height`、`background` 和 `rectangles`。色值为六位 RGB，区域采用整数左上坐标 `x`、`y` 以及 `width`、`height`，不包含右下端点。图档最大为 256×256 像素，图块为 16×16，靠边图块可短。文件支持直接 RGB 和定长计数色段，用相同外层摘要核对所有内部边界。示例见 `examples/stock.ts`。
