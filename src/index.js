#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

// ANSI colors
const RESET = '\x1b[0m';
const RED   = '\x1b[31m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const CYAN = '\x1b[36m';
const BOLD = '\x1b[1m';

function red(text)    { return RED + text + RESET; }
function green(text)  { return GREEN + text + RESET; }
function yellow(text) { return YELLOW + text + RESET; }
function cyan(text)   { return CYAN + text + RESET; }
function bold(text)   { return BOLD + text + RESET; }

function usage() {
  console.log(`${bold('diffview')} — visual diff tool
${bold('Usage:')}
  diffview file1 file2       Show line-by-line diff
  diffview dir1 dir2         Compare two directories
  diffview patch file.diff   Apply a patch file
  diffview stat file1 file2  Show summary statistics`);
}

// ── Line diff ────────────────────────────────────────────────────────────────

function lcs(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = a[i-1] === b[j-1] ? dp[i-1][j-1] + 1 : Math.max(dp[i-1][j], dp[i][j-1]);
  return dp;
}

function backtrack(dp, a, b, i, j) {
  if (i === 0 && j === 0) return [];
  if (i === 0) return [...backtrack(dp, a, b, i, j-1), { type: 'add', value: b[j-1], line: j }];
  if (j === 0) return [...backtrack(dp, a, b, i-1, j), { type: 'del', value: a[i-1], line: i }];
  if (a[i-1] === b[j-1]) return [...backtrack(dp, a, b, i-1, j-1), { type: 'eq', value: a[i-1], line: i }];
  return dp[i-1][j] >= dp[i][j-1]
    ? [...backtrack(dp, a, b, i-1, j), { type: 'del', value: a[i-1], line: i }]
    : [...backtrack(dp, a, b, i, j-1), { type: 'add', value: b[j-1], line: j }];
}

function diffLines(linesA, linesB) {
  const dp = lcs(linesA, linesB);
  return backtrack(dp, linesA, linesB, linesA.length, linesB.length).reverse();
}

function showFileDiff(pathA, pathB) {
  let contentA, contentB;
  try { contentA = fs.readFileSync(pathA, 'utf8'); } catch { console.error(red('Error: cannot read ' + pathA)); process.exit(1); }
  try { contentB = fs.readFileSync(pathB, 'utf8'); } catch { console.error(red('Error: cannot read ' + pathB)); process.exit(1); }

  const linesA = contentA.split('\n');
  const linesB = contentB.split('\n');
  const diff = diffLines(linesA, linesB);

  console.log(bold(`--- ${pathA}`));
  console.log(bold(`+++ ${pathB}`));

  let lineA = 1, lineB = 1;
  for (const item of diff) {
    if (item.type === 'eq') {
      console.log(`  ${String(lineA).padStart(4)} | ${item.value}`);
      lineA++; lineB++;
    } else if (item.type === 'del') {
      console.log(red(`- ${String(lineA).padStart(4)} | ${item.value}`));
      lineA++;
    } else {
      console.log(green(`+ ${String(lineB).padStart(4)} | ${item.value}`));
      lineB++;
    }
  }
}

// ── Directory diff ─────────────────────────────────────────────────────────────

function readDirRecursive(dir, base = '') {
  const entries = [];
  if (!fs.existsSync(dir)) return entries;
  const items = fs.readdirSync(dir, { withFileTypes: true });
  for (const item of items) {
    const rel = base ? `${base}/${item.name}` : item.name;
    if (item.isDirectory()) {
      entries.push(...readDirRecursive(path.join(dir, item.name), rel));
    } else {
      entries.push({ rel, isDir: false });
    }
  }
  return entries;
}

function showDirDiff(dirA, dirB) {
  const filesA = readDirRecursive(dirA);
  const filesB = readDirRecursive(dirB);

  const mapA = new Map(filesA.map(f => [f.rel, f]));
  const mapB = new Map(filesB.map(f => [f.rel, f]));

  const onlyA = filesA.filter(f => !mapB.has(f.rel));
  const onlyB = filesB.filter(f => !mapA.has(f.rel));
  const both  = filesA.filter(f => mapB.has(f.rel));

  if (onlyA.length) {
    console.log(bold(red(`Only in ${dirA}:`)));
    onlyA.forEach(f => console.log(red(`  - ${f.rel}`)));
  }
  if (onlyB.length) {
    console.log(bold(red(`Only in ${dirB}:`)));
    onlyB.forEach(f => console.log(red(`  - ${f.rel}`)));
  }

  let changed = 0, identical = 0;
  for (const fa of both) {
    const fullA = path.join(dirA, fa.rel);
    const fullB = path.join(dirB, fa.rel);
    try {
      const a = fs.readFileSync(fullA, 'utf8');
      const b = fs.readFileSync(fullB, 'utf8');
      if (a !== b) {
        console.log(bold(yellow(`Changed: ${fa.rel}`)));
        showFileDiff(fullA, fullB);
        changed++;
      } else {
        identical++;
      }
    } catch {
      console.log(yellow(`[skip] ${fa.rel}`));
    }
  }

  console.log(bold(`\nSummary: ${red(onlyA.length)} only in A, ${red(onlyB.length)} only in B, ${yellow(changed)} changed, ${green(identical)} identical`));
}

// ── Patch apply ────────────────────────────────────────────────────────────────

function applyPatch(patchPath) {
  const content = fs.readFileSync(patchPath, 'utf8');
  const lines = content.split('\n');

  let i = 0;
  let patched = 0, skipped = 0;

  while (i < lines.length) {
    if (lines[i].startsWith('---') && i + 1 < lines.length && lines[i + 1].startsWith('+++')) {
      const oldPath = lines[i].slice(4).trim();
      const newPath = lines[i + 1].slice(4).trim();
      i += 2;

      if (!fs.existsSync(oldPath)) {
        console.log(yellow(`[skip] ${oldPath} — file not found`));
        while (i < lines.length && lines[i] !== '' && !lines[i].startsWith('---')) i++;
        skipped++;
        continue;
      }

      const original = fs.readFileSync(oldPath, 'utf8').split('\n');
      const hunk = [];

      while (i < lines.length && lines[i] !== '') {
        hunk.push(lines[i]);
        i++;
      }
      i++; // skip blank

      const result = applyHunk(original, hunk, oldPath);
      if (result !== null) {
        fs.writeFileSync(oldPath, result.join('\n'), 'utf8');
        console.log(green(`✓ Patched: ${oldPath}`));
        patched++;
      } else {
        console.log(yellow(`! Hunk failed for ${oldPath} — skipped`));
        skipped++;
      }
    } else {
      i++;
    }
  }

  console.log(bold(`\nApplied ${green(patched)} hunks, ${yellow(skipped)} skipped.`));
}

function applyHunk(original, hunkLines, fileName) {
  // Parse unified diff hunk header: @@ -start,count +start,count @@
  const headerMatch = hunkLines[0].match(/@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
  if (!headerMatch) return original;

  const oldStart = parseInt(headerMatch[1]);
  const oldCount = parseInt(headerMatch[2]) || 1;
  const newStart = parseInt(headerMatch[3]);
  const newCount = parseInt(headerMatch[4]) || 1;

  const contextStart = oldStart - 1; // 0-indexed
  const contextLines = hunkLines.slice(1);

  // Find context in original
  let ctxIdx = 0;
  while (ctxIdx < contextLines.length && contextLines[ctxIdx][0] === ' ') ctxIdx++;

  if (contextStart + ctxIdx >= original.length) {
    console.log(yellow(`  Hunk context out of range for ${fileName}`));
    return null;
  }

  // Find alignment point
  let offset = 0;
  for (let k = 0; k < contextLines.length && contextStart + k + offset < original.length; k++) {
    if (contextLines[k][0] === ' ') {
      const ctx = contextLines[k].slice(1);
      if (original[contextStart + k + offset] !== ctx) offset++;
    }
  }

  const targetStart = contextStart + offset;
  const result = [...original.slice(0, targetStart)];

  let hIdx = 0;
  let newLines = [];

  for (const line of contextLines) {
    if (line[0] === ' ') {
      result.push(line.slice(1));
    } else if (line[0] === '-') {
      result.push(line.slice(1)); // apply deletion
    } else if (line[0] === '+') {
      newLines.push(line.slice(1));
    } else {
      result.push(line);
    }
  }

  // Append newLines at the end of the hunk context
  const afterTarget = targetStart + oldCount;
  result.push(...newLines);
  result.push(...original.slice(afterTarget));

  return result;
}

// ── Stats ─────────────────────────────────────────────────────────────────────

function showStat(pathA, pathB) {
  let contentA, contentB;
  try { contentA = fs.readFileSync(pathA, 'utf8'); } catch { console.error(red('Error: cannot read ' + pathA)); process.exit(1); }
  try { contentB = fs.readFileSync(pathB, 'utf8'); } catch { console.error(red('Error: cannot read ' + pathB)); process.exit(1); }

  const linesA = contentA.split('\n');
  const linesB = contentB.split('\n');
  const diff = diffLines(linesA, linesB);

  const added   = diff.filter(d => d.type === 'add').length;
  const deleted = diff.filter(d => d.type === 'del').length;
  const equal   = diff.filter(d => d.type === 'eq').length;

  const bytesA = Buffer.byteLength(contentA, 'utf8');
  const bytesB = Buffer.byteLength(contentB, 'utf8');

  console.log(bold(`📄 ${path.basename(pathA)}`) + ` vs ` + bold(`${path.basename(pathB)}`));
  console.log(`  Lines:  ${green(`+${added}`)}  ${red(`-${deleted}`)}  ${cyan(`${equal} unchanged`)}`);
  console.log(`  Size:   ${bytesA} bytes vs ${bytesB} bytes  (${(bytesB - bytesA > 0 ? '+' : '') + (bytesB - bytesA)} B)`);
  console.log(`  Total:  ${linesA.length} → ${linesB.length} lines`);
}

// ── Entry point ───────────────────────────────────────────────────────────────

const [,, cmd, arg1, arg2] = process.argv;

if (!cmd || cmd === 'help') { usage(); process.exit(0); }

if (cmd === 'file') {
  if (!arg1 || !arg2) { console.error(red('Usage: diffview file <file1> <file2>')); process.exit(1); }
  showFileDiff(arg1, arg2);
} else if (cmd === 'dir') {
  if (!arg1 || !arg2) { console.error(red('Usage: diffview dir <dir1> <dir2>')); process.exit(1); }
  showDirDiff(arg1, arg2);
} else if (cmd === 'patch') {
  if (!arg1) { console.error(red('Usage: diffview patch <patch.diff>')); process.exit(1); }
  applyPatch(arg1);
} else if (cmd === 'stat') {
  if (!arg1 || !arg2) { console.error(red('Usage: diffview stat <file1> <file2>')); process.exit(1); }
  showStat(arg1, arg2);
} else {
  // Flexible: treat first two args as file diff
  if (!arg1 || !arg2) { usage(); process.exit(1); }
  showFileDiff(cmd, arg1);
}