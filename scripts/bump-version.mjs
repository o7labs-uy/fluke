#!/usr/bin/env node
// Versión de la app: el campo "version" del package.json raíz.
//
//   node scripts/bump-version.mjs           siguiente patch (en cada PR)
//   node scripts/bump-version.mjs minor     siguiente minor (o major)
//   node scripts/bump-version.mjs --check <base>   falla si no supera a <base>
//   node scripts/bump-version.mjs --release        versión a publicar en main
//
// El número sale de lo más alto entre origin/main y los tags vX.Y.Z y
// desktop-vX.Y.Z, así que correrlo dos veces no suma de más.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const file = `${root}package.json`;
const git = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' });

const parse = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) throw new Error(`Versión inválida: ${v} (se espera X.Y.Z)`);
  return m.slice(1).map(Number);
};
const compare = (a, b) => {
  const [x, y] = [parse(a), parse(b)];
  const i = x.findIndex((n, k) => n !== y[k]);
  return i < 0 ? 0 : x[i] - y[i];
};
const highest = (versions) =>
  versions.reduce((a, b) => (compare(a, b) >= 0 ? a : b), '0.0.0');
const next = (v, level) => {
  const [major, minor, patch] = parse(v);
  if (level === 'major') return `${major + 1}.0.0`;
  if (level === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
};

const versionAt = (ref) =>
  JSON.parse(git('show', `${ref}:package.json`)).version;
const tagged = () =>
  git('tag', '-l')
    .split('\n')
    .map((t) => /^(?:desktop-)?v(\d+\.\d+\.\d+)$/.exec(t.trim())?.[1])
    .filter(Boolean);

const text = readFileSync(file, 'utf8');
const current = JSON.parse(text).version;
const [command = 'patch', base] = process.argv.slice(2);

if (command === '--check') {
  const before = versionAt(base);
  if (compare(current, before) <= 0) {
    console.error(
      `::error file=package.json::La versión (${current}) tiene que superar a la de la base (${before}). Corré: node scripts/bump-version.mjs`
    );
    process.exit(1);
  }
  console.log(`${before} -> ${current}`);
} else if (command === '--release') {
  // Dos PRs paralelos pueden traer el mismo número: el segundo toma el que
  // sigue, así ningún merge queda sin versión propia.
  const top = highest(tagged());
  console.log(compare(current, top) > 0 ? current : next(top));
} else if (['patch', 'minor', 'major'].includes(command)) {
  try {
    git('fetch', '--quiet', '--tags', 'origin', 'main');
  } catch {
    console.error('Aviso: sin acceso a origin, uso lo que hay en local.');
  }
  const top = highest([versionAt('origin/main'), ...tagged()]);
  const target = next(top, command);
  if (compare(current, target) >= 0) {
    console.log(`Ya está en ${current}`);
  } else {
    writeFileSync(
      file,
      text.replace(/("version":\s*")[^"]+(")/, `$1${target}$2`)
    );
    console.log(`${current} -> ${target}`);
  }
} else {
  console.error('Uso: bump-version.mjs [patch|minor|major|--check <base>|--release]');
  process.exit(2);
}
