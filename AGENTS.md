# 工程约束

此项目维护 CCR 3 的可移植安装器与单选隔离启动入口。

- 本机 `~/.claude-code-router` 是用户运行数据，不是源码；不得复制数据库、密钥、日志、平台二进制进仓库。
- 修改先在 CHANGELOG.md 登记，引用变更编号。当前回写登记为 CHG-001。
- 保持 `ccr stop` 只停网关、保留选择。`ccr off` 停网关并清空 CCR 档案选择，不操作 VPN。
- Claude Code 与 Codex 最多启用一个，配置使用 `scope: ccr`。禁止写原生全局配置；恢复脚本须有备份且保留无关更新。
- 路径从安装目录或用户目录推导，禁止写死开发机用户名、Homebrew、Node 路径。
- 安装必须验证 Node 版本与 SQLite，保留已有凭据和其他配置；运行环境版本由 CCR_VERSION 管理。
- 修改验证：`bash -n install.sh`、`sh -n bin/ccr`、`node tests/run.cjs`。
- 使用临时目录、模拟安装和 CLI 测试；未经用户要求不调用收费模型或更改当前运行环境。
