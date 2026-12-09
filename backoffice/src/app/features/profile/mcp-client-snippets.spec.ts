import {
  antigravityConfig,
  claudeCodeOAuthCommand,
  claudeCodeTokenCommand,
  codexConfig,
  codexEnvCommand,
  codexEnvCommandWindows,
  MCP_SERVER_NAME,
  MCP_TOKEN_ENV_VAR,
  TOKEN_PLACEHOLDER,
  ANTIGRAVITY_CHMOD_COMMAND,
} from './mcp-client-snippets';

const ENDPOINT = 'https://api.test/mcp';
const TOKEN = 'fc_mcp_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE'; // gitleaks:allow (fake test value)

describe('mcp-client-snippets', () => {
  it('exports the names the guide relies on', () => {
    expect(MCP_SERVER_NAME).toBe('flood');
    expect(MCP_TOKEN_ENV_VAR).toBe('FLOOD_MCP_TOKEN');
    expect(TOKEN_PLACEHOLDER).toBe('<TOKEN>');
    expect(ANTIGRAVITY_CHMOD_COMMAND).toBe('chmod 600 ~/.gemini/config/mcp_config.json');
  });

  it('builds the Claude Code commands', () => {
    expect(claudeCodeOAuthCommand(ENDPOINT)).toBe(
      "claude mcp add --transport http flood 'https://api.test/mcp'",
    );
    expect(claudeCodeTokenCommand(ENDPOINT)).toBe(
      'claude mcp add --transport http flood \'https://api.test/mcp\' --header "Authorization: Bearer <TOKEN>"',
    );
    expect(claudeCodeTokenCommand(ENDPOINT, TOKEN)).toContain(`Bearer ${TOKEN}"`);
  });

  it('builds the Codex configuration without any token in it', () => {
    expect(codexConfig(ENDPOINT)).toBe(
      '[mcp_servers.flood]\nurl = "https://api.test/mcp"\nbearer_token_env_var = "FLOOD_MCP_TOKEN"',
    );
  });

  it('quotes a hostile address safely in the shell command and in TOML', () => {
    const hostile = 'https://a.test/"x\\y';
    expect(codexConfig(hostile)).toContain(`url = ${JSON.stringify(hostile)}`);
    expect(claudeCodeOAuthCommand('https://a.test/mcp')).toContain("'https://a.test/mcp'");
  });

  it('builds the Codex environment commands', () => {
    expect(codexEnvCommand()).toBe('export FLOOD_MCP_TOKEN="<TOKEN>"');
    expect(codexEnvCommand(TOKEN)).toBe(`export FLOOD_MCP_TOKEN="${TOKEN}"`);
    expect(codexEnvCommandWindows()).toBe('setx FLOOD_MCP_TOKEN "<TOKEN>"');
    expect(codexEnvCommandWindows(TOKEN)).toBe(`setx FLOOD_MCP_TOKEN "${TOKEN}"`);
  });

  it('builds the Antigravity JSON, with a placeholder or the token', () => {
    const expected = (token: string) => ({
      mcpServers: {
        flood: { serverUrl: ENDPOINT, headers: { Authorization: `Bearer ${token}` } },
      },
    });
    expect(JSON.parse(antigravityConfig(ENDPOINT))).toEqual(expected('<TOKEN>'));
    expect(JSON.parse(antigravityConfig(ENDPOINT, TOKEN))).toEqual(expected(TOKEN));
    expect(antigravityConfig(ENDPOINT)).toContain('\n  "mcpServers"');
  });
});
