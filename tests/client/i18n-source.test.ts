/**
 * Every player-facing text lives in the language files (src/client/i18n): this
 * test reads the source of the rest of the client and fails on a literal that
 * looks like text, so a new feature cannot skip the translation.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../../src/client');

/** Literals that look like text and are not: keys, CSS, drawings, why a save is unreadable. */
const NOT_TEXT = [
  /^(Enter|Escape|Esc|Space|Tab|Shift|Arrow\w*|Backspace|Delete|Home|End)$/,
  /rgba?\(|px\b|^url\(|^\(prefers-|background:|sans-serif/,
  /^(NW|NE|SW|SE|[A-Z])$/,
  /^<\w|^(ic|mini) /,
  /^Save (is|has) /,
];

/** Properties whose values are never shown. */
const HIDDEN_PROPS = new Set(['class', 'key', 'data-testid', 'style', 'd', 'viewBox', 'transform']);

/** What a literal says, with `…` for the values of a template. */
function wording(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((s) => `…${s.literal.text}`).join('');
  }
  return null;
}

/** A capitalised word, or two words in a row. */
function looksLikeText(s: string): boolean {
  if (NOT_TEXT.some((re) => re.test(s))) return false;
  return /^[^a-z]*[A-Z][a-z]{2,}(?![\w-])|^[A-Z]{3,}( |$)|[a-z]{2,},? [a-z]{2,}/.test(s);
}

function textsIn(source: string, name: string): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isNewExpression(node) && node.expression.getText().endsWith('Error')) return;
    if (ts.isPropertyAssignment(node)) {
      const prop = node.name.getText().replace(/'/g, '');
      if (HIDDEN_PROPS.has(prop)) return;
    }
    const said = wording(node);
    if (said !== null && looksLikeText(said)) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart());
      found.push(`${name}:${line + 1} ${said}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('texts of the client', () => {
  it('are all in the language files', () => {
    const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' }).filter(
      (f) => f.endsWith('.ts') && !f.startsWith('i18n'),
    );
    expect(files.length).toBeGreaterThan(20);
    const found = files.flatMap((f) => textsIn(readFileSync(join(ROOT, f), 'utf8'), f));
    expect(found).toEqual([]);
  });

  it('are recognised by this test', () => {
    const say = (code: string): string[] => textsIn(code, 'x.ts');
    expect(say(`button('Recall', {})`)).toHaveLength(1);
    expect(say('h("p", null, `${n} of ${max} left here`)')).toHaveLength(1);
    expect(say(`label = 'END TURN'`)).toHaveLength(1);
    expect(say(`h('div', { class: 'sheet wide' })`)).toHaveLength(0);
    expect(say(`el.key === 'Enter' && dispatch({ type: 'endTurn' })`)).toHaveLength(0);
  });
});
