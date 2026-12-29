// #5301: the server refuses a sessions-per-cycle change on an automatic program. The real change card
// draws the sentence, so Apply is never dead without a reason.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { previewSchema } from '../src/features/coach/data/models.ts';

const card = new URL('../src/features/coach/components/CoachChanges.tsx', import.meta.url).href;
const stubs = here('./coach-card-stubs-5301.ts');

test('the card draws why the change is refused, and switching that row off brings Apply back', async () => {
  const dom = await loadDom([
    { from: card, specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../CoachProvider'], to: stubs },
  ]);
  const { answer } = await import('./fixtures/coach-card-stubs-5301.ts');
  const { ChangeCard } = await import('../src/features/coach/components/CoachChanges.tsx');
  const text = 'Sessions per cycle does nothing on an automatic program. Switch off Sessions per cycle to apply the rest.';
  const target = { id: 'p', label: 'Made-up Block' };
  // As the client reads the route: through its own schema.
  answer.preview = async (patch) => previewSchema.parse(
    patch.changes.some((c) => c.field === 'sessionsPerCycle')
      ? { consequences: [{ kind: 'warn', text }], drift: [], target, refusal: text }
      : { consequences: [], drift: [], target },
  );
  await dom.act(async () => {
    dom.root.render(dom.h(ChangeCard, {
      args: {
        kind: 'change_preview',
        title: 'Shorter cycles',
        patch: {
          domain: 'program_phase',
          targetId: '10000000-0000-4000-8000-000000000001',
          changes: [
            { id: 'm', field: 'phaseSetId', from: null, to: '10000000-0000-4000-8000-000000000002' },
            { id: 'c', field: 'sessionsPerCycle', from: 4, to: 3 },
          ],
        },
      },
      onResult: () => {},
    }));
    await dom.wait(20);
  });
  const root = document.getElementById('root')!;
  const apply = () => [...root.querySelectorAll('button')].find((b) => /apply/i.test(b.textContent ?? ''));
  assert.ok(root.querySelector(`[aria-label="Warning: ${text}"]`), root.textContent ?? '');
  assert.equal(apply(), undefined);
  await dom.click('Sessions per cycle');
  await dom.act(async () => dom.wait(20));
  assert.ok(!root.textContent!.includes(text));
  assert.equal(apply()?.disabled, false, root.innerHTML);
  await dom.act(async () => dom.root.render(null));
});
