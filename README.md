# 商品图档证据核查台

同一商品既可有平铺参照和实拍细节，也可有标注来源的场景渲染。值班人员收到的是自有格式的图档，先核对字节、身份、商品版次与参照，再从指定像素区域判断是否需要退回。商品显示计划须分别满足原图、细节、场景和披露条件。项目使用合成像素，不联网，不推断真实照片是不是 AI 生成。来源以受信任操作员登记的声明为准。

## 入门

使用 Node.js 22.15 或较新 22.x，在安装锁定依赖后运行 `npm test`。执行 `npm run build && npm run acceptance` 可看两件合成商品的完整办理流程。命令通过 `npm start -- --help` 查看。

- `pack EDITABLE IMAGE` 转换合成编辑图到二进制。`inspect` 查看身份，`layout` 回查头、元数据、图块和摘要。`preview` 可输出完整或指定区域的 PPM，`sample` 查询明确坐标，`patch` 输出两份同款同版图档的绝对色差图。
- `archive CATALOGUE NOTICES EVIDENCE [IMAGE ...]` 核对身份并制作完整可重放的证据档。相同字节仅保存一份。损坏图档或归属冲突不会替换原来的档案。
- `audit EVIDENCE REPORT` 写出商品、图档和比对区域的结论。用 `verify` 核对报告与同一档案，差异退出码为 2。`compare` 可对照两次办理。`product`、`area`、`trace` 追查当前结果的独立依据。`issues`、`actions` 和 `summary` 分别列出问题、待办和总体状态。
- `display` 仅列出已通过的商品。`shelf EVIDENCE CHANNEL` 按声明的渠道要求选择有效主图和细节图。`issue` 为已通过商品写出带摘要的发布清单，`recheck` 独立复算。这里的发布为本地文件，摘要用于发现变动，不是公钥认证。

## 输入契约

商品册包含 `collection` 和 `variants`。每款填写 `id`、`revision`、`title`、`reference`、`requireDetail`、获准人员数组 `contributors` 和比较区域 `areas`。每条比较区域填写 `id`、`box`、通道允许差 `maxDelta` 和区域允许的超差像素数 `maxMisses`。比较使用同一坐标与各通道最大绝对差，超过允许值的像素才记为超差。比较范围缺失会保留待定。披露资料是 `image`、`origin` 与 `label` 的列表。渠道文件填写 `outlet`、`permitsRender`、`needsDetail`、`heroLimit`、`products`。选中列表为空时核对全册。

编辑图提供 `id`、`product`、`revision`、`author`、`origin`（`photograph` 或 `render`）、`purpose`（`reference`、`detail` 或 `hero`）、`source`（原图留空）、`width`、`height`、`background` 和 `rectangles`。色值为六位 RGB，区域采用整数左上坐标 `x`、`y` 以及 `width`、`height`，不包含右下端点。图档最大为 256×256 像素，图块为 16×16，靠边图块可短。文件支持直接 RGB 和定长计数色段，用相同外层摘要核对所有内部边界。示例见 `examples/stock.ts`。
