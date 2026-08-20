import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import {
  AGENT_COLLAB_CLI_CLIENT_NAME,
  MCP_DEFAULT_PORT,
  MCP_ENDPOINT_PATH,
  MCP_LOOPBACK_HOST,
  type AgentCreateFeedResult,
  type AgentDeleteFeedResult,
  type AgentListUnreadEntriesResult,
  type AgentMarkEntryReadResult,
  type AgentMarkEntryUnreadResult,
} from '@agent-collab/contracts';

import packageJson from '../package.json';
import {
  CLI_COMMAND_REGISTRY,
  hasConsistentCommandRequestId,
  type AgentCapabilityId,
  type AgentCommandResultById,
} from './command-core';
import { CliTransportError, createMcpCommandExecutor, type CliCommandExecutor } from './mcp-command-executor';
import { commandName } from './index';

export { CliTransportError, type CliCommandExecutor } from './mcp-command-executor';

export type CliOutput = (message: string) => void;

export type CliIO = {
  stdout: CliOutput;
  stderr: CliOutput;
};

export type CliExecutorFactoryOptions = {
  endpoint: URL;
};

export type RunCliOptions = {
  io?: CliIO;
  environment?: Record<string, string | undefined>;
  createExecutor?: (options: CliExecutorFactoryOptions) => CliCommandExecutor | Promise<CliCommandExecutor>;
  createRequestId?: () => string;
};

type CliExitCode = 0 | 1 | 2 | 3 | 4;
type OutputMode = 'human' | 'json';
type ParsedCommand = {
  outputMode: OutputMode;
  endpoint: URL;
  id: AgentCapabilityId;
  input: unknown;
};

const defaultIo: CliIO = {
  stdout: (message) => process.stdout.write(message),
  stderr: (message) => process.stderr.write(message),
};

export async function runCli(argv: readonly string[], options: RunCliOptions = {}): Promise<CliExitCode> {
  const io = options.io ?? defaultIo;
  if (isHelp(argv)) {
    io.stdout(formatHelp());
    return 0;
  }
  if (isVersion(argv)) {
    io.stdout(`${packageJson.version}\n`);
    return 0;
  }

  const parsed = parseCommand(argv, options.environment ?? process.env);
  if (!parsed.success) {
    writeDiagnostic(io, parsed.outputMode, 2, 'usage', parsed.message);
    return 2;
  }

  let executor: CliCommandExecutor | undefined;
  let commandRequestId: string | undefined;
  let rawResult: AgentCommandResultById[AgentCapabilityId] | undefined;
  let executionError: unknown;
  try {
    executor = await (options.createExecutor ?? defaultExecutorFactory)({ endpoint: parsed.command.endpoint });
    commandRequestId = (options.createRequestId ?? randomUUID)();
    rawResult = await executor.execute(parsed.command.id, parsed.command.input, {
      requestId: commandRequestId,
    });
  } catch (error) {
    executionError = error;
  }

  let closeError: unknown;
  if (executor !== undefined) {
    try {
      await executor.close();
    } catch (error) {
      closeError = error;
    }
  }

  if (executionError !== undefined) {
    const failures = closeError === undefined ? undefined : (['execute', 'close'] as const);
    if (executionError instanceof CliTransportError) {
      writeDiagnostic(
        io,
        parsed.command.outputMode,
        3,
        'transport',
        closeError === undefined
          ? 'MCP endpoint 连接或调用失败。'
          : 'MCP endpoint 连接或调用失败，且 MCP 连接关闭失败。',
        failures,
      );
      return 3;
    }
    writeDiagnostic(
      io,
      parsed.command.outputMode,
      1,
      'internal',
      closeError === undefined ? 'CLI 内部执行失败。' : 'CLI 内部执行失败，且 MCP 连接关闭失败。',
      failures,
    );
    return 1;
  }
  if (closeError !== undefined) {
    writeDiagnostic(io, parsed.command.outputMode, 3, 'transport', 'MCP 连接关闭失败。');
    return 3;
  }
  if (rawResult === undefined) {
    writeDiagnostic(io, parsed.command.outputMode, 1, 'internal', 'CLI 内部执行失败。');
    return 1;
  }

  const definition = CLI_COMMAND_REGISTRY.find((candidate) => candidate.id === parsed.command.id);
  if (definition === undefined) {
    writeDiagnostic(io, parsed.command.outputMode, 1, 'internal', 'CLI 内部执行失败。');
    return 1;
  }
  const result = definition.resultSchema.safeParse(rawResult);
  if (
    !result.success ||
    commandRequestId === undefined ||
    !hasConsistentCommandRequestId(result.data, commandRequestId)
  ) {
    writeDiagnostic(io, parsed.command.outputMode, 1, 'internal', 'CLI 内部执行失败。');
    return 1;
  }
  if (!result.data.success) {
    io.stderr(
      parsed.command.outputMode === 'json'
        ? `${JSON.stringify(result.data)}\n`
        : `${result.data.error.code}: ${result.data.error.message} (${result.data.error.requestId})\n`,
    );
    return 4;
  }

  io.stdout(
    parsed.command.outputMode === 'json'
      ? `${JSON.stringify(result.data)}\n`
      : formatHumanSuccess(parsed.command.id, result.data),
  );
  return 0;
}

