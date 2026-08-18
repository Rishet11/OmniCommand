import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { convertDocxToMarkdown, convertDocxToText, toMarkdown } from '../engines/docx.js';

const FIXTURES = path.resolve('./src/__tests__/fixtures');
let TMP: string;

const PROBES = [
    'café', 'São Paulo', '₹1,500', '€20', '¥300', '😀', '🚀',
    'नमस्ते दुनिया', '你好世界', '∑', '∞', 'office', 'floor',
];

beforeAll(() => {
    TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'omx-docx-'));
});

afterAll(() => {
    fs.rmSync(TMP, { recursive: true, force: true });
});

function copyFixture(name: string): string {
    const dest = path.join(TMP, name);
    fs.copyFileSync(path.join(FIXTURES, name), dest);
    return dest;
}

function assertAllProbes(content: string) {
    for (const p of PROBES) {
        expect(content, `expected probe "${p}" to be preserved`).toContain(p);
    }
    expect(content).not.toContain('\uFFFD');
    expect(content).not.toContain('\u0000');
}

describe('JS docx engine — content preservation', () => {
    it('unicode.docx → markdown preserves every unicode/emoji/script probe', async () => {
        const input = copyFixture('unicode.docx');
        const out = path.join(TMP, 'unicode_convert.md');
        await convertDocxToMarkdown(input, out);
        const md = fs.readFileSync(out, 'utf-8');
        assertAllProbes(md);
        // Ensure the output is real markdown, not an empty shell.
        expect(md.trim().length).toBeGreaterThan(50);
    });

    it('unicode.docx → txt preserves unicode via raw text extraction', async () => {
        const input = copyFixture('unicode.docx');
        const out = path.join(TMP, 'unicode_convert.txt');
        await convertDocxToText(input, out);
        const txt = fs.readFileSync(out, 'utf-8');
        assertAllProbes(txt);
    });
});

describe('JS docx engine — table structure', () => {
    it('table.docx → markdown renders a clean GFM pipe table with content intact', async () => {
        const input = copyFixture('table.docx');
        const out = path.join(TMP, 'table_convert.md');
        await convertDocxToMarkdown(input, out);
        const md = fs.readFileSync(out, 'utf-8');
        const pipeLines = md.split('\n').filter((l) => l.trim().startsWith('|'));

        expect(pipeLines.length).toBeGreaterThan(0);
        // Header row carries all three column names.
        expect(pipeLines.some((l) => /\|.*English.*Hindi.*Chinese.*\|/.test(l))).toBe(true);
        // A GFM separator row exists (per-column run of dashes).
        expect(pipeLines.some((l) => /\| {0,}-{1,} \| {0,}-{1,} \| {0,}-{1,} \|/.test(l))).toBe(true);
        // Every data row is intact, in order.
        expect(pipeLines.some((l) => /\|.*नमस्ते.*你好.*\|/.test(l))).toBe(true);
        expect(pipeLines.some((l) => /\|.*दुनिया.*世界.*\|/.test(l))).toBe(true);
        expect(pipeLines.some((l) => /\|.*धन्यवाद.*谢谢.*\|/.test(l))).toBe(true);

        // Each pipe row is a single line (no stray block newlines in cells).
        for (const line of pipeLines) expect(line).not.toMatch(/\n/);
        // No Pandoc anchor artifacts left over.
        expect(md).not.toMatch(/\[\]\s*\(\)/);
    });

    it('handles a table without a header row instead of leaking raw HTML', () => {
        // rehype-remark synthesizes a header + separator for headerless tables
        // rather than passing the <table> through as raw inline HTML.
        const html = '<table><tbody><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></tbody></table>';
        const md = toMarkdown(html);
        expect(md).not.toContain('<table>');
        expect(md).toContain('| A |');
        expect(md).toContain('| 1 |');
    });
});
