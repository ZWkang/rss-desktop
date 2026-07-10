import process from 'node:process';
import { pathToFileURL } from 'node:url';

import packageJson from '../package.json';
import { commandName } from './index';

export type CliOutput = (message: string) => void;

export type CliIO = {
  stdout: CliOutput;
  stderr: CliOutput;
};

const defaultIo: CliIO = {
  stdout: (message) => process.stdout.write(message),
  stderr: (message) => process.stderr.write(message),
};

export function runCli(argv: readonly string[], io: CliIO = defaultIo): number {
  const command = argv[0];

  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    io.stdout(formatHelp());
    return 0;
  }

  if (command === '--version' || command === '-v' || command === 'version') {
    io.stdout(`${packageJson.version}\n`);
    return 0;
  }

  io.stderr(`未知参数：${command}\n`);
  return 1;
}

function formatHelp(): string {
  return [
    `${commandName} ${packageJson.version}`,
    '',
    '用法：',
    `  ${commandName} --help`,
    `  ${commandName} --version`,
    '',
    '选项：',
    '  -h, --help       显示帮助',
    '  -v, --version    显示版本',
    '',
  ].join('\n');
}

function isDirectExecution(): boolean {
  const entryPath = process.argv[1];
  if (entryPath === undefined) {
    return false;
  }

  return import.meta.url === pathToFileURL(entryPath).href;
}

if (isDirectExecution()) {
  process.exitCode = runCli(process.argv.slice(2));
}
