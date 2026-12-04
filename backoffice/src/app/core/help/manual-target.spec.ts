import type { ManualIndex } from '../../features/manual/manual.types';
import { manualTargetProblem } from './manual-target';

const INDEX: ManualIndex = {
  chapters: [
    { id: 'intro', title: 'Intro', order: 0, entries: [], sections: [] },
    {
      id: 'trash-chapter',
      title: 'Cestino',
      order: 1,
      entries: ['trash'],
      sections: [
        { id: 'open', title: 'Aperta a tutti', level: 2, entries: [] },
        { id: 'own', title: 'Del cestino', level: 2, entries: ['trash'] },
        { id: 'other', title: 'Di altro', level: 2, entries: ['users'] },
        { id: 'under-other', title: 'Sotto altro', level: 3, entries: [] },
      ],
    },
    { id: 'users-chapter', title: 'Utenti', order: 2, entries: ['users'], sections: [] },
    { id: 'child', title: 'Figlio', order: 3, parent: 'users-chapter', entries: [], sections: [] },
  ],
};

describe('manualTargetProblem', () => {
  it('accepts a chapter for everyone, a chapter that explains the entry and their visible sections', () => {
    expect(manualTargetProblem('trash', { chapter: 'intro' }, INDEX)).toBeUndefined();
    expect(manualTargetProblem('trash', { chapter: 'trash-chapter' }, INDEX)).toBeUndefined();
    expect(
      manualTargetProblem('trash', { chapter: 'trash-chapter', section: 'open' }, INDEX),
    ).toBeUndefined();
    expect(
      manualTargetProblem('trash', { chapter: 'trash-chapter', section: 'own' }, INDEX),
    ).toBeUndefined();
  });

  it('rejects a chapter that does not exist', () => {
    expect(manualTargetProblem('trash', { chapter: 'nope' }, INDEX)).toContain('no chapter "nope"');
  });

  it('rejects a chapter that explains other entries only, or hangs under one', () => {
    expect(manualTargetProblem('trash', { chapter: 'users-chapter' }, INDEX)).toContain('hidden');
    expect(manualTargetProblem('trash', { chapter: 'child' }, INDEX)).toContain('hidden');
  });

  it('rejects a section that does not exist or is hidden, with the ones under a hidden one', () => {
    const missing = manualTargetProblem('trash', { chapter: 'trash-chapter', section: 'x' }, INDEX);
    expect(missing).toContain('no section "x"');
    for (const section of ['other', 'under-other']) {
      expect(manualTargetProblem('trash', { chapter: 'trash-chapter', section }, INDEX)).toContain(
        'hidden',
      );
    }
  });
});
