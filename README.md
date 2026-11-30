# cc_router

Claude Code / Codex 的 CCR 3 安装与启动入口。一次只选择一个客户端，使用 CCR 自己的配置目录；直接运行原生 `claude`、`codex` 仍使用各自原生配置。

## 安装或更新

环境：macOS / Linux、Node.js 22+、npm，以及所需的 Claude Code / Codex CLI。CCR 版本固定在 `CCR_VERSION`，当前适配 3.1.3。

```bash
cd ~/github/cc_router
bash install.sh && source ~/.claude-code-router/install-shell.sh
```

同一条命令可用于重装或更新。安装器会：

- 将 CCR 安装到 `~/.claude-code-router/runtime/`，不依赖原有全局 CCR。
- 验证 `better-sqlite3` 是否可加载；缺失时尝试安装、重建，再验证。
- 备份被更新的脚本和 SQLite 配置，保留现有供应商、API Key、其他配置与历史。
- 将 Claude Code / Codex 档案设置为 `scope: ccr`，最多保留一个已启用档案。新安装默认都不启用。
- 把简短命令加入 shell 配置；`source` 让当前终端立即使用新版入口。
- 更新前停止正在运行的 CCR。安装完成后使用 `ccr claude` / `ccr codex` 重新启动。

可选安装 Claude Code CLI：`bash install.sh --with-cc`。Codex CLI 需单独安装。

首次配置供应商：

```bash
ccr ui --no-gateway
```

在管理界面填写 API Key、确认模型 ID，并启用需要的供应商。模板里的模型名只是示例，以自己的账户可用模型为准。仓库的 `config.json` 是初始化模板，不要在仓库中填真实密钥。运行配置保存在 `~/.claude-code-router/config.sqlite`；已有 SQLite 时，修改模板不会覆盖它。

## 日常命令

| 命令 | 行为 |
|---|---|
| `ccr` | 打开单选菜单，只切换配置；菜单结束后按提示启动 |
| `ccr claude` | 只启用 Claude Code，自动启动网关并进入 CLI |
| `ccr codex` | 只启用 Codex，自动启动网关并进入 CLI |
| `ccr code` | `ccr claude` 的兼容别名 |
| `ccr start` | 只启动后台网关，不进入客户端 |
| `ccr stop` | 停止后台网关，保留 CCR 当前所选档案 |
| `ccr off` | 停止后台网关，并清空 CCR 当前所选档案 |
| `ccr status` | 查看 CCR 当前所选档案，不是网关存活探测 |
| `ccr ui` | 打开管理界面并启动网关；尚未配置供应商时用 `--no-gateway` |
| `ccr serve` | 在前台运行管理服务与网关 |
| `ccr sync-skills` | 重新发现并链接所选档案的共享资源 |
| `ccr vision` | 查看图片分流状态；`set 供应商/模型` 启用，`off` 关闭图片分流 |

`ccr claude`、`ccr codex` 会占用当前终端，供 CLI 交互。退出客户端后后台网关继续运行，方便下次使用；不用时可以执行 `ccr stop`。`ccr off` 比它多做的只是清空 CCR 档案选择，不切换系统 VPN，也不改变原生 `claude` / `codex` 的配置。

切换目标时会先停止已有网关，切换配置后重新启动；请在当前 CCR 客户端退出后切换。无需同时代理两个客户端。

## 续接历史会话与 CLI 参数

`ccr claude` 会自动把原生参数透传到 Claude Code，无需手动添加 CCR 的 `--` 分隔符：

```bash
ccr claude --resume                 # 打开历史会话选择
ccr claude --resume '会话ID或名称'   # 续接指定会话
ccr claude --continue               # 续接当前目录最近会话
ccr claude -r                      # --resume 的短参数
ccr claude -c                      # --continue 的短参数
ccr codex resume --last            # 透传给 Codex 的子命令与参数
```

历史仍按 CCR 隔离档案保存。当前档案的 `CLAUDE_CONFIG_DIR` 与原生 Claude 的目录不同，`ccr claude --resume` 和原生 `claude --resume` 的会话列表可能不同；没有把两套历史目录软链或合并。不同 CCR 档案的历史也分别保存。

`--preview` 放在目标名称后第一位时，仍是启动器的预览选项，不启动客户端。使用底层选择入口时，写成 `ccr select claude --launch -- --resume`，分隔符后全部作为原生 CLI 参数。

## 图片请求分流

应用支持把含图片的请求交给另一个支持视觉的 Gemini / GPT 等模型；普通请求仍沿用 GLM 或其他已选模型。分流默认关闭，不预置 API Key，也不会自动注册外部供应商。

1. 重装后运行 `ccr ui`，在供应商页面接入自己的 Gemini、OpenAI 或兼容服务，填写 Key，添加并启用支持图片和工具调用的准确模型 ID。
2. 用 `ccr vision set` 指定完整的 `供应商/模型`。下面是格式示例，需替换为自己已配置的名称：

