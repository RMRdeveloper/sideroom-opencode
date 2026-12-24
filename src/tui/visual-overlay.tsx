import type { Context } from '@opencode/plugin/tui/context';
import type { VisualStateSnapshot } from '../extensions/visual-context/index.ts';
import type { PendingSelection } from '../extensions/visual-context/model.ts';

export interface VisualDialogActions {
  readonly getState: () => Promise<VisualStateSnapshot>;
  readonly pair: () => Promise<VisualStateSnapshot>;
  readonly stop: () => Promise<VisualStateSnapshot>;
  readonly clear: () => Promise<VisualStateSnapshot>;
  readonly chooseCandidate: (input: {
    readonly selectionId: string;
    readonly candidatePath?: string;
    readonly startLine?: number;
    readonly endLine?: number;
    readonly remove?: boolean;
  }) => Promise<{ readonly state: VisualStateSnapshot; readonly warning?: string }>;
  readonly discoverProjects: () => Promise<{
    readonly projects: readonly { readonly path: string; readonly kind?: string }[];
  }>;
  readonly associateProject: (input: {
    readonly project: string;
    readonly page: string;
  }) => Promise<VisualStateSnapshot>;
}

export async function openVisualMenu(
  context: Context,
  actions: VisualDialogActions,
): Promise<void> {
  const state = await actions.getState();
  const options: Array<{
    readonly title: string;
    readonly value: string;
    readonly description?: string;
  }> = [
    {
      title: state.connected
        ? 'Show browser pairing address'
        : 'Pair browser companion',
      value: 'pair',
      description: `Extension folder: ${state.browserExtensionDir}`,
    },
  ];

  if (state.connected) {
    options.push({
      title: 'Stop receiving browser elements',
      value: 'stop',
      description: 'Keep pending selections and disconnect this session',
    });
  }

  for (const entry of state.pending) {
    const chosenLabel =
      entry.chosen !== undefined
        ? `${entry.chosen.path}:${String(entry.chosen.startLine)}`
        : `${String(entry.resolution.candidates.length)} candidate(s)`;
    options.push({
      title: `<${entry.selection.element.tag}> ${entry.selection.text || entry.selection.id}`,
      value: `selection:${entry.selection.id}`,
      description: `${entry.selection.page} · ${chosenLabel}`,
    });
  }

  if (state.pending.length > 0) {
    options.push({
      title: 'Clear all queued browser elements',
      value: 'clear',
    });
  }

  const picked = await context.ui.dialog.select({
    title: 'Sideroom browser context (F7)',
    options,
  });

  if (picked === undefined) {
    return;
  }
  if (picked === 'pair') {
    const paired = await actions.pair();
    await context.ui.dialog.alert({
      title: 'Browser companion pairing',
      message: `Load extension from:\n${paired.browserExtensionDir}\n\nPairing address:\n${paired.pairingAddress ?? '(unavailable)'}`,
    });
    return;
  }
  if (picked === 'stop') {
    await actions.stop();
    context.ui.toast.show({
      message: 'Stopped receiving browser elements in this session.',
      variant: 'info',
    });
    return;
  }
  if (picked === 'clear') {
    await actions.clear();
    context.ui.toast.show({
      message: 'Cleared pending browser elements.',
      variant: 'info',
    });
    return;
  }
  if (picked.startsWith('selection:')) {
    const selectionId = picked.slice('selection:'.length);
    const entry = state.pending.find((item) => item.selection.id === selectionId);
    if (entry !== undefined) {
      await openSelectionActions(context, actions, entry);
    }
  }
}

async function openSelectionActions(
  context: Context,
  actions: VisualDialogActions,
  entry: PendingSelection,
): Promise<void> {
  const candidateOptions = entry.resolution.candidates.map((candidate, idx) => ({
    title: `${candidate.path}:${String(candidate.startLine)}-${String(candidate.endLine)}`,
    value: `candidate:${String(idx)}`,
    description:
      candidate.method === 'compiler'
        ? 'compiler location checked'
        : candidate.reasons.join(', '),
  }));

  const picked = await context.ui.dialog.select({
    title: `Review <${entry.selection.element.tag}>`,
    options: [
      ...candidateOptions,
      {
        title: 'Associate page origin with a child project',
        value: 'associate',
        description: entry.selection.page,
      },
      {
        title: 'Remove this selection',
        value: 'remove',
      },
    ],
  });

  if (picked === undefined) {
    return;
  }
  if (picked === 'remove') {
    await actions.chooseCandidate({
      selectionId: entry.selection.id,
      remove: true,
    });
    return;
  }
  if (picked === 'associate') {
    const discovered = await actions.discoverProjects();
    if (discovered.projects.length === 0) {
      context.ui.toast.show({
        message: 'No web projects discovered below this workspace.',
        variant: 'warning',
      });
      return;
    }
    const projectPath = await context.ui.dialog.select({
      title: 'Associate page origin with project',
      options: discovered.projects.map((project) => ({
        title: project.path,
        value: project.path,
        description: project.kind ?? 'web project',
      })),
    });
    if (projectPath !== undefined) {
      await actions.associateProject({
        project: projectPath,
        page: entry.selection.page,
      });
      context.ui.toast.show({
        message: `Associated page with ${projectPath}.`,
        variant: 'success',
      });
    }
    return;
  }
  if (picked.startsWith('candidate:')) {
    const idx = Number(picked.slice('candidate:'.length));
    const candidate = entry.resolution.candidates[idx];
    if (candidate !== undefined) {
      const result = await actions.chooseCandidate({
        selectionId: entry.selection.id,
        candidatePath: candidate.path,
        startLine: candidate.startLine,
        endLine: candidate.endLine,
      });
      if (result.warning !== undefined) {
        context.ui.toast.show({
          message: result.warning,
          variant: 'warning',
        });
      }
    }
  }
}
