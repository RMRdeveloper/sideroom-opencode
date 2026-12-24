import assert from 'node:assert/strict';
import test from 'node:test';
import { InvalidMarkup, type SourceNode } from './markup.ts';
import { parseSvelte } from './parse-svelte.ts';

function walk(nodes: readonly SourceNode[]): SourceNode[] {
  return nodes.flatMap((node) => {
    if (node.kind === 'element') {
      return [node, ...walk(node.children)];
    }
    if (node.kind === 'text') {
      return [node];
    }
    return walk(node.children);
  });
}

function tags(source: string): string[] {
  return walk(parseSvelte(source).nodes).flatMap((node) =>
    node.kind === 'element' ? [node.tag] : [],
  );
}

function texts(source: string): string[] {
  return walk(parseSvelte(source).nodes).flatMap((node) => {
    if (node.kind !== 'text') {
      return [];
    }
    const value = node.value.trim();
    return value.length > 0 ? [value] : [];
  });
}

test('reads both branches of an if block', () => {
  const source = [
    '{#if visible}',
    '  <p>Shown</p>',
    '{:else}',
    '  <p>Hidden</p>',
    '{/if}',
  ].join('\n');

  assert.deepEqual(tags(source), ['p', 'p']);
  assert.deepEqual(texts(source), ['Shown', 'Hidden']);
});

test('reads an each block and its empty fallback', () => {
  const source = [
    '{#each items as item}',
    '  <li>{item.name}</li>',
    '{:else}',
    '  <li>Empty</li>',
    '{/each}',
  ].join('\n');

  assert.deepEqual(tags(source), ['li', 'li']);
  assert.deepEqual(texts(source), ['Empty']);
});

test('reads the pending, then and catch branches of an await block', () => {
  const source = [
    '{#await promise}',
    '  <p>Loading</p>',
    '{:then value}',
    '  <p>Done</p>',
    '{:catch error}',
    '  <p>Failed</p>',
    '{/await}',
  ].join('\n');

  assert.deepEqual(tags(source), ['p', 'p', 'p']);
  assert.deepEqual(texts(source), ['Loading', 'Done', 'Failed']);
});

test('groups a key block and treats html tags as dynamic children', () => {
  const source = ['{#key value}', '  <span>Keyed</span>', '{/key}'].join('\n');

  assert.deepEqual(tags(source), ['span']);
  assert.deepEqual(tags('{@html raw}'), []);
});

test('skips script and style tags but keeps the markup beside them', () => {
  const source = [
    '<script>let count = 1;</script>',
    '<style>p { color: red; }</style>',
    '<p>Body</p>',
  ].join('\n');

  assert.deepEqual(tags(source), ['p']);
});

test('keeps a literal attribute and hides a spread or dynamic one', () => {
  const parsed = parseSvelte(
    [
      '<p class={"wide"} id={dynamic} title="fixed">Body</p>',
      '<div {...rest}>Other</div>',
    ].join('\n'),
  );
  const [paragraph, others] = walk(parsed.nodes).filter(
    (node) => node.kind === 'element',
  );

  assert.ok(paragraph?.kind === 'element');
  assert.equal(paragraph.attributes.class, 'wide');
  assert.equal(paragraph.attributes.id, undefined);
  assert.equal(paragraph.attributes.title, 'fixed');
  assert.ok(others?.kind === 'element');
  assert.equal(others.attributes.hidden, undefined);
});

test('rejects source the Svelte compiler cannot parse', () => {
  assert.throws(() => parseSvelte('<p>{#if}</p>'), InvalidMarkup);
});
