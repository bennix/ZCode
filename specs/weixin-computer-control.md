# 微信远程电脑控制

微信是桌面 Agent 的另一个输入通道，不另起控制 Agent、模型或远程桌面服务。
复用已绑定微信用户鉴权、工作目录限制、任务权限、CommandInbox、停止与文件回传。

- `/computer`、`/电脑`：说明用法并查询当前工作区电脑控制插件状态。
- `/computer on|off`（开启/关闭）：空闲时通过既有插件服务写入当前工作区开关。
  该开关与桌面共享，不声称为任务私有。运行中拒绝切换，提示先 `/stop`。
- `/computer <要求>`、`/电脑 <要求>`、`控制电脑 <要求>`：检查开关后交给当前
  任务的主 Agent；跳过图片生成意图分类，不更改默认模型或思考强度。
- `/computer stop`（停止）：复用 `/stop`，不新建取消状态。
- `/tasks`、`/status`、`/guide`、`/continue`、`/permission` 继续复用。

只控制当前桌面 Host 的电脑。本轮不把 SSH/Docker 工作区当作本机桌面；提示先
切换微信本地工作目录。macOS 系统权限仍由用户在桌面设置中授予，微信不绕过。
截图必须来自实际 Driver 截图，保存实际字节后经 SendWeixinFile 回传，不生图伪造。

```mermaid
sequenceDiagram
  participant WX as 已配对微信用户
  participant Bot as BotsService
  participant Plugin as 当前工作区插件服务
  participant Task as 既有任务/CommandInbox
  participant Driver as 桌面 Cua Driver
  WX->>Bot: /computer 请求
  Bot->>Bot: 验证用户、命令和本地工作区
  Bot->>Plugin: 查询或更新唯一插件开关
  Bot->>Task: 现有 sendPrompt / guideTask
  Task->>Driver: 既有权限边界内执行
  Driver-->>Task: 真实状态、截图、结果
  Task-->>WX: 进度、批准询问、实际文件
  WX->>Bot: /computer stop
  Bot->>Task: 既有 stopGeneration
```

验收：未授权用户不改变开关；开启/关闭幂等；运行中不切换；远端工作区不串到
本机；关闭时任务不提交；电脑任务不调用图像意图模型；任务批准、引导、停止和
实际图片文件回传继续使用已有路径。自动测试使用模拟微信通道，不伪称真实手机验收。
