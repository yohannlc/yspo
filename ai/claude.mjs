// Interroge Claude Code, installé et connecté sur cette machine, avec l'abonnement de l'utilisateur.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const MODEL = process.env.YSPO_AI_MODEL || 'claude-opus-5-6';
const TIMEOUT_MS = 120_000;

/** Sous Windows, npm installe un .cmd, que Node ne lance qu'à travers un shell : on vise le .exe. */
function findClaude() {
  if (process.platform !== 'win32') return 'claude';
  const paths = (process.env.PATH ?? '').split(delimiter).flatMap((folder) => [
    join(folder, 'claude.exe'),
    join(folder, 'node_modules/@anthropic-ai/claude-code/bin/claude.exe'),
  ]);
  return paths.find((path) => existsSync(path)) ?? 'claude.exe';
}

/** Sans clé d'API, pour rester sur l'abonnement, ni réglages d'une session Claude Code en cours. */
function childEnv() {
  const kept = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN'];
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => kept.includes(name) || !/^(CLAUDE|ANTHROPIC)/i.test(name))
  );
}

/** Pose une question à Claude, sans outil, ni réglage, ni accès aux fichiers ; renvoie sa réponse, au format demandé. */
export async function askClaude({ system, prompt, schema }) {
  // Dossier vide : Claude ne lit ainsi aucun fichier du projet
  const folder = await mkdtemp(join(tmpdir(), 'yspo-ai-'));
  try {
    // Par un fichier : trop long pour une ligne de commande Windows
    const systemFile = join(folder, 'system.txt');
    await writeFile(systemFile, system);
    const output = await run(
      [
        '-p',
        ...['--model', MODEL],
        ...['--effort', 'medium'],
        '--restricted',
        '--strict-mcp-config',
        ...['--tools', ''],
        '--disable-slash-commands',
        '--no-session-persistence',
        ...['--system-prompt-file', systemFile],
        ...['--output-format', 'json'],
        ...['--json-schema', JSON.stringify(schema)],
      ],
      prompt,
      folder
    );
    const result = JSON.parse(output);
    if (result.is_error || !result.structured_output) throw new Error(result.result || result.subtype);
    return result.structured_output;
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

function run(args, input, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(findClaude(), args, { cwd, env: childEnv(), windowsHide: true, timeout: TIMEOUT_MS });
    let output = '';
    let errors = '';
    child.stdout.setEncoding('utf8').on('data', (text) => (output += text));
    child.stderr.setEncoding('utf8').on('data', (text) => (errors += text));
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (signal) reject(new Error(`Claude n'a pas répondu en ${TIMEOUT_MS / 1000} secondes`));
      // En cas d'erreur, Claude Code la décrit aussi dans sa sortie JSON
      else if (output.trim().startsWith('{')) resolve(output);
      else reject(new Error(errors.trim() || output.trim() || `Claude Code s'est arrêté (code ${code})`));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
