import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Plugin } from '@opencode/plugin';
import { appendSystemPartIfMissing } from '../../shared/system-prompt.ts';
import { compilerPackage, INSPECTOR_VERSION } from './compiler-config.ts';
import { configureSource } from './configure.ts';
import { allowedPath, MAX_FILE_BYTES } from './files.ts';
import { discoverProjects, inspectProject, readManifest } from './projects.ts';

export const VISUAL_SETUP_TOOL = 'sideroom_visual_setup';

const VISUAL_SETUP_PROMPT_HEADING = 'Sideroom visual context setup:';
const VISUAL_SETUP_PROMPT = `${VISUAL_SETUP_PROMPT_HEADING}
Read sideroom-visual-setup before enabling or reviewing compiler context. The skill owns project selection, runtime path portability, installation and verification; prepare supplies the configuration template and commands.`;

const VISUAL_SETUP_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['discover', 'prepare', 'bind'],
    },
    project: {
      type: 'string',
      minLength: 1,
      maxLength: 2_048,
    },
    page: {
      type: 'string',
      minLength: 1,
      maxLength: 2_048,
    },
  },
  required: ['action'],
  additionalProperties: false,
} as const;

export function prepareSetup(cwd: string, project: string) {
  const inspected = inspectProject(cwd, project);
  if (!inspected.config || !inspected.kind) {
    throw new Error(
      'No supported build configuration was found. Create or identify the framework configuration before preparing inspector setup.',
    );
  }
  const config = allowedPath(cwd, inspected.config);
  if (!config || statSync(config).size > MAX_FILE_BYTES) {
    throw new Error('The configuration is missing, excluded, or too large.');
  }
  const root = dirname(config);
  const manifest = readManifest(root);
  const nextVersion =
    manifest.dependencies?.next ?? manifest.devDependencies?.next;
  const original = readFileSync(config, 'utf8');
  const prepared = configureSource({
    source: original,
    kind: inspected.kind,
    commonjs: config.endsWith('.cjs'),
    typescript: /\.(ts|mts)$/u.test(config),
    nextMajor: nextVersion ? Number(nextVersion.match(/\d+/u)?.[0]) : undefined,
  });
  return {
    project: inspected,
    edit: {
      path: inspected.config,
      oldText: original,
      newText: prepared.source,
    },
    install: {
      cwd: join(cwd, inspected.path),
      command: inspected.manager,
      args:
        inspected.manager === 'npm'
          ? [
            'install',
            '--save-dev',
            `${compilerPackage(inspected.kind)}@${INSPECTOR_VERSION}`,
          ]
          : [
            'add',
            '--dev',
            `${compilerPackage(inspected.kind)}@${INSPECTOR_VERSION}`,
          ],
    },
    checkScripts: Object.keys(manifest.scripts ?? {}).filter((script) =>
      ['check', 'typecheck', 'lint', 'test', 'build'].includes(script),
    ),
    instructions:
      'Apply this plan through normal OpenCode edit/shell tools. Follow sideroom-visual-setup for runtime path portability, installation and browser verification.',
  };
}

export async function registerVisualSetup(
  ctx: Plugin.Context,
  onBind: (binding: {
    readonly sessionID: string;
    readonly project: string;
    readonly page: string;
    readonly cwd: string;
  }) => Promise<void>,
): Promise<void> {
  await ctx.session.hook('context', (event) => {
    appendSystemPartIfMissing(
      event.system,
      VISUAL_SETUP_PROMPT_HEADING,
      VISUAL_SETUP_PROMPT,
    );
  });

  await ctx.tool.transform((editor) => {
    editor.add({
      name: VISUAL_SETUP_TOOL,
      description:
        'Discover child web projects, prepare a compiler-location integration for one selected project, or associate a browser page with its project. Prepare returns an exact configuration edit and dependency installation command; apply them through the normal OpenCode edit and shell tools. Does not edit project files itself.',
      input: VISUAL_SETUP_INPUT_SCHEMA,
      async execute(rawInput, toolCtx) {
        const params = normalizeSetupParams(rawInput);
        const cwd = ctx.location.directory;
        if (params.action === 'discover') {
          const discovery = discoverProjects(cwd);
          return {
            content: JSON.stringify(discovery, null, 2),
            metadata: { discovery },
          };
        }
        if (!params.project) {
          throw new Error(
            'Choose an explicit project path relative to the OpenCode working directory.',
          );
        }
        if (params.action === 'prepare') {
          const plan = prepareSetup(cwd, params.project);
          return {
            content: JSON.stringify(plan, null, 2),
            metadata: { plan },
          };
        }
        if (!params.page) {
          throw new Error(
            'Provide the browser page to associate with the selected project.',
          );
        }
        await onBind({
          sessionID: toolCtx.sessionID,
          project: params.project,
          page: params.page,
          cwd,
        });
        return {
          content:
            'The page is associated with the project. Pending selections were resolved again; compiler locations still require local markup validation.',
          metadata: {},
        };
      },
    });
  });
}

function normalizeSetupParams(raw: unknown): {
  readonly action: 'discover' | 'prepare' | 'bind';
  readonly project?: string;
  readonly page?: string;
} {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Invalid arguments for sideroom_visual_setup.');
  }
  const record = raw as Record<string, unknown>;
  const action = record.action;
  if (action !== 'discover' && action !== 'prepare' && action !== 'bind') {
    throw new Error('action must be discover, prepare, or bind.');
  }
  return {
    action,
    project: typeof record.project === 'string' ? record.project : undefined,
    page: typeof record.page === 'string' ? record.page : undefined,
  };
}