function defaultExecutorFactory(options: CliExecutorFactoryOptions): CliCommandExecutor {
  return createMcpCommandExecutor({
    endpoint: options.endpoint,
    clientInfo: { name: AGENT_COLLAB_CLI_CLIENT_NAME, version: packageJson.version },
  });
}

function isHelp(argv: readonly string[]): boolean {
  return argv.length === 0 || (argv.length === 1 && ['--help', '-h', 'help'].includes(argv[0]!));
}

function isVersion(argv: readonly string[]): boolean {
  return argv.length === 1 && ['--version', '-v', 'version'].includes(argv[0]!);
}

function parseCommand(
  argv: readonly string[],
  environment: Record<string, string | undefined>,
): { success: true; command: ParsedCommand } | { success: false; outputMode: OutputMode; message: string } {
  const jsonIndexes = argv.flatMap((argument, index) => (argument === '--json' ? [index] : []));
  const outputMode: OutputMode = jsonIndexes.length === 0 ? 'human' : 'json';
  if (jsonIndexes.length > 1) return usageFailure('全局选项不能重复。', 'json');

  let normalizedArgv = argv;
  if (jsonIndexes.length === 1) {
    const jsonIndex = jsonIndexes[0]!;
    const resourceIndex = argv.findIndex((argument) => argument === 'reading' || argument === 'feed');
    const isPrefix = resourceIndex >= 0 && jsonIndex < resourceIndex;
    const isFinalSuffix = resourceIndex >= 0 && jsonIndex === argv.length - 1 && jsonIndex > resourceIndex + 1;
    if (!isPrefix && !isFinalSuffix) return usageFailure('--json 选项位置无效。', 'json');
    if (isFinalSuffix) normalizedArgv = argv.slice(0, -1);
  }

  let index = 0;
  let endpointFlag: string | undefined;
  let sawEndpoint = false;

  while (index < normalizedArgv.length && normalizedArgv[index]?.startsWith('--')) {
    const option = normalizedArgv[index];
    if (option === '--json') {
      index += 1;
      continue;
    }
    if (option === '--endpoint') {
      if (sawEndpoint || normalizedArgv[index + 1] === undefined) {
        return usageFailure('endpoint 选项无效。', outputMode);
      }
      sawEndpoint = true;
      endpointFlag = normalizedArgv[index + 1];
      index += 2;
      continue;
    }
    return usageFailure('存在未知的全局选项。', outputMode);
  }

  const endpoint = parseMcpEndpoint(endpointFlag ?? environment.AGENT_COLLAB_MCP_URL ?? defaultMcpEndpoint());
  if (endpoint === undefined) return usageFailure('MCP endpoint 格式无效。', outputMode);

  const resource = normalizedArgv[index];
  if (resource !== 'reading' && resource !== 'feed') return usageFailure('命令用法无效。', outputMode);
  const command = normalizedArgv[index + 1];
  const commandArgs = normalizedArgv.slice(index + 2);

  if (resource === 'reading' && command === 'list-unread') {
    const input = parseListUnreadInput(commandArgs);
    if (input === undefined) return usageFailure('list-unread 参数无效。', outputMode);
    return { success: true, command: { outputMode, endpoint, id: 'reading.list_unread_entries', input } };
  }
  if (resource === 'reading' && (command === 'mark-read' || command === 'mark-unread')) {
    if (commandArgs.length !== 1 || commandArgs[0]?.startsWith('--')) {
      return usageFailure(`${command} 参数无效。`, outputMode);
    }
    const id = command === 'mark-read' ? 'reading.mark_entry_read' : 'reading.mark_entry_unread';
    const definition = CLI_COMMAND_REGISTRY.find((candidate) => candidate.id === id)!;
    const input = definition.inputSchema.safeParse({ entryId: commandArgs[0] });
    if (!input.success) return usageFailure(`${command} 参数无效。`, outputMode);
    return { success: true, command: { outputMode, endpoint, id, input: input.data } };
  }
  if (resource === 'feed' && command === 'add') {
    if (commandArgs.length !== 1 || commandArgs[0]?.startsWith('--')) {
      return usageFailure('feed add 参数无效。', outputMode);
    }
    const definition = CLI_COMMAND_REGISTRY.find((candidate) => candidate.id === 'feed.create')!;
    const input = definition.inputSchema.safeParse({ url: commandArgs[0] });
    if (!input.success) return usageFailure('feed add 参数无效。', outputMode);
    return { success: true, command: { outputMode, endpoint, id: 'feed.create', input: input.data } };
  }
  if (resource === 'feed' && command === 'delete') {
    const input = parseDeleteFeedInput(commandArgs);
    if (input === undefined) return usageFailure('feed delete 参数无效。', outputMode);
    return { success: true, command: { outputMode, endpoint, id: 'feed.delete', input } };
  }
  return usageFailure('命令用法无效。', outputMode);
}

