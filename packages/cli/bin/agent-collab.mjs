#!/usr/bin/env node

import process from 'node:process';

import { runCli } from '../dist/cli.js';

process.exitCode = runCli(process.argv.slice(2));
