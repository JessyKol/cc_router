# claude-code-router 可移植配置包

让 **Claude Code 跑非 Anthropic 的模型**(智谱 GLM / DeepSeek 等),省钱、国内可直连。
原理:claude-code-router (ccr) 在本地起一个代理,把 Claude Code 发出的 Anthropic 格式
请求翻译成 OpenAI 格式,转发给 GLM/DeepSeek,再把响应翻回去。Claude Code 全程以为
自己在跟 Anthropic 说话。

```
Claude Code  --(Anthropic格式)-->  ccr 本地代理  --(OpenAI格式)-->  智谱GLM / DeepSeek
```

## 这个包里有什么

| 文件 | 作用 |
|------|------|
| `install.sh` | 一键安装脚本(国内镜像加速,幂等可重复跑) |
| `config.json` | ccr 配置模板,已接好智谱 GLM + DeepSeek,留好 key 占位符 |
| `README.md` | 本说明 |

整个包只有几 KB,**拷到任何装了 Node 的机器上就能用**,依赖在目标机现装。

---

## 在新机器上使用(3 步)

### 前置:要有 Node.js 18+
```bash
node -v   # 没有的话,国内从 https://registry.npmmirror.com/-/binary/node/ 下二进制
```

### 第 1 步:跑安装脚本
```bash
cd ccr-portable
bash install.sh            # 只装 ccr + 写配置
# 或
bash install.sh --with-cc  # 顺带把 Claude Code 本体也装上
```
脚本会:
- 用淘宝镜像装 `@musistudio/claude-code-router`
- 把 `config.json` 复制到 `~/.claude-code-router/config.json`(旧配置自动备份)

### 第 2 步:填入真实 API key
编辑 `~/.claude-code-router/config.json`,把占位符换成真 key:
- `<你的智谱GLM-key>` → 智谱开放平台的 key(https://open.bigmodel.cn)
- `<你的DeepSeek-key>` → DeepSeek 的 key(https://platform.deepseek.com)

只填你要用的那个 provider 即可,另一个可以留着或删掉。

### 第 3 步:启动并使用
```bash
ccr start    # 启动本地路由器(后台常驻)
ccr code     # 通过路由器拉起 Claude Code(自动设好环境变量)
```
`ccr code` 等价于:设好 `ANTHROPIC_BASE_URL=http://127.0.0.1:3456` 后运行 `claude`。

常用命令:
```bash
ccr status   # 看路由器状态
ccr stop     # 停止
ccr restart  # 重启(改完 config.json 后用)
ccr ui       # 打开 Web 配置界面(可视化改配置)
```

---

## config.json 字段说明

### Providers(后端列表)
每个 provider 一个对象:
- `name` —— 自己起的标识(在 Router 里引用)
- `api_base_url` —— 该家的 OpenAI 兼容 chat completions 端点(注意要带 `/chat/completions` 全路径)
- `api_key` —— 真实 key
- `models` —— 这家可用的模型名列表
- `transformer` —— 格式转换器。不同家接口有细微差异,用对应 transformer 适配:
  - 智谱:`{"use": ["openrouter"]}`(通用 OpenAI 兼容)
  - DeepSeek:`{"use": ["deepseek"]}`(deepseek 专用,处理它的 reasoning 字段)

### Router(路由规则)
决定不同场景默认调哪个模型,格式 `provider名,model名`:
- `default` —— 默认模型(普通对话/编码)
- `background` —— 后台轻量任务(用便宜的小模型,如 glm-4.5-flash)
- `think` —— 需要深度推理时(这里配了 deepseek-reasoner)
- `longContext` —— 上下文超过 `longContextThreshold`(默认 60000 token)时切的模型
- `webSearch` —— 联网搜索任务

### 在 Claude Code 里手动切模型
进入 claude 后,用斜杠命令临时切:
```
/model zhipu,glm-5.2
/model deepseek,deepseek-reasoner
```

---

## 排错

**`ccr: command not found`**
ccr 装好了但不在 PATH。把全局 bin 加进 shell 配置:
```bash
echo 'export PATH="'"$(npm config get prefix)"'/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

**请求报 401 / 鉴权失败**
config.json 里的 key 没填或填错。检查 `~/.claude-code-router/config.json`。

**工具调用(读写文件/跑命令)行为异常**
说明该模型的 function calling 兼容性不完美。优先用 **GLM-5.2** 或 **deepseek-chat**
(两者工具调用支持较好)。deepseek-reasoner 推理强但工具调用偶尔抽风,适合 `think` 场景。

**改了 config.json 不生效**
ccr 是常驻进程,改完要 `ccr restart`。

**国内装包慢/超时**
脚本已用淘宝镜像(registry.npmmirror.com)。若仍慢,手动设全局:
```bash
npm config set registry https://registry.npmmirror.com
```

---

## 备注

- ccr 端口默认 `3456`,如冲突在 config.json 改 `PORT`。
- 模型名(如 `glm-4.6`)以各家平台文档为准,会随版本更新,用前确认。
- 想加更多后端(如通义千问 Qwen、Kimi 等),在 Providers 里照葫芦画瓢加一项即可,
  只要那家提供 OpenAI 兼容接口。
