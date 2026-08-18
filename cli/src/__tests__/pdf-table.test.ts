import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildPdfLines, findPdfTables, renderMarkdownTable, processDocument } from '../engines/document.js';

const FIXTURES = path.resolve('./src/__tests__/fixtures');
let TMP: string;

beforeAll(() => { TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'omx-pdftable-')); });
afterAll(() => { fs.rmSync(TMP, { recursive: true, force: true }); });

// Build a 3-column table's raw geometry items (row y, cells at x 100/200/300).
function tableItems(rows: Array<[string, string, string]>, baseY = 10): Array<{ str: string; x0: number; x1: number; y: number }> {
    const items: Array<{ str: string; x0: number; x1: number; y: number }> = [];
    rows.forEach((row, r) => {
        const y = baseY + r * 10;
        row.forEach((cell, c) => items.push({ str: cell, x0: 100 + c * 100, x1: 100 + c * 100 + 20, y }));
    });
    return items;
}

describe('buildPdfLines', () => {
    it('joins abutting glyph runs into words and splits on real gaps', () => {
        // "Hello" as 5 abutting glyphs, then a gap, then "World"
        const items = [
            { str: 'H', x0: 10, x1: 14, y: 5 },
            { str: 'e', x0: 14, x1: 19, y: 5 },
            { str: 'l', x0: 19, x1: 22, y: 5 },
            { str: 'l', x0: 22, x1: 25, y: 5 },
            { str: 'o', x0: 25, x1: 29, y: 5 },
            { str: 'World', x0: 40, x1: 60, y: 5 },
        ];
        const lines = buildPdfLines(items);
        expect(lines).toHaveLength(1);
        expect(lines[0].words.map((w) => w.text)).toEqual(['Hello', 'World']);
    });
});

describe('findPdfTables', () => {
    it('detects a clean 3-column table (>=3 aligned rows)', () => {
        const items = tableItems([
            ['English', 'Hindi', 'Chinese'],
            ['Hello', 'नमस्ते', '你好'],
            ['World', 'दुनिया', '世界'],
            ['Thanks', 'धन्यवाद', '谢谢'],
        ]);
        const tables = findPdfTables(buildPdfLines(items));
        expect(tables).toHaveLength(1);
        expect(tables[0].start).toBe(0);
        expect(tables[0].end).toBe(3);
    });

    it('does NOT detect a single-column paragraph as a table (only one column)', () => {
        const mk = (text: string, x0: number, y: number) => ({ str: text, x0, x1: x0 + 30, y });
        const lines = buildPdfLines([
            mk('First', 40, 10), mk('line', 80, 10),
            mk('Second', 40, 20), mk('sentence', 85, 20), mk('here', 120, 20),
            mk('Third', 40, 30), mk('paragraph', 70, 30), mk('line', 130, 30), mk('ends', 155, 30),
        ]);
        expect(findPdfTables(lines)).toHaveLength(0);
    });

    it('does NOT detect stacked single-column lines as a table (each line is one column)', () => {
        const mk = (text: string, x0: number, y: number) => ({ str: text, x0, x1: x0 + 40, y });
        const lines = buildPdfLines([
            mk('LeftCol-1', 50, 10), mk('LeftCol-2', 50, 30), mk('LeftCol-3', 50, 50),
        ]);
        expect(findPdfTables(lines)).toHaveLength(0);
    });
});

describe('renderMarkdownTable', () => {
    it('emits a GFM pipe table with a separator', () => {
        const md = renderMarkdownTable([
            ['English', 'Hindi', 'Chinese'],
            ['Hello', 'नमस्ते', '你好'],
        ]);
        expect(md).toContain('| English | Hindi | Chinese |');
        expect(md).toMatch(/\| --- \| --- \| --- \|/);
        expect(md).toContain('| Hello | नमस्ते | 你好 |');
    });
});

describe('PDF -> markdown table integration', () => {
    async function convertMd(fixture: string): Promise<string> {
        const src = path.join(FIXTURES, fixture);
        const dst = path.join(TMP, fixture);
        if (!fs.existsSync(dst)) fs.copyFileSync(src, dst);
        const opts = { actionType: 'convert' as const, overwrite: true, quiet: true };
        const out = await processDocument(dst, 'md', opts);
        return fs.readFileSync(out, 'utf-8');
    }

    it('table.pdf -> md renders real GFM pipe rows', async () => {
        // NOTE: this Chrome-printed fixture's font cannot reorder Devanagari
        // conjuncts (pre-existing pdf.js limitation, yields "नमे" not "नमस्ते"),
        // so we assert structural detection + reliably-extractable cell text.
        const md = await convertMd('table.pdf');
        expect(md).toMatch(/\| {0,}-{1,} \|/);
        expect(md).toMatch(/English.*Hindi.*Chinese/);
        expect(md).toContain('Hello');
    });

    it('twocolumn.pdf -> md is NOT mis-detected as a table', async () => {
        const md = await convertMd('twocolumn.pdf');
        expect(md).not.toMatch(/\| {0,}-{1,} \|/);
    });

    it('table.pdf -> txt stays plain (no pipe rows)', async () => {
        const src = path.join(FIXTURES, 'table.pdf');
        const dst = path.join(TMP, 'table.pdf');
        if (!fs.existsSync(dst)) fs.copyFileSync(src, dst);
        const opts = { actionType: 'convert' as const, overwrite: true, quiet: true };
        const out = await processDocument(dst, 'txt', opts);
        const txt = fs.readFileSync(out, 'utf-8');
        expect(txt).toContain('Hello');
        expect(txt).not.toMatch(/\| {0,}-{1,} \|/);
    });
});