```bash
ccr vision set 'gemini/实际视觉模型ID' --preview
ccr vision set 'gemini/实际视觉模型ID'
# 或选择自己已配置的 GPT 视觉模型：
# ccr vision set 'openai/实际视觉模型ID'
ccr claude
```

- `ccr vision` / `ccr vision status`：查看图片分流目标。
- `ccr vision off`：只移除本项目创建的图片规则，不停止整个 CCR，也不清空客户端选择。运行中的网关会重启以应用变化。
- 图片分流规则放在自定义规则列表最前面。使用 CCR 的结构化图片检测结果，不把文本里的 `image` 字样误判成图片。
- 图片仍在历史上下文中时，后续请求继续使用视觉模型；直到请求中不再包含图片后，才沿用原模型。不删除图片内容，也不把图片先压缩为文字。
- 图片请求的模型回退设置为关闭，避免视觉服务失败后又退回不识图的纯文本模型。普通请求的现有路由和回退规则保持原样。
- 启用分流时会为当前已启用供应商的模型声明网关图片输入能力，让客户端能够上传图片；关闭时恢复原值。原值保存在独立的 CCR 配置记录中，恢复只修改对应能力标记，保留其他元数据更新。
- 修改前备份 SQLite；修改时若网关运行则先停再启，建议在当前 CCR CLI 退出后配置。已打开的客户端需重新启动，以刷新模型能力列表。
- 添加新供应商或模型后可再次运行 `ccr vision set` 刷新能力声明。若目标供应商后来被停用或删除，启动器会提示修复目标或执行 `ccr vision off`。
- 重装保留分流规则和相关恢复记录。测试只模拟路由与服务启停，实际图片识别效果还需接入自己的 API 后验证。

## 配置隔离与 skills

- 代理配置位于 `~/.claude-code-router/profiles/<profile-id>/`，不写入原生 `~/.claude/settings.json` 或 `~/.codex/config.toml`。
- Claude Code 启动前自动发现 `~/.claude/skills/` 下的技能，包含 `synced/<同步ID>/` 中已下载的技能，逐个建立软链；排除隐藏目录及 `.trash`。
- 不固定同步 ID。下次启动会更新移动后的链接；运行中新增技能可先运行 `ccr sync-skills`，再在 Claude Code 中运行 `/reload-skills`。
- 原生的 `commands`、`agents`、`rules`、`CLAUDE.md` 若存在，也会链接到 Claude Code 档案。Codex 档案共享原生 `skills` 和 `AGENTS.md`。
- 只处理共享资源；同名独立文件保留原内容并提示，不覆盖。插件/MCP 的注册配置需在所用档案中单独配置。

如果以前已经被 CCR 接管了全局配置，可以用已有 `.ccr-original` 备份恢复。先预览，再执行：

```bash
node ~/.claude-code-router/restore-native-configs.cjs
node ~/.claude-code-router/restore-native-configs.cjs --apply
```

恢复脚本默认清空 CCR 档案选择；可加 `--agent claude` 或 `--agent codex`，只启用指定的隔离档案。脚本会备份当前文件，只撤销 CCR 管理项并保留无关更新。没有原始备份时会停止，不猜测凭据。恢复后重启客户端加载配置。

## 排错

**`Profile "claude" was not found or is disabled`**：通常仍调用了原版全局 CCR，检查：

```bash
source ~/.claude-code-router/install-shell.sh
command -v ccr
```

输出应为 `~/.claude-code-router/bin/ccr` 展开后的绝对路径。若仍指向别处，用 `type -a ccr` 检查自行设置的同名 alias / function。

**SQLite bindings 缺失**：重新运行安装器。它会验证模块，并尝试安装或重建。重建需要平台编译工具（macOS 的 Xcode Command Line Tools，Linux 的 Python / make / C++ 编译器）；Node 升级后也可能需要重建。

**没有可用模型**：用 `ccr ui --no-gateway` 检查供应商是否启用、Key 和模型 ID 是否正确。

**安装下载慢**：默认使用 npmmirror；可指定 registry，不改全局 npm 设置：

```bash
CCR_NPM_REGISTRY=https://registry.npmjs.org bash install.sh
```

安装路径可用 `CCR_INSTALL_DIR` 指定，末级目录必须是 `.claude-code-router`。shell 配置默认使用 `.zshrc` 或 `.bashrc`，可用 `CCR_SHELL_RC` 指定其他文件。源码与任何 SQLite 数据库、密钥、运行历史及平台二进制应分开保存。

## 验证

```bash
bash -n install.sh
node tests/run.cjs
```

测试使用临时安装目录和模拟 npm / CCR CLI，不调用模型 API、不修改原生客户端配置。SQLite 测试需要已经安装并可加载的私有运行环境，默认从 `~/.claude-code-router` 读取，或通过 `CCR_TEST_RUNTIME` 指定其根目录。
