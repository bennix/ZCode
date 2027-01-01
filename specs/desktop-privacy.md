# 桌面隐私版 3.14.53
macOS、Windows、Linux 统一关闭事件、日活、ARMS、渲染动作、首字延迟与 CLI OTLP。环境变量及灰度不得开启。已有设备状态文件由设备服务管理，不迁移、不删除。统计入口不读写身份。
启动 → shared 固定关闭 → Main 返回禁用配置，Host 不向 Agent 传遥测参数，CLI 不初始化 SDK。
公开配置与场景读取（/api/v1/client/configs、/api/v1/client/scenes） → Electron 请求构造或 NodeApiClient 合并请求头 → 去除设备标识 → 保留原有缓存和错误处理。失败不尝试带标识重发。登录、计费、更新和模型路径保持原契约。
验收覆盖强制注入端点、真实 HTTP 抓取、配置响应、非配置请求头及独立 CLI。无队列或协议变更。
