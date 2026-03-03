# OpenCode Replace Tool Plugin

An OpenCode plugin that provides an exact string replacement tool as an alternative to the built-in edit tool.

## Features

- **Exact String Replacement**: Replace text based on exact string matching, avoiding complex line numbers and hash tags
- **Safety Checks**:
  - Must read file with Read tool before editing
  - Verifies old_string exists in file
  - Checks uniqueness by default (prevents accidental replacements)
  - Validates old_string and new_string are different
- **Batch Replacement**: Supports `replace_all` parameter to replace all occurrences
- **Deprecation Warning**: Automatically marks the built-in edit tool as deprecated

## Installation

### Method 1: Local Plugin (Recommended)

Clone or copy this project to your project:

```bash
cp -r /run/media/fkxxyz/wsl/home/fkxxyz/pro/opencode-replace-tool/.opencode /path/to/your/project/
```

OpenCode will automatically discover and load plugins in the `.opencode/plugin/` directory.

### Method 2: Global Configuration

Add to `~/.config/opencode/opencode.json`:

```json
{
  "plugin": ["file:///run/media/fkxxyz/wsl/home/fkxxyz/pro/opencode-replace-tool/.opencode/plugin/replace.ts"]
}
```

### Method 3: Project Configuration

Add to `opencode.json` in your project root:

```json
{
  "plugin": ["file:///run/media/fkxxyz/wsl/home/fkxxyz/pro/opencode-replace-tool/.opencode/plugin/replace.ts"]
}
```

## Usage

### Basic Usage

```typescript
// AI will automatically call the replace tool
// 1. Read the file first
await read({ filePath: "/path/to/file.ts" });

// 2. Perform replacement
await replace({
  file_path: "/path/to/file.ts",
  old_string: "const oldName = 'value';",
  new_string: "const newName = 'value';",
});
```

### Batch Replacement

```typescript
// Replace all occurrences (e.g., rename a variable)
await replace({
  file_path: "/path/to/file.ts",
  old_string: "oldVariableName",
  new_string: "newVariableName",
  replace_all: true,
});
```

## Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `file_path` | string | Yes | Absolute path to the file to modify |
| `old_string` | string | Yes | Text to replace (must match exactly) |
| `new_string` | string | Yes | Replacement text (must differ from old_string) |
| `replace_all` | boolean | No | Replace all occurrences (default false) |

## Error Handling

The plugin returns errors in the following cases:

- **File not read**: Must read file with Read tool first
- **File not found**: Specified file path doesn't exist
- **String not found**: old_string doesn't exist in file
- **Not unique**: old_string appears multiple times but replace_all=false
- **Same strings**: old_string and new_string are identical

## How It Works

1. **Read Tracking**: Monitors Read tool calls via `event` hook to track read files
2. **Replace Tool**: Provides `replace` tool for exact string replacements
3. **Deprecation Marking**: Modifies built-in edit tool description via `tool.definition` hook to add deprecation warning

## Comparison with edit Tool

| Feature | edit Tool | replace Tool |
|---------|-----------|--------------|
| Positioning | LINE#ID format | Exact string matching |
| Complexity | Copy line numbers and hashes | Copy text directly |
| Uniqueness Check | Guaranteed by line numbers | Optional string uniqueness check |
| Batch Operations | Multiple operations needed | Single replace_all parameter |
| Error Messages | LINE#ID mismatch | Clear string matching errors |

## Development

### Project Structure

```
opencode-replace-tool/
├── .opencode/
│   └── plugin/
│       └── replace.ts          # Main plugin file
├── package.json                # Package configuration
└── README.md                   # Documentation
```

### Tech Stack

- **TypeScript**: Type-safe plugin development
- **@opencode-ai/plugin**: OpenCode plugin SDK
- **Node.js fs/promises**: Async file operations

## License

MIT

## Author

fkxxyz
