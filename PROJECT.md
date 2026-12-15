# TwoFig 项目级接口

用于 Codex、DeepSeek 和其他可运行本机命令或 MCP 的工具。优先用此入口完成导入、跨图排版和拼图。无需打开浏览器、切图、目录轮询、截图探测或编写页面脚本。分析、转换及图形选择由调用者决定，不按谱型匹配模板。

## 直接调用

Node.js 24+。使用已初始化的本机共享库。首次使用可先运行 TwoFig.cmd 建库。后续即使关闭页面和服务也能使用。默认只读。只在用户授权修改时给进程添加 --write。项目写入独立于页面单图的权限开关，作用范围为当前 Windows 用户的整个 TwoFig 共享库。浏览器独立库不在此范围内。

以下 PowerShell 示例用同一份计划完成两张图和一张拼图。将目录、文件名和列对应关系替换为实际值。不要读取整份实验数据进模型。

```powershell
$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$cli = 'D:/TwoFig/twofig.mjs'
$dir = 'D:/实验数据'
$files = @('a.csv','b.csv')
function Invoke-TwoFigProject($body) {
  $body | ConvertTo-Json -Compress -Depth 12 | node $cli project $dir --write | ConvertFrom-Json
}
$info = Invoke-TwoFigProject @{mode='inspect'; files=$files; folder='实验组'}
$info.files | ConvertTo-Json -Depth 6 -Compress
# 先核对列名、单位、有效数和范围，再构造计划
$plan = @{
  mode='preview'; ifRev=$info.rev; files=$files; folder='实验组'
  defaults=@{xTitle='Time (s)'; legend=$false}
  figures=@(
    @{file=0; x='c0'; y='c1'; name='A'; note='样品 A'}
    @{file=1; x='c0'; y='c1'; name='B'; note='样品 B'}
  )
  board=@{name='对比图'; cols=2; width=180; number='a'}
}
$check = Invoke-TwoFigProject $plan
if (!$check.ok) { throw ($check | ConvertTo-Json -Compress) }
$plan.mode='apply'
$plan.ifRev=$check.rev
$plan.requestId=[guid]::NewGuid().ToString()
Invoke-TwoFigProject $plan
```

命令从标准输入逐行接收 JSON。已知列时可省略 inspect，直接 preview 取得 rev。已有可信 rev 且已核对计划时也可直接 apply。三个模式中的 files 及顺序应保持一致，文件内容或库版本变化会导致整批拒绝。返回结果只含摘要、配对数、图 ID、拼图 ID 和版本等必要信息。

## 请求字段

- **inspect** 支持 files、folder、offset、columnOffset。每页返回 16 张图、每份文件 8 列。next 为下一页偏移，null 表示结束。列的 n、missing、invalid、min、max 是原始列统计。preview 的 validPairs 按新图与曲线顺序统计有效 X/Y 配对，已有图返回 null。
- **files** 最多 26 份，合计不超过 64 MiB。只接收输入目录直接下属的 CSV、TSV、TXT 普通文件名。可用 {"name":"a.csv","encoding":"gb18030","header":true,"sep":","} 指明编码和分隔符。默认 UTF-8、首行列名、自动分隔。不会修改原件。
- **figures** 每批 1 到 26 张。新图需 folder、name、从 0 开始的 file 下标和 x、y 列 ID。多曲线可传 y 数组，x 为共享列或等长数组。多张图可引用同一文件，按内容哈希去重。改已有图用 {"id":"返回的图ID","note":"新备注"}。修改时传 folder 表示移动，省略则留在原项目。缺失的目标项目自动建立。已有图需已完成当前存储版本初始化。
- **defaults** 与单图支持 xTitle、yTitle、xRange、yRange、reverseX、legend、title、tickSize、axisSize 和 lines。范围是 [最小值,最大值,等分数]，等分数 1 到 10。reverseX 为 true 时仅反转显示方向。title 和 legend 是显示开关。lines 按顺序或稳定 id 设置 name、color、width、mode（line、dash、points）、dots、radius、hidden。单图指定项覆盖公共值。省略的属性保持原状。
- **board** 可选，按 figures 顺序引用原图。支持 name、cols（0 自动或 1–4）、width、gx、gy（毫米）、number（a、A、(a)、(A)、无）、note。同项目已有同名拼图时拒绝，避免覆盖旧图。
- **apply** 需 ifRev、requestId 和进程写权限。后台将来源、图件差量、备注、索引、版式和回执放在同一 SQLite 事务。失败时 changed=0，index 从 0 开始。超时用完全相同的请求重试，保留最近 64 个成功回执。STALE_REVISION 时重新检查并决定是否调整计划。不要盲目替换版本。跨图写入不进入浏览器单图撤销栈。核对结果时优先使用返回 ID，必要时刷新共享工作台检查一次最终版面。

## MCP stdio

```json
{"mcpServers":{"twofig-project":{"command":"node","args":["D:/TwoFig/twofig.mjs","project-mcp","D:/实验数据"]}}}
```

工具名 twofig_project，参数与命令行一致。配置默认只读，用户授权后可在 args 末尾添加 "--write" 并重启此 MCP 进程。只将受信任的目录和客户端接入。外部模型可能看到返回的名称和统计量。当前单图的取点、排除、恢复和按行查询仍见 AI.md。
