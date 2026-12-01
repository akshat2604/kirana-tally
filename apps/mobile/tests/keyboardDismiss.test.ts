import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Owner rule: tapping outside a text input closes the keyboard, and dragging a
// scroll list closes it. Every screen or sheet with an input must wrap itself
// in DismissKeyboard (or call Keyboard.dismiss), and every scroll list in those
// files must set keyboardShouldPersistTaps so buttons still work first try.

const SRC_DIR = fileURLToPath(new URL('../src', import.meta.url));

// ui.tsx only defines primitives (Field wraps TextInput); its callers do the wrapping.
const PRIMITIVE_FILES = new Set(['screens/ui.tsx']);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : full.endsWith('.tsx') ? [full] : [];
  });
}

function relative(file: string): string {
  return file.slice(SRC_DIR.length + 1).replace(/\\/g, '/');
}

// Returns the text of each opening tag for the given component name.
// Walks characters and stops at the first '>' outside {...}, so nested JSX props are handled.
function openingTags(source: string, component: string): string[] {
  const tags: string[] = [];
  const pattern = new RegExp(`<${component}\\b`, 'g');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    let depth = 0;
    let end = match.index;
    for (; end < source.length; end++) {
      const ch = source[end];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
    }
    tags.push(source.slice(match.index, end + 1));
  }
  return tags;
}

const inputFiles = walk(SRC_DIR)
  .map((file) => ({ file, rel: relative(file), source: readFileSync(file, 'utf8') }))
  .filter(({ source }) => /<TextInput\b|<Field\b/.test(source))
  .filter(({ rel }) => !PRIMITIVE_FILES.has(rel));

describe('keyboard dismissal', () => {
  it('finds the screens and sheets that contain text inputs', () => {
    expect(inputFiles.length).toBeGreaterThanOrEqual(8);
  });

  for (const { rel, source } of inputFiles) {
    it(`${rel} closes the keyboard on outside tap`, () => {
      expect(/DismissKeyboard|Keyboard\.dismiss/.test(source)).toBe(true);
    });

    it(`${rel} persists taps and dismisses on drag in every scroll list`, () => {
      for (const component of ['ScrollView', 'FlatList', 'SectionList']) {
        for (const tag of openingTags(source, component)) {
          expect(tag, `${component} in ${rel}`).toMatch(/keyboardShouldPersistTaps/);
          expect(tag, `${component} in ${rel}`).toMatch(/keyboardDismissMode/);
        }
      }
    });
  }
});

describe('DismissKeyboard inside content-sized sheets', () => {
  // A bottom sheet sized by its content collapses a flex: 1 child to zero height: the bill
  // item editor showed only "Remove item" and "Done" (bug 2026-12-01). Such sheets pass fill={false}.
  const CONTENT_SIZED_SHEETS = ['components/bill/BillItemEditor.tsx'];

  it.each(CONTENT_SIZED_SHEETS)('%s uses fill={false}', (file) => {
    const source = readFileSync(join(SRC_DIR, file), 'utf8');
    const tags = openingTags(source, 'DismissKeyboard');
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag).toContain('fill={false}');
  });
});
