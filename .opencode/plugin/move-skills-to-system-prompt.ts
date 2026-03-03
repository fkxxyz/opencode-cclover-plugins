import { Plugin } from "@opencode-ai/plugin";
import { readdir, readFile, stat } from "fs/promises";
import { join } from "path";

interface Skill {
  name: string;
  description: string;
  location: string;
}

interface SkillsConfig {
  paths?: string[];
}

/**
 * Escape XML special characters
 */
const escapeXML = (str: string): string => {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
};

/**
 * Parse YAML frontmatter and extract description
 */
const parseYAMLFrontmatter = (content: string): string => {
  // Match YAML frontmatter between --- markers
  const frontmatterMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!frontmatterMatch) return "No description";

  const frontmatter = frontmatterMatch[1];

  // Try to match single-line description (quoted or unquoted)
  const singleLineMatch = frontmatter.match(/^description:\s*["']?([^"'\n|>]+?)["']?\s*$/m);
  if (singleLineMatch) {
    return singleLineMatch[1].trim();
  }

  // Try to match multi-line description with | (literal) or > (folded)
  const multiLineMatch = frontmatter.match(/^description:\s*([|>])[-+]?\r?\n((?:[ \t]+.+(?:\r?\n|$))*)/m);
  if (multiLineMatch) {
    const style = multiLineMatch[1];
    const lines = multiLineMatch[2]
      .split(/\r?\n/)
      .map(line => line.replace(/^[ \t]+/, ""))
      .filter(line => line.length > 0);
    
    // | preserves newlines, > folds them into spaces
    return style === "|" ? lines.join("\n") : lines.join(" ");
  }

  return "No description";
};

/**
 * Scan a directory for SKILL.md files
 */
const scanDirectory = async (dir: string, parentName?: string): Promise<Skill[]> => {
  const skills: Skill[] = [];
  
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    
    for (const entry of entries) {
      const entryPath = join(dir, entry.name);
      
      try {
        const stats = await stat(entryPath);
        if (!stats.isDirectory()) continue;
        
        const skillPath = join(entryPath, "SKILL.md");
        const skillName = parentName ? `${parentName}/${entry.name}` : entry.name;
        
        try {
          const content = await readFile(skillPath, "utf-8");
          const description = parseYAMLFrontmatter(content);
          skills.push({ name: skillName, description, location: skillPath });
        } catch (err) {
          // SKILL.md not found at this level, try subdirectories (only one level deep)
          if (!parentName) {
            const subSkills = await scanDirectory(entryPath, entry.name);
            skills.push(...subSkills);
          }
        }
      } catch (err) {
        // Silently skip entries that can't be accessed
      }
    }
  } catch (err) {
    // Directory doesn't exist or can't be read
  }
  
  return skills;
};

/**
 * Move skill descriptions from tool definition to system prompt to avoid Claude API length limit
 * This avoids Claude API's tool description length limit
 */
export const MoveSkillsToSystemPromptPlugin: Plugin = async (ctx) => {
  // Store config skill paths
  let configSkillPaths: string[] = [];

  // Function to scan for skills
  const scanSkills = async (): Promise<Skill[]> => {
    // Default skill directories
    const defaultSkillDirs = [
      join(process.env.HOME!, ".config/opencode/skills"),
      join(process.env.HOME!, ".agents/skills"),
      join(process.env.HOME!, ".claude/skills"),
      join(ctx.directory, ".opencode/skills"),
      join(ctx.directory, ".agents/skills"),
      join(ctx.directory, ".claude/skills"),
    ];

    // Merge default and configured paths
    const skillDirs = [...defaultSkillDirs, ...configSkillPaths];

    // Scan all directories in parallel
    const skillArrays = await Promise.all(
      skillDirs.map(dir => scanDirectory(dir))
    );

    // Flatten and deduplicate by name (last one wins)
    const skillMap = new Map<string, Skill>();
    for (const skills of skillArrays) {
      for (const skill of skills) {
        skillMap.set(skill.name, skill);
      }
    }

    return Array.from(skillMap.values());
  };

  // Initial scan
  let skills = await scanSkills();

  // Build skill list XML
  const buildSkillListXML = (skills: Skill[]): string => {
    if (skills.length === 0) return "";
    
    const skillItems = skills
      .map(s => 
        `  <skill>\n    <name>${escapeXML(s.name)}</name>\n    <description>${escapeXML(s.description)}</description>\n  </skill>`
      )
      .join("\n");
    
    return `<available_items>\n${skillItems}\n</available_items>`;
  };

  return {
    config: async (config) => {
      // Get additional skill paths from config
      const skillsConfig = (config as any).skills as SkillsConfig | undefined;
      configSkillPaths = skillsConfig?.paths || [];
      
      // Rescan skills with updated config
      skills = await scanSkills();
      
      console.log(`[MoveSkillsToSystemPrompt] Loaded ${skills.length} skills from ${configSkillPaths.length + 6} directories`);
    },

    "tool.definition": async (input, output) => {
      // Simplify skill tool description only if it's too long (> 512 chars)
      if (input.toolID === "skill" && output.description.length > 512) {
        output.description = "Load a skill by name. Available skills are listed in the system prompt. If the skill you need is not in the system prompt, use 'cclover_skill' tool instead.";
      }
    },

    "experimental.chat.system.transform": async (_input, output) => {
      // Inject skill list into system prompt
      if (skills.length > 0) {
        const skillListXML = buildSkillListXML(skills);
        const skillSection = `
# Available Skills

You have access to the following skills via the 'skill' tool:

${skillListXML}

To load a skill, call the 'skill' tool with the skill name.
`;
        output.system.push(skillSection);
      }
    },
  };
};

export default MoveSkillsToSystemPromptPlugin;
