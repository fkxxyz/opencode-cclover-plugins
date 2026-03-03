# OpenCode Replace Tool Plugin

一个 OpenCode 插件，提供精确字符串替换工具，用于替代内置的 edit 工具。

## 功能特性

- **精确字符串替换**：基于完全匹配的字符串替换，避免复杂的行号和哈希标记
- **安全检查**：
  - 必须先使用 Read 工具读取文件才能编辑
  - 检查 old_string 是否存在
  - 默认检查唯一性（防止误替换）
  - 验证 old_string 和 new_string 不同
- **批量替换**：支持 `replace_all` 参数替换所有匹配项
- **废弃标记**：自动标记内置 edit 工具为废弃状态

## 安装

### 方法 1：本地插件（推荐）

将此项目克隆或复制到你的项目中：

```bash
cp -r /run/media/fkxxyz/wsl/home/fkxxyz/pro/opencode-replace-tool/.opencode /path/to/your/project/
```

OpenCode 会自动发现并加载 `.opencode/plugin/` 目录中的插件。

### 方法 2：全局配置

在 `~/.config/opencode/opencode.json` 中添加：

```json
{
  "plugin": ["file:///run/media/fkxxyz/wsl/home/fkxxyz/pro/opencode-replace-tool/.opencode/plugin/replace.ts"]
}
```

### 方法 3：项目配置

在项目根目录的 `opencode.json` 中添加：

```json
{
  "plugin": ["file:///run/media/fkxxyz/wsl/home/fkxxyz/pro/opencode-replace-tool/.opencode/plugin/replace.ts"]
}
```

## 使用方法

### 基本用法

```typescript
// AI 会自动调用 replace 工具
// 1. 先读取文件
await read({ filePath: "/path/to/file.ts" });

// 2. 执行替换
await replace({
  file_path: "/path/to/file.ts",
  old_string: "const oldName = 'value';",
  new_string: "const newName = 'value';",
});
```

### 批量替换

```typescript
// 替换所有匹配项（例如重命名变量）
await replace({
  file_path: "/path/to/file.ts",
  old_string: "oldVariableName",
  new_string: "newVariableName",
  replace_all: true,
});
```

## 参数说明

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `file_path` | string | 是 | 要修改的文件的绝对路径 |
| `old_string` | string | 是 | 要替换的文本（必须完全匹配） |
| `new_string` | string | 是 | 替换后的文本（必须与 old_string 不同） |
| `replace_all` | boolean | 否 | 是否替换所有匹配项（默认 false） |

## 错误处理

插件会在以下情况返回错误：

- **未读取文件**：必须先使用 Read 工具读取文件
- **文件不存在**：指定的文件路径不存在
- **字符串未找到**：old_string 在文件中不存在
- **不唯一**：old_string 出现多次但 replace_all=false
- **相同字符串**：old_string 和 new_string 相同

## 工作原理

1. **读取追踪**：通过 `event` hook 监听 Read 工具的调用，记录已读取的文件
2. **替换工具**：提供 `replace` 工具，执行精确的字符串替换
3. **废弃标记**：通过 `tool.definition` hook 修改内置 edit 工具的描述，添加废弃警告

## 与 edit 工具的对比

| 特性 | edit 工具 | replace 工具 |
|------|-----------|--------------|
| 定位方式 | LINE#ID 格式 | 精确字符串匹配 |
| 复杂度 | 需要复制行号和哈希 | 直接复制文本 |
| 唯一性检查 | 通过行号保证 | 可选的字符串唯一性检查 |
| 批量操作 | 需要多个操作 | 单个 replace_all 参数 |
| 错误提示 | LINE#ID 不匹配 | 清晰的字符串匹配错误 |

## 开发

### 项目结构

```
opencode-replace-tool/
├── .opencode/
│   └── plugin/
│       └── replace.ts          # 插件主文件
├── package.json                # 包配置
└── README.md                   # 说明文档
```

### 技术栈

- **TypeScript**：类型安全的插件开发
- **@opencode-ai/plugin**：OpenCode 插件 SDK
- **Node.js fs/promises**：异步文件操作

## 许可证

MIT

## 作者

fkxxyz
