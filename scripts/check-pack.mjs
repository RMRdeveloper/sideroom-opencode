import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(
  readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8'),
);
const EXPECTED_SKILLS = [
  'sideroom-architecture',
  'sideroom-codebase-design',
  'sideroom-debug',
  'sideroom-domain-modeling',
  'sideroom-domain-scaffold',
  'sideroom-grill',
  'sideroom-guidelines',
  'sideroom-improve-architecture',
  'sideroom-review',
  'sideroom-test-design',
  'sideroom-user-stories',
];
const LANGUAGE_GUIDES = [
  'typescript',
  'javascript',
  'python',
  'go',
  'rust',
  'java',
  'php-laravel',
];
const failures = [];
const notes = [];

function fail(message) {
  failures.push(message);
}

function check(condition, message) {
  if (!condition) {
    fail(message);
  }
}

function run({ command, args, options = {} }) {
  const spawnResult = spawnSync(command, args, {
    cwd: PACKAGE_ROOT,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    ...options,
  });
  if (spawnResult.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed (${String(spawnResult.status)}): ${(
        spawnResult.stderr || spawnResult.stdout
      ).trim()}`,
    );
  }
  return spawnResult.stdout;
}

function verifyManifest() {
  check(
    manifest.private !== true,
    'package.json: "private": true blocks npm publish',
  );
  check(
    manifest.publishConfig?.access === 'public',
    'package.json: publishConfig.access must be "public" for a scoped package',
  );
  check(
    typeof manifest.name === 'string' && manifest.name.startsWith('@'),
    'package.json: expected a scoped name',
  );
  check(manifest.type === 'module', 'package.json: type must be "module"');
  check(
    typeof manifest.engines?.node === 'string'
      && manifest.engines.node.length > 0,
    'package.json: engines.node is required',
  );
  check(
    Array.isArray(manifest.files)
      && ['src', 'assets', 'skills'].every((entry) =>
        manifest.files.includes(entry),
      ),
    'package.json: "files" must include src, assets, and skills',
  );
  check(
    manifest.exports?.['.'] === './src/index.ts',
    'package.json: exports["."] must name ./src/index.ts',
  );
  check(
    manifest.exports?.['./tui'] === './src/tui.tsx',
    'package.json: exports["./tui"] must name ./src/tui.tsx',
  );
  check(
    manifest.exports?.['./rpc'] === './src/rpc.ts',
    'package.json: exports["./rpc"] must name ./src/rpc.ts',
  );
  for (const [key, value] of Object.entries(manifest.exports ?? {})) {
    check(
      typeof value === 'string' && existsSync(join(PACKAGE_ROOT, value)),
      `package.json: exports["${key}"] target is missing (${String(value)})`,
    );
  }
  check(
    !existsSync(join(PACKAGE_ROOT, 'assets', 'visual-context')),
    'assets/visual-context must not exist',
  );
  check(
    !existsSync(join(PACKAGE_ROOT, 'skills', 'sideroom-visual-setup')),
    'skills/sideroom-visual-setup must not exist',
  );
}

function verifyPackList(files) {
  const packed = new Set(files.map((file) => file.path));
  const required = [
    'package.json',
    'README.md',
    'LICENSE',
    'src/index.ts',
    'src/tui.tsx',
    'src/rpc.ts',
    'src/shared/config.ts',
    'assets/artifacts/GUIDELINES_TEMPLATE.md',
    'skills/sideroom-guidelines/SKILL.md',
    ...EXPECTED_SKILLS.map((skill) => `skills/${skill}/SKILL.md`),
    ...LANGUAGE_GUIDES.map(
      (guide) => `skills/sideroom-guidelines/references/languages/${guide}.md`,
    ),
  ];
  for (const path of required) {
    check(packed.has(path), `packed tarball is missing ${path}`);
  }
  const forbidden = [
    /\.test\.(?:ts|tsx)$/,
    /test-harness/,
    /^node_modules\//,
    /^scripts\//,
    /^\.github\//,
    /^package-lock\.json$/,
    /visual-context/,
    /sideroom-visual-setup/,
  ];
  for (const file of packed) {
    for (const pattern of forbidden) {
      check(
        !pattern.test(file),
        `packed tarball must not contain ${file} (matched ${String(pattern)})`,
      );
    }
  }
  const skillFiles = files.filter((file) =>
    /^skills\/[^/]+\/SKILL\.md$/.test(file.path),
  );
  check(
    skillFiles.length === EXPECTED_SKILLS.length,
    `packed tarball must contain ${String(EXPECTED_SKILLS.length)} skills (found ${String(skillFiles.length)})`,
  );
  const guideFiles = files.filter((file) =>
    /^skills\/sideroom-guidelines\/references\/languages\/[^/]+\.md$/.test(
      file.path,
    ),
  );
  check(
    guideFiles.length === LANGUAGE_GUIDES.length,
    `packed tarball must contain ${String(LANGUAGE_GUIDES.length)} language guides (found ${String(guideFiles.length)})`,
  );
  const totalBytes = files.reduce(
    (total, file) => total + (file.size ?? 0),
    0,
  );
  notes.push(
    `${String(packed.size)} files, ${(totalBytes / 1024).toFixed(0)} KiB packed`,
  );
}

async function verifyExtractedEntry(tarball, workDirectory) {
  const extractDirectory = join(workDirectory, 'extract');
  mkdirSync(extractDirectory, { recursive: true });
  run({ command: 'tar', args: ['-xzf', tarball, '-C', extractDirectory] });
  const packageDirectory = join(extractDirectory, 'package');
  const packedManifest = JSON.parse(
    readFileSync(join(packageDirectory, 'package.json'), 'utf8'),
  );
  check(
    packedManifest.name === manifest.name,
    'packed package.json name drifted',
  );
  check(
    packedManifest.version === manifest.version,
    'packed package.json version drifted',
  );
  for (const [key, value] of Object.entries(manifest.exports ?? {})) {
    check(
      typeof value === 'string'
        && existsSync(join(packageDirectory, value.replace(/^\.\//, ''))),
      `packed tarball is missing exports["${key}"] target ${String(value)}`,
    );
  }
  symlinkSync(
    join(PACKAGE_ROOT, 'node_modules'),
    join(packageDirectory, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const entry = join(packageDirectory, 'src', 'index.ts');
  check(existsSync(entry), 'tarball: src/index.ts is missing');
  if (existsSync(entry)) {
    const module = await import(pathToFileURL(entry).href);
    const plugin = module.default;
    check(
      plugin?.id === 'sideroom',
      'tarball: src/index.ts default export id must be "sideroom"',
    );
    check(
      typeof plugin?.setup === 'function',
      'tarball: src/index.ts default export must expose setup()',
    );
    const rpc = await import(
      pathToFileURL(join(packageDirectory, 'src', 'rpc.ts')).href,
    );
    check(
      rpc.SideroomRpc?.id === 'sideroom',
      'tarball: src/rpc.ts SideroomRpc id must be "sideroom"',
    );
    check(
      typeof rpc.SideroomRpc?.methods?.getBoard === 'object',
      'tarball: src/rpc.ts must define methods.getBoard',
    );
  }
  notes.push(
    `entries loaded from ${relative(workDirectory, packageDirectory)}`,
  );
}

const workDirectory = mkdtempSync(join(tmpdir(), 'sideroom-opencode-pack-'));
try {
  verifyManifest();
  const output = run({
    command: 'npm',
    args: [
      'pack',
      '--json',
      '--ignore-scripts',
      '--pack-destination',
      workDirectory,
    ],
    options: {
      env: {
        ...process.env,
        npm_config_cache: join(workDirectory, 'npm-cache'),
      },
    },
  });
  const [packed] = JSON.parse(output);
  check(packed !== undefined, 'npm pack produced no artifact');
  if (packed !== undefined) {
    verifyPackList(packed.files);
    await verifyExtractedEntry(
      join(workDirectory, packed.filename),
      workDirectory,
    );
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  rmSync(workDirectory, { recursive: true, force: true });
}

if (failures.length > 0) {
  process.stderr.write('check-pack: the published artifact is not installable:\n');
  for (const failure of failures) {
    process.stderr.write(`  - ${failure}\n`);
  }
  process.exit(1);
}
process.stdout.write(
  `check-pack: ${manifest.name}@${manifest.version} is publishable\n`,
);
for (const note of notes) {
  process.stdout.write(`  ${note}\n`);
}
