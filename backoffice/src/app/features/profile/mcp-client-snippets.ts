/**
 * Ready-to-paste configuration of the AI assistants that can connect to the MCP server: the
 * commands and files of Claude Code, Codex and Antigravity. Pure functions of the server address
 * and, where the client needs one, of a personal token; without a token the {@link TOKEN_PLACEHOLDER}
 * stands in its place.
 */

/** Name under which the server is registered in every assistant. */
export const MCP_SERVER_NAME = 'flood';

/** Environment variable from which Codex reads the bearer token. */
export const MCP_TOKEN_ENV_VAR = 'FLOOD_MCP_TOKEN';

/** Text shown where the token goes when the snippet is not built for a real token. */
export const TOKEN_PLACEHOLDER = '<TOKEN>';

/** Command that restricts the Antigravity configuration file, which holds the token, to its owner. */
export const ANTIGRAVITY_CHMOD_COMMAND = 'chmod 600 ~/.gemini/config/mcp_config.json';

/**
 * Claude Code command that adds the server with the browser authorization flow (no token). The
 * address is single-quoted for the shell.
 *
 * @param endpoint Address of the MCP server.
 * @returns The shell command.
 */
export function claudeCodeOAuthCommand(endpoint: string): string {
  return `claude mcp add --transport http ${MCP_SERVER_NAME} '${endpoint}'`;
}

/**
 * Claude Code command that adds the server with a personal token in the `Authorization` header.
 *
 * @param endpoint Address of the MCP server.
 * @param token The token; the placeholder when absent.
 * @returns The shell command.
 */
export function claudeCodeTokenCommand(
  endpoint: string,
  token: string = TOKEN_PLACEHOLDER,
): string {
  return `${claudeCodeOAuthCommand(endpoint)} --header "Authorization: Bearer ${token}"`;
}

/**
 * Codex `~/.codex/config.toml` section: the server address (a TOML basic string) and the variable
 * that holds the token (the token itself never goes in the file).
 *
 * @param endpoint Address of the MCP server.
 * @returns The TOML text.
 */
export function codexConfig(endpoint: string): string {
  return [
    `[mcp_servers.${MCP_SERVER_NAME}]`,
    `url = ${JSON.stringify(endpoint)}`,
    `bearer_token_env_var = "${MCP_TOKEN_ENV_VAR}"`,
  ].join('\n');
}

/**
 * Line that stores the token in the environment variable of Codex on macOS and Linux.
 *
 * @param token The token; the placeholder when absent.
 * @returns The shell line.
 */
export function codexEnvCommand(token: string = TOKEN_PLACEHOLDER): string {
  return `export ${MCP_TOKEN_ENV_VAR}="${token}"`;
}

/**
 * Command that stores the token in the environment variable of Codex on Windows.
 *
 * @param token The token; the placeholder when absent.
 * @returns The command for the Command Prompt.
 */
export function codexEnvCommandWindows(token: string = TOKEN_PLACEHOLDER): string {
  return `setx ${MCP_TOKEN_ENV_VAR} "${token}"`;
}

/**
 * Antigravity `mcp_config.json` content with the server and the token in the header.
 *
 * @param endpoint Address of the MCP server.
 * @param token The token; the placeholder when absent.
 * @returns The JSON text, indented by two spaces.
 */
export function antigravityConfig(endpoint: string, token: string = TOKEN_PLACEHOLDER): string {
  return JSON.stringify(
    {
      mcpServers: {
        [MCP_SERVER_NAME]: {
          serverUrl: endpoint,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}