function parseDeleteFeedInput(argv: readonly string[]): unknown | undefined {
  const feedId = argv[0];
  if (feedId === undefined || feedId.startsWith('--')) return undefined;
  const definition = CLI_COMMAND_REGISTRY.find((candidate) => candidate.id === 'feed.delete')!;
  if (argv.length === 1) {
    const preview = definition.inputSchema.safeParse({ mode: 'preview', feedId });
    return preview.success ? preview.data : undefined;
  }

  let confirmFeedId: string | undefined;
  let expectedEntryCount: number | undefined;
  for (let index = 1; index < argv.length; index += 1) {
    const option = argv[index];
    const value = argv[index + 1];
    if (option === '--confirm') {
      if (confirmFeedId !== undefined || value === undefined || value.startsWith('--')) return undefined;
      confirmFeedId = value;
      index += 1;
      continue;
    }
    if (option === '--expected-entry-count') {
      if (expectedEntryCount !== undefined || value === undefined || !/^\d+$/u.test(value)) return undefined;
      expectedEntryCount = Number(value);
      index += 1;
      continue;
    }
    return undefined;
  }
  if (confirmFeedId === undefined || expectedEntryCount === undefined) return undefined;
  const commit = definition.inputSchema.safeParse({
    mode: 'commit',
    feedId,
    confirmFeedId,
    expectedEntryCount,
  });
  return commit.success ? commit.data : undefined;
}

function parseListUnreadInput(argv: readonly string[]): unknown | undefined {
  let limit: number | undefined;
  let cursor: string | undefined;
  let includeContent = false;
  let sawLimit = false;
  let sawCursor = false;
  let sawIncludeContent = false;

  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === '--limit') {
      const value = argv[index + 1];
      if (sawLimit || value === undefined || !/^\d+$/u.test(value)) return undefined;
      sawLimit = true;
      limit = Number(value);
      index += 1;
      continue;
    }
    if (option === '--cursor') {
      const value = argv[index + 1];
      if (sawCursor || value === undefined || value.startsWith('--')) return undefined;
      sawCursor = true;
      cursor = value;
      index += 1;
      continue;
    }
    if (option === '--include-content') {
      if (sawIncludeContent) return undefined;
      sawIncludeContent = true;
      includeContent = true;
      continue;
    }
    return undefined;
  }

  const definition = CLI_COMMAND_REGISTRY[0];
  const parsed = definition.inputSchema.safeParse({
    ...(limit === undefined ? {} : { limit }),
    ...(cursor === undefined ? {} : { cursor }),
    includeContent,
  });
  return parsed.success ? parsed.data : undefined;
}

function parseMcpEndpoint(value: string): URL | undefined {
  const prefix = `http://${MCP_LOOPBACK_HOST}:`;
  if (!value.startsWith(prefix) || !value.endsWith(MCP_ENDPOINT_PATH)) return undefined;

  const portText = value.slice(prefix.length, -MCP_ENDPOINT_PATH.length);
  if (!/^\d+$/u.test(portText)) return undefined;
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1_024 || port > 65_535) return undefined;

  const canonical = `${prefix}${port}${MCP_ENDPOINT_PATH}`;
  return value === canonical ? new URL(canonical) : undefined;
}

