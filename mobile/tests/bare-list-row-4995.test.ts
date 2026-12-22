import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

// #4995 item 1: a ListRow standing straight in a row Stack takes the whole width on the phone and pushes
// its neighbours off the card. It happened twice, and neither the web preview nor a DOM render shows it.
// The row needs a `<Stack style={{ flex: 1 }}>` around it.

/** Line numbers of every ListRow that is a direct child of a `<Stack direction="row">`, through `&&`, `?:` and `map`. */
function bareRows(code: string): number[] {
  const file = ts.createSourceFile('x.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const tag = (node: ts.Node) =>
    ts.isJsxElement(node) ? node.openingElement.tagName.getText() : ts.isJsxSelfClosingElement(node) ? node.tagName.getText() : null;
  const isRow = (node: ts.Node) =>
    ts.isJsxElement(node) &&
    tag(node) === 'Stack' &&
    node.openingElement.attributes.properties.some(
      (p) => ts.isJsxAttribute(p) && p.name.getText() === 'direction' && /^["']row["']$|^\{\s*["']row["']\s*\}$/.test(p.initializer?.getText() ?? ''),
    );
  const visit = (node: ts.Node, inRow: boolean) => {
    const name = tag(node);
    if (inRow && name === 'ListRow') lines.push(file.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    // Any element or fragment in between is what takes the row's space, or (a fragment) passes it on.
    const next = ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) ? isRow(node) : inRow;
    // A prop such as `leading={…}` is not a child of the row.
    ts.forEachChild(node, (child) => visit(child, ts.isJsxAttributes(child) ? false : next));
  };
  visit(file, false);
  return lines;
}

const root = join(import.meta.dirname, '../src');
// `__check_fixture__` holds files other checks plant to be caught.
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx') && !f.includes('__check_fixture__'));

test('no ListRow stands bare in a row Stack', () => {
  const found = files.flatMap((f) => bareRows(readFileSync(join(root, f), 'utf8')).map((line) => `${relative('.', join(root, f))}:${line}`));
  assert.ok(files.length > 100, 'the screens are being read');
  assert.deepEqual(found, [], 'wrap each of these in <Stack style={{ flex: 1 }}>');
});

test('the check sees a bare row however it is written, and passes a wrapped one', () => {
  const at = (body: string) => bareRows(`const x = () => (<Stack direction="row">${body}</Stack>);`).length;
  assert.equal(at('<ListRow title="a" />'), 1);
  assert.equal(at('{on && <ListRow title="a" />}'), 1);
  assert.equal(at('{on ? <ListRow title="a" /> : null}'), 1);
  assert.equal(at('<><ListRow title="a" /></>'), 1);
  assert.equal(at('{rows.map((r) => <ListRow key={r} title={r} />)}'), 1);
  assert.equal(at('<Stack style={{ flex: 1 }}><ListRow title="a" /></Stack>'), 0);
  assert.equal(at('<View style={{ flex: 1 }}><ListRow title="a" /></View>'), 0);
  assert.equal(bareRows('const x = () => (<Stack><ListRow title="a" /></Stack>);').length, 0);
});
