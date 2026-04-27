import { Plugin, tool } from "@opencode-ai/plugin";
import { readFile, writeFile } from "fs/promises";
import { existsSync } from "fs";
import { resolve } from "path";

/**
 * OpenCode Replace Tool Plugin
 * 
 * Provides a simple string-based replacement tool as an alternative to the
 * complex LINE#ID-based edit tool. Requires files to be read before editing
 * to ensure safety and context awareness.
 */
export const ReplaceToolPlugin: Plugin = async (ctx) => {
  // Track which files have been read in the current session
  const readFiles = new Set<string>();
  
  // File locks to prevent concurrent modifications
  const fileLocks = new Map<string, Promise<void>>();

  return {
    // Register the replace tool
    tool: {
      replace: tool({
        description: `Performs exact string replacements in files.

🚨 CRITICAL EFFICIENCY RULE: When making multiple replacements, you MUST call all replace tools in parallel within ONE message. DO NOT make sequential calls across multiple messages.

Decision rule:
- If there are 3+ independent exact-string edits, sequential replace calls are forbidden unless batching is impossible.
- First read and identify the full replacement set, then batch all independent replace calls in one message.
- If one candidate fails due to non-unique or unmatched old_string, re-read the relevant section and re-batch the remaining independent replacements. Do not fall back to exploratory one-by-one replace.

Correct (parallel - all in one message):
✅ One message with multiple <invoke name="replace"> blocks - all execute simultaneously

Wrong (sequential - multiple messages):
❌ Message 1: One replace → wait for result
❌ Message 2: Another replace → wait for result
❌ This wastes time and tokens

---

Usage:
- You must use your Read tool at least once in the conversation before editing. This tool will error if you attempt an edit without reading the file.
- When editing text from Read tool output, ensure you preserve the exact indentation (tabs/spaces) as it appears AFTER the line number prefix. The line number prefix format is: spaces + line number + tab. Everything after that tab is the actual file content to match. Never include any part of the line number prefix in the old_string or new_string.
- ALWAYS prefer editing existing files in the codebase. NEVER write new files unless explicitly required.
- Only use emojis if the user explicitly requests it. Avoid adding emojis to files unless asked.
- The edit will FAIL if old_string is not unique in the file. Either provide a larger string with more surrounding context to make it unique or use replace_all to change every instance of old_string.
- Use replace_all for replacing and renaming strings across the file. This parameter is useful if you want to rename a variable for instance.
- Each replacement is independent and file-locked, so parallel execution is safe and efficient.`,
        args: {
          file_path: tool.schema
            .string()
            .describe("The absolute path to the file to modify"),
          old_string: tool.schema.string().describe("The text to replace"),
          new_string: tool.schema
            .string()
            .describe(
              "The text to replace it with (must be different from old_string)"
            ),
          replace_all: tool.schema
            .boolean()
            .optional()
            .describe(
              "Replace all occurrences of old_string (default false)"
            ),
        },
        async execute(args, context) {
          const { file_path, old_string, new_string, replace_all = false } =
            args;
          
          // Normalize file path
          const normalizedPath = resolve(file_path);

          // Acquire lock for this file
          const acquireLock = async (): Promise<() => void> => {
            // Wait for existing lock if any
            while (fileLocks.has(normalizedPath)) {
              await fileLocks.get(normalizedPath);
            }
            
            // Create new lock
            let releaseLock: () => void;
            const lockPromise = new Promise<void>((resolve) => {
              releaseLock = resolve;
            });
            fileLocks.set(normalizedPath, lockPromise);
            
            return () => {
              fileLocks.delete(normalizedPath);
              releaseLock!();
            };
          };
          
          const release = await acquireLock();

          try {
            // Validate inputs
            if (old_string === new_string) {
              return "Error: old_string and new_string must be different";
            }

            // Check if file exists
            if (!existsSync(normalizedPath)) {
              return `Error: File not found: ${normalizedPath}`;
            }

            // Check if file was read in this session
            if (!readFiles.has(normalizedPath)) {
              return `Error: You must read the file using the Read tool before editing it. File: ${normalizedPath}`;
            }

            // Read file content
            const content = await readFile(normalizedPath, "utf-8");

            // Check if old_string exists
            if (!content.includes(old_string)) {
              return `Error: old_string not found in file. Make sure you copied the exact text including whitespace and indentation.`;
            }

            // Check uniqueness if replace_all is false
            if (!replace_all) {
              const occurrences = content.split(old_string).length - 1;
              if (occurrences > 1) {
                return `Error: old_string appears ${occurrences} times in the file. Either provide a larger string with more surrounding context to make it unique, or use replace_all=true to replace all occurrences.`;
              }
            }

            // Perform replacement
            const newContent = replace_all
              ? content.split(old_string).join(new_string)
              : content.replace(old_string, new_string);

            // Write back to file
            await writeFile(normalizedPath, newContent, "utf-8");

            // Count replacements
            const replacementCount = replace_all
              ? content.split(old_string).length - 1
              : 1;

            return `Successfully replaced ${replacementCount} occurrence(s) in ${normalizedPath}`;
          } catch (error) {
            return `Error: ${error instanceof Error ? error.message : String(error)}`;
          } finally {
            // Always release lock
            release();
          }
        },
      }),
    },

    // Track file reads via tool.execute.after hook
    "tool.execute.after": async (input, output) => {
      if (input.tool === "read" && input.args?.filePath) {
        // Normalize the path to match what replace tool uses
        readFiles.add(resolve(input.args.filePath));
      }
    },

    // Modify edit tool description to mark it as deprecated
    "tool.definition": async (input, output) => {
      if (input.toolID === "edit") {
        output.description = `⚠️ DEPRECATED: This tool is deprecated. Please use the 'replace' tool instead.

${output.description}`;
      }
    },
  };
};
