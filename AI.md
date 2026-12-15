# TwoFig 1.3 · 通用接口 v1

**批量制图优先**　导入、项目管理、跨图修改、备注和拼图使用 [项目级接口](PROJECT.md)。命令为 node twofig.mjs project，MCP 工具为 twofig_project。该接口直接使用本机共享库，无需页面配对。默认只读。

## 当前页面的单图接口

**最短路径**　先 describe，取得 figure、rev 和曲线 id。需要统计再 query。批量修改前核对目标和用户授权。常规任务不需要源码、完整表格、SVG 或屏幕截图。只返回必要字段，避免把工具输出重复粘贴进对话。

## 接入方式

**MCP stdio**　将下面两个路径换成自己的绝对路径。支持本地 MCP 的客户端可以使用同一入口。Node 不在 PATH 时将 command 改成 node 可执行文件的绝对路径。无需传模型名称或模型密钥。

```json
{
  "mcpServers": {
    "twofig": {
      "command": "node",
      "args": ["D:/TwoFig/twofig.mjs", "mcp", "D:/TwoFig-Link"]
    }
  }
}
```

注册工具 twofig_describe、twofig_query、twofig_batch。每个工具的 arguments 直接使用下文的 params。客户端的配置位置和格式可能不同。MCP 标准输入输出采用换行分隔 JSON-RPC，支持 initialize、ping、tools/list 和 tools/call。诊断输出不要写入 stdout。

**命令行 / JSONL**　带本机命令行能力的 Codex、DeepSeek 客户端或其他程序可以调用。两端选择同一个专用目录。PowerShell 通过管道传中文时，先设置管道编码。

```powershell
$OutputEncoding = [Text.UTF8Encoding]::new($false)
node .\twofig.mjs init ..\TwoFig-Link
# 在 TwoFig 页面点「连接专用目录」并选中上述目录
node .\twofig.mjs describe ..\TwoFig-Link
'{"method":"describe","params":{"list":"columns"}}' | node .\twofig.mjs call ..\TwoFig-Link
```

**手工交换**　将一条 JSON 请求粘贴到页面「手工 JSON」执行，复制返回结果。此方式不要求目录权限和 Node。页面内也可以直接用 TwoFig.ai.describe(params)、TwoFig.ai.query(params)、await TwoFig.ai.batch(params)。TwoFig.summary() 是兼容用简报。

## 请求示例

每行独立。f7、rev1、series-c1 是占位示例，须用当前 describe 返回的实际值。预演和执行的 ops 保持一致。每次新意图用新的 requestId，超时重发原请求时严格保留原 ID、ifRev、ops。

```jsonl
{"method":"describe","params":{}}
{"method":"query","params":{"figure":"f7","ifRev":"rev1","series":"series-c1","scope":"working","select":"stats"}}
{"method":"query","params":{"figure":"f7","ifRev":"rev1","series":"series-c1","select":"rows","rows":[0,4],"limit":5}}
{"method":"batch","params":{"figure":"f7","ifRev":"rev1","mode":"preview","ops":[{"op":"series.style","id":"series-c1","color":"#2864a3","widthPx":2},{"op":"axis.range","axis":"y","min":0,"max":100}]}}
{"method":"batch","params":{"figure":"f7","ifRev":"rev1","mode":"apply","requestId":"example-001","ops":[{"op":"series.style","id":"series-c1","color":"#2864a3","widthPx":2},{"op":"axis.range","axis":"y","min":0,"max":100}]}}
```

### describe

默认返回当前图与前 12 条曲线。list 取 series 或 columns。order 从 0 开始，hidden 为当前视图状态，focus 表示选点、图例或临时单看。名字可重复，请用当前图的稳定 ID，不以列表序号写入。列表响应含 total、returned、truncated 和 nextCursor。后续请求使用同样条件加 cursor。游标只在本页有效，最多保留 64 个。只在 saved 为真时继续操作。

### query

要求 figure、ifRev、series。scope 取 raw 或 working。默认统计有效配对和 Y 极值。pairs 是 X/Y 都有效的行，plotted 是 pairs 减已排除配对数，忽略隐藏和屏幕裁切。missing.x、missing.y、missing.both 互斥。原始口径不考虑工作修改及排除。

明细必须开启「允许明细查询」，指定 select 为 rows，并提供 rows 或 xRange 二选一。行从 0 起，两端包含，保留原始顺序与重复 X。明细每页最多 50 行、约 8 KiB，当前页面累计 2000 行，不按工具分别计算。预算是减少无意传输的措施，不能限制拥有独立本机访问权限的程序。

### batch

preview 只校验和返回目标、警告，不写入。apply 需要页面勾选「允许修改当前图」，携带 requestId（1–96 个英文字母、数字、点、冒号、下划线或连字符）。单批最多 32 个操作，客户端请求最多 16 KiB。仅以下操作开放。

| op | 参数及含义 |
|---|---|
| series.style | id，color 为 #RRGGBB，widthPx 为 0.2–16，至少指定一个样式 |
| axis.range | axis 为 x 或 y，min 和 max 为有限数值，作用于整张图。可能重排手动刻度 |
| text.set | id 为 title、axis.x.title 或 axis.y.title，text 为 1–200 字符。title 是图内标题 |
| points.exclude | id 为曲线 ID，rows 为闭区间，最多 10000 行，reason 必填。跳过缺测，保留已有原因 |
| points.restore | id 和 rows 同上，恢复排除标记，不改变工作值 |

先在副本上组合操作，校验失败不提交。一个图件内的 delta、随机版本号和请求回执在同一 IndexedDB 事务中写入，成功后更新界面。changed 表示导致整批产生变化时的操作条数，不是数据点数。每个图保留最近 32 个成功回执，按 requestId 和规范化请求摘要去重，命中后返回原结果及 replayed。超出保留窗口不能保证找回原回执。撤销会生成新版本。

**错误处理**　STALE_REVISION 或 WRONG_FIGURE 要重新读取并判断，不能简单换版本强行重放。REQUEST_ID_REUSED 表示同 ID 内容不同。EDIT_IN_PROGRESS、UNSAVED_CHANGES 或 NOT_READY 应等待用户手动操作结束并确认状态。超时后先重发完全相同请求核对回执。不要为了重试生成新 ID。单图接口不提供 AI 新建图件、自动执行任意代码、写文件或剪贴板的权限。用户可在页面用「用此数据另画」新建不继承修改的图。

## 会话及验收

- 目录仅用于本机消息转交。页面写短期会话标记，客户端原子发布小请求，页面读后回复，客户端清理自己的临时文件。异常退出可能留下消息，不要选择云同步或多人可访问目录。目录内的令牌不是模型凭证，但可用于调用该会话，禁止公开。
- 约 650 ms 轮询一次，空闲 30 分钟自动断开，心跳有效期最多 60 秒，客户端等待约 20 秒。浏览器隐藏、挂起、锁屏或系统权限可能导致轮询延迟和超时。切图后重新授权。断开时会关闭写入和行读取。
- 真实目录验收建议先用合成示例。前台 describe 检查图名，再测试后台和唤醒延迟。默认 apply 应被拒绝。开启写入后测试改色、重发、撤销和断开。若浏览器不支持目录选择，使用手工 JSON。
- 本地协议不上传数据。外部客户端可能把响应发给其模型服务，使用前请检查数据范围。节约额度应以同任务、同模型对照实测，不用消息字节推算周额度。