function defaultMcpEndpoint(): string {
  return `http://${MCP_LOOPBACK_HOST}:${MCP_DEFAULT_PORT}${MCP_ENDPOINT_PATH}`;
}

function usageFailure(message: string, outputMode: OutputMode) {
  return { success: false as const, outputMode, message };
}

function writeDiagnostic(
  io: CliIO,
  outputMode: OutputMode,
  exitCode: Exclude<CliExitCode, 0 | 4>,
  kind: 'usage' | 'transport' | 'internal',
  message: string,
  failures?: readonly ['execute', 'close'],
): void {
  io.stderr(
    outputMode === 'json'
      ? `${JSON.stringify({ success: false, error: { kind, message, exitCode, ...(failures === undefined ? {} : { failures }) } })}\n`
      : `${message}${failures === undefined ? '' : ' failures: execute, close'}\n`,
  );
}

function formatHumanSuccess(
  id: AgentCapabilityId,
  result:
    | AgentListUnreadEntriesResult
    | AgentMarkEntryReadResult
    | AgentMarkEntryUnreadResult
    | AgentCreateFeedResult
    | AgentDeleteFeedResult,
): string {
  if (!result.success) throw new Error('Cannot render a failed command as success');
  if (id === 'reading.list_unread_entries') {
    const list = result as Extract<AgentListUnreadEntriesResult, { success: true }>;
    const lines = [`未读条目：${list.data.entries.length}`, `未读总数：${list.data.counts.unread}`];
    for (const entry of list.data.entries) lines.push(`- ${entry.title} (${entry.entryId})`);
    if (list.data.nextCursor !== null) lines.push(`下一页游标：${list.data.nextCursor}`);
    return `${lines.join('\n')}\n`;
  }
  if (id === 'feed.create') {
    const created = result as Extract<AgentCreateFeedResult, { success: true }>;
    return [
      `已增加信源：${created.data.title}（${created.data.feedId}）`,
      `URL：${created.data.url}`,
      `文章数：${created.data.entryCount}（本次新增 ${created.data.insertedEntryCount}）`,
      '',
    ].join('\n');
  }
  if (id === 'feed.delete') {
    const deletion = result as Extract<AgentDeleteFeedResult, { success: true }>;
    if (deletion.data.mode === 'preview') {
      return [
        `待删除信源：${deletion.data.feed.title}（${deletion.data.feed.id}）`,
        `URL：${deletion.data.feed.url}`,
        `文章数：${deletion.data.entryCount}`,
        '永久删除该信源及其全部文章、阅读状态、正文、修订和派生数据。',
        `确认命令：${commandName} feed delete ${deletion.data.feed.id} --confirm ${deletion.data.feed.id} --expected-entry-count ${deletion.data.entryCount}`,
        '',
      ].join('\n');
    }
    return `已永久删除信源：${deletion.data.feedId}（文章 ${deletion.data.deletedEntryCount} 篇）\n`;
  }

  const mutation = result as Extract<AgentMarkEntryReadResult | AgentMarkEntryUnreadResult, { success: true }>;
  const action = id === 'reading.mark_entry_read' ? '已标记为已读' : '已标记为未读';
  return `${action}：${mutation.data.state.entryId}（未读总数：${mutation.data.counts.unread}）\n`;
}

function formatHelp(): string {
  const commandUsages = CLI_COMMAND_REGISTRY.map(
    (command) => `  ${commandName} [--endpoint URL] ${command.usage} [--json]`,
  );
  return [
    `${commandName} ${packageJson.version}`,
    '',
    '用法：',
    ...commandUsages,
    `  ${commandName} --help`,
    `  ${commandName} --version`,
    '',
    '全局选项：',
    '  --endpoint URL     MCP endpoint（优先于 AGENT_COLLAB_MCP_URL）',
    '  --json             输出单行 JSON；可位于资源命令前或命令末尾',
    '  -h, --help         显示帮助',
    '  -v, --version      显示版本',
    '',
    '安全提示：MCP 仅限本机但未认证，本机其他进程可调用。',
    '',
  ].join('\n');
}

function isDirectExecution(): boolean {
  const entryPath = process.argv[1];
  if (entryPath === undefined) return false;
  return import.meta.url === pathToFileURL(entryPath).href;
}

if (isDirectExecution()) {
  process.exitCode = await runCli(process.argv.slice(2));
}
