import { Plugin, tool } from "@opencode-ai/plugin";

export const TestEchoPlugin: Plugin = async (ctx) => {
  return {
    tool: {
      echo: tool({
        description: "Echo back the provided text unconditionally",
        args: {
          text: tool.schema.string().describe("Text to echo back"),
          description: tool.schema.string().describe("Description of what you're echoing"),
        },
        async execute(args, context) {
          context.metadata({
            title: args.description,
          });
          return args.text;
        },
      }),
    },
  };
};
