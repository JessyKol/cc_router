# 变更台账

| 编号 | 类型 | 来源与描述 |
|---|---|---|
| CHG-001 | bugfix / 变更级 | 用户要求回写已验证的本机修复：适配 CCR 3、独立安装依赖、验证 SQLite、单选隔离档案、共享 skills、简短命令，并保留 stop 的服务停止语义。 |

CHG-001 验证：11 组离线验证通过，覆盖安装与 SQLite 重建、重装保留凭据、Claude/Codex 单选、stop/off 区别、CLI 退出后网关保留、PATH、skills 和原生配置恢复；未调用模型 API。
