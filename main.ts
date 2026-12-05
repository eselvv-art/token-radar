// Token Radar's entrypoint (Node 22, standard library only).
//
// It reads the sealed snapshot, scores every pre-token protocol with the model in lib/model.ts,
// and lays out the output directory the grader reads:
//
//   board.json     the ranked board: watchlist plus the early sweep, strongest implied value first
//   data.js        the same board, slimmed down, for the dashboard to read as window.RADAR
//   dashboard/     this repo's dashboard: index.html, app.css, app.js
//   screenshots/   this repo's screenshots: the board, a detail view, a filtered view
//   dossier.json   the summary the judge reads, built last with the vendored make.fun library
//
// Run it outside the grader's container with an output directory of your own:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// The snapshot argument takes a file or a directory: a directory means its snapshot.json.
// The output directory comes from --output, else MAKEFUN_OUTPUT_DIR, else /output.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAll, checkBoard, readSnapshot, renderData } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const REPO_ROOT = fileURLToPath(new URL('.', import.meta.url));

// The caps the reference gate sets (reference/gate.json): the text cap shapes the dossier's
// bytes, the rest only refuse a hand-in that breaks them.
const DOSSIER_TEXT_LIMIT = 65_536;
const SHOT_LIMIT = { max: 4, max_bytes: 524_288 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Pull a --name <value> or --name=<value> flag out of the arguments, else the fallback. */
function flagValue(argv: string[], name: string, fallback: string): string {
  const marker = `--${name}`;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === marker && i + 1 < argv.length) return argv[i + 1]!;
    if (arg.startsWith(`${marker}=`)) return arg.slice(marker.length + 1);
  }
  return fallback;
}

/** Fail with a message on stderr and the given exit code. */
function fail(message: string, code: number): never {
  process.stderr.write(`radar: ${message}\n`);
  process.exit(code);
}

/** Copy a directory's plain files into another directory, skipping dotfiles; return what landed. */
function copyPlainFiles(fromDir: string, toDir: string): string[] {
  if (!fs.existsSync(fromDir)) return [];
  fs.mkdirSync(toDir, { recursive: true });
  const landed: string[] = [];
  for (const name of fs.readdirSync(fromDir)) {
    if (name.startsWith('.')) continue;
    const source = path.join(fromDir, name);
    if (!fs.statSync(source).isFile()) continue;
    fs.copyFileSync(source, path.join(toDir, name));
    landed.push(name);
  }
  return landed;
}

function run(): void {
  const argv = process.argv.slice(2);
  const inputGiven = flagValue(argv, 'input', '/input');
  const snapshotPath = inputGiven.endsWith('.json') ? inputGiven : path.join(inputGiven, 'snapshot.json');
  if (!fs.existsSync(snapshotPath)) {
    fail(
      `no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input`,
      2,
    );
  }
  const outDir = flagValue(argv, 'output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  const snapshot = readSnapshot(fs.readFileSync(snapshotPath, 'utf8'));
  const { board, dashboard } = buildAll(snapshot);
  const problem = checkBoard(board, snapshot);
  if (problem !== null) fail(`the model produced a board the gate refuses: ${problem}`, 1);

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  fs.writeFileSync(path.join(outDir, 'data.js'), renderData(dashboard));

  const dashboardFiles = copyPlainFiles(path.join(REPO_ROOT, 'dashboard'), path.join(outDir, 'dashboard'));
  const shots = copyPlainFiles(path.join(REPO_ROOT, 'screenshots'), path.join(outDir, 'screenshots'));
  if (shots.length < 3) {
    fail(
      `screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`,
      1,
    );
  }
  for (const name of shots) {
    if (!SHOT_NAME.test(name)) {
      fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`, 1);
    }
  }

  // The dossier goes last: the scorer rebuilds it from this output directory and compares bytes.
  fs.writeFileSync(
    path.join(outDir, 'dossier.json'),
    buildDossier(outDir, {
      text_max_bytes: DOSSIER_TEXT_LIMIT,
      screenshots: SHOT_LIMIT,
      dashboard: { max_files: 400, max_bytes: 4_194_304 },
    }),
  );

  const earlyCount = dashboard.early_size;
  process.stdout.write(
    `radar: ${snapshot.protocols.length} protocols in the snapshot, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows on the board (${earlyCount} of them early finds below the floor)\n` +
      `radar: wrote ${path.join(outDir, 'board.json')}, ${path.join(outDir, 'data.js')}, ${path.join(outDir, 'dashboard')} (${dashboardFiles.length} files), ${path.join(outDir, 'screenshots')} (${shots.length} images) and ${path.join(outDir, 'dossier.json')}\n`,
  );
}

run();
