import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AppConfig } from '../config/env.ts'

/**
 * Compile and run candidates' code for the technical coding round. Programs read the test input from stdin and
 * print the answer to stdout, so one test format works in every language.
 *   piston: a self-hosted Piston (open source, sandboxed) — C, C++, Python, Java, JavaScript.
 *   local:  development and tests only — JavaScript with this machine's Node, in a temp folder, with a time limit
 *           and no sandbox. Never chosen automatically in production.
 */
export const LANGUAGES = ['python', 'javascript', 'java', 'cpp', 'c'] as const
export type CodeLanguage = (typeof LANGUAGES)[number]
export type RunnerConfig = Pick<AppConfig, 'CODE_RUNNER' | 'PISTON_URL' | 'PISTON_TOKEN' | 'NODE_ENV'>

export interface RunOutput {
  /** The compile step failed (C, C++, Java). */
  compileError: string | null
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
  ms: number
}

export const RUN_TIMEOUT_MS = 3000
const MAX_OUTPUT = 64_000
const PISTON: Record<CodeLanguage, { language: string; file: string }> = {
  c: { language: 'c', file: 'main.c' },
  cpp: { language: 'c++', file: 'main.cpp' },
  python: { language: 'python', file: 'main.py' },
  java: { language: 'java', file: 'Main.java' },
  javascript: { language: 'javascript', file: 'main.js' },
}

export function codeRunner(cfg: RunnerConfig): 'piston' | 'local' | null {
  if (cfg.CODE_RUNNER === 'off') return null
  if (cfg.CODE_RUNNER === 'piston') return cfg.PISTON_URL ? 'piston' : null
  if (cfg.CODE_RUNNER === 'local') return 'local'
  if (cfg.PISTON_URL) return 'piston'
  return cfg.NODE_ENV === 'production' ? null : 'local'
}

/** Languages that can actually run right now. */
export function runnableLanguages(cfg: RunnerConfig): CodeLanguage[] {
  const r = codeRunner(cfg)
  return r === 'piston' ? [...LANGUAGES] : r === 'local' ? ['javascript'] : []
}

export const languageLabel = (l: CodeLanguage) => ({ c: 'C', cpp: 'C++', python: 'Python', java: 'Java', javascript: 'JavaScript' })[l]

export class RunnerUnavailableError extends Error {}

export async function runCode(cfg: RunnerConfig, language: CodeLanguage, code: string, stdin: string): Promise<RunOutput> {
  const runner = codeRunner(cfg)
  if (runner === 'piston') return runPiston(cfg, language, code, stdin)
  if (runner === 'local' && language === 'javascript') return runLocalJs(code, stdin)
  throw new RunnerUnavailableError(runner === 'local' ? `${languageLabel(language)} needs the code runner (PISTON_URL). Only JavaScript runs on this machine.` : 'The code runner is not set up.')
}

const clip = (s: string) => (s.length > MAX_OUTPUT ? `${s.slice(0, MAX_OUTPUT)}\n… (output cut)` : s)

async function runPiston(cfg: RunnerConfig, language: CodeLanguage, code: string, stdin: string): Promise<RunOutput> {
  const p = PISTON[language]
  const t0 = Date.now()
  const res = await fetch(`${cfg.PISTON_URL.replace(/\/$/, '')}/api/v2/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cfg.PISTON_TOKEN ? { Authorization: cfg.PISTON_TOKEN } : {}) },
    body: JSON.stringify({ language: p.language, version: '*', files: [{ name: p.file, content: code }], stdin, compile_timeout: 10_000, run_timeout: RUN_TIMEOUT_MS, run_memory_limit: 256 * 1024 * 1024 }),
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new Error(`code runner responded ${res.status}`)
  const r = (await res.json()) as { compile?: { stderr: string; stdout: string; code: number | null }; run: { stdout: string; stderr: string; code: number | null; signal: string | null } }
  const ms = Date.now() - t0
  if (r.compile && r.compile.code !== 0) return { compileError: clip(r.compile.stderr || r.compile.stdout || 'Compilation failed'), stdout: '', stderr: '', exitCode: r.compile.code, timedOut: false, ms }
  return { compileError: null, stdout: clip(r.run.stdout), stderr: clip(r.run.stderr), exitCode: r.run.code, timedOut: r.run.signal === 'SIGKILL', ms }
}

/** Node's own stack frames say nothing to a candidate: keep the lines about their code. */
const cleanTrace = (s: string) => s.split('\n').filter((l) => !/\(node:internal|^\s+at node:internal|^Node\.js v\d/.test(l)).join('\n').trimEnd()

function runLocalJs(code: string, stdin: string): Promise<RunOutput> {
  const dir = mkdtempSync(path.join(tmpdir(), 'hirenzo-code-'))
  const file = path.join(dir, 'main.js')
  writeFileSync(file, code)
  const t0 = Date.now()
  return new Promise((resolve) => {
    // No environment variables reach the candidate's program (no secrets), only what Windows needs to start Node.
    const child = spawn(process.execPath, ['--max-old-space-size=128', file], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], env: { SystemRoot: process.env.SystemRoot ?? '' } })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, RUN_TIMEOUT_MS)
    child.stdout.on('data', (d) => {
      if (stdout.length < MAX_OUTPUT) stdout += d
    })
    child.stderr.on('data', (d) => {
      if (stderr.length < MAX_OUTPUT) stderr += d
    })
    child.on('close', (exitCode) => {
      clearTimeout(timer)
      rmSync(dir, { recursive: true, force: true })
      resolve({ compileError: null, stdout: clip(stdout), stderr: clip(cleanTrace(stderr.split(dir + path.sep).join('').split(dir).join(''))), exitCode, timedOut, ms: Date.now() - t0 })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(stdin)
  })
}

/** Output comparison: trailing spaces on each line and trailing blank lines don't matter. */
export const sameOutput = (a: string, b: string) => {
  const norm = (s: string) => s.replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim()
  return norm(a) === norm(b)
}

/** Starter code: read the whole input from stdin, print the answer. */
export const STARTERS: Record<CodeLanguage, string> = {
  python: `import sys

def solve(data: str) -> str:
    # Parse the input and return the answer as text
    return ""

if __name__ == "__main__":
    print(solve(sys.stdin.read()))
`,
  javascript: `const data = require('fs').readFileSync(0, 'utf8');

function solve(input) {
  // Parse the input and return the answer as text
  return '';
}

console.log(solve(data));
`,
  java: `import java.util.*;
import java.io.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        // Read the input with br.readLine() and print the answer

    }
}
`,
  cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    // Read the input with cin and print the answer with cout

    return 0;
}
`,
  c: `#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(void) {
    /* Read the input with scanf and print the answer with printf */

    return 0;
}
`,
}
