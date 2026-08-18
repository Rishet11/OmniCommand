import * as fs from 'fs';
import path from 'path';
import chalk from 'chalk';
import { getConfig } from '../utils/config.js';
import { execFile } from 'child_process';
import type { ProcessOptions } from '../types.js';
import { convertDocx } from './docx.js';

function normalizeDocumentFormat(targetFormat: string) {
    const format = targetFormat.toLowerCase().replace(/^\./, '');
    switch (format) {
        case 'markdown':
            return 'md';
        case 'jpeg':
            return 'jpg';
        case 'text':
            return 'txt';
        default:
            return format;
    }
}

function isLocalPdfTargetSupported(targetFormat: string) {
    return ['md', 'txt'].includes(targetFormat);
}

export async function processDocument(inputFile: string, targetFormat: string, options: ProcessOptions) {
    const ext = path.extname(inputFile).toLowerCase();
    const normalizedTarget = normalizeDocumentFormat(targetFormat);
    const parsed = path.parse(inputFile);
    const outputPath = path.join(parsed.dir, parsed.name) + `_${options.actionType || 'conv'}.` + normalizedTarget;

    if (options.dryRun) {
        if (!options.quiet && !options.json) {
            if (options.actionType === 'compress' && ext !== '.pdf') {
                console.log(chalk.cyan(`Dry run: document compression only supports PDF files right now.`));
            } else if (ext === '.pdf' && options.actionType === 'convert') {
                if (options.refine) {
                    console.log(chalk.cyan(`Dry run: would upload ${inputFile} to Gemini and write ${outputPath}`));
                } else if (isLocalPdfTargetSupported(normalizedTarget)) {
                    console.log(chalk.cyan(`Dry run: would extract text from ${inputFile} and write ${outputPath}`));
                } else {
                    console.log(chalk.cyan(`Dry run: local PDF conversion to ${normalizedTarget} is not supported. Use --refine or choose md/txt.`));
                }
            } else if (ext === '.pdf' && options.actionType === 'compress') {
                console.log(chalk.cyan(`Dry run: would compress PDF structure and write ${outputPath}`));
            } else {
                console.log(chalk.cyan(`Dry run: would execute pandoc ${inputFile} -o ${outputPath}`));
            }
        }
        return outputPath;
    }

    if (!fs.existsSync(inputFile)) {
        throw new Error(`File not found: ${inputFile}`);
    }

    if (options.actionType === 'compress' && ext !== '.pdf') {
        throw new Error(`Document compression is only supported for PDF files right now.`);
    }

    if (ext === '.pdf' && options.actionType === 'convert' && !options.refine && !isLocalPdfTargetSupported(normalizedTarget)) {
        throw new Error(`Local PDF conversion only supports markdown/txt output. Use --refine for richer formatting, or choose md/txt.`);
    }

    if (ext === '.pdf' && options.actionType === 'convert' && isLocalPdfTargetSupported(normalizedTarget)) {
        await preflightPDF(inputFile, options);
    }

    if (fs.existsSync(outputPath) && !options.overwrite) {
        throw new Error(`Output file ${outputPath} already exists. Use --overwrite to bypass.`);
    }
    
    if (ext === '.pdf' && options.actionType === 'compress') {
        return await compressPdf(inputFile, outputPath, options);
    }

    if (ext === '.pdf' && options.actionType === 'convert' && options.refine) {
        // AI Vision Layout Extraction
        const apiKey = process.env.GEMINI_API_KEY || getConfig('GEMINI_API_KEY');
        if (!apiKey) {
            throw new Error(
                "AI refinement requires a Gemini API key.\n" + 
                "Run: omx config set GEMINI_API_KEY your_api_key_here\n" + 
                "Get one free at: https://aistudio.google.com/"
            );
        }

        const stats = fs.statSync(inputFile);
        const fileSizeMB = (stats.size / 1024 / 1024).toFixed(2);
        if (!options.quiet && !options.json) {
            console.log(chalk.cyan(`\nℹ️ Uploading ${fileSizeMB}MB to Gemini for AI extraction.`));
            console.log(chalk.gray(`   Actual cost depends on your API plan: https://ai.google.dev/pricing`));
        }

        let GoogleGenAI: typeof import('@google/genai').GoogleGenAI;
        try {
            ({ GoogleGenAI } = await import('@google/genai'));
        } catch {
            throw new Error(
                "AI refinement requires the optional @google/genai package.\n" +
                "Install optional dependencies with: npm install -g omx-cmd --include=optional\n" +
                "Then set GEMINI_API_KEY and retry."
            );
        }

        const ai = new GoogleGenAI({ apiKey });
        
        try {
            const uploadResult = await ai.files.upload({
                file: inputFile,
            });

            const response = await ai.models.generateContent({
                model: 'gemini-2.0-flash',
                contents: [
                    uploadResult,
                    { text: `Convert this PDF into clean, raw ${targetFormat}. Preserve all tables, headers, and text structures with utmost precision. DO NOT include markdown codeblock wrappings in your final output, just return the raw text.` }
                ]
            });

            fs.writeFileSync(outputPath, response.text || "");
        } catch (error: any) {
             throw new Error(`AI Refinement failed: ${error.message}`);
        }
    } else if (ext === '.pdf') {
        // Local PDF Text Extraction Fallback (Since Pandoc can't read PDF)
        try {
            if (!isLocalPdfTargetSupported(normalizedTarget)) {
                throw new Error(`Local PDF conversion to ${normalizedTarget} is not supported. Use --refine or choose md/txt.`);
            }
            const text = await extractTextFromPdf(inputFile, normalizedTarget === 'md', options.quiet, options.json);
            fs.writeFileSync(outputPath, text);
        } catch (error: any) {
            throw new Error(`Local PDF Extraction failed: ${error.message}`);
        }
    } else if (ext === '.docx' && (normalizedTarget === 'md' || normalizedTarget === 'txt')) {
        // Built-in JS converter: no external Pandoc required, preserves
        // unicode/emoji/scripts and renders tables as clean GFM pipe tables.
        // If it cannot handle a particular file we fall back to Pandoc below.
        try {
            await convertDocx(inputFile, outputPath, normalizedTarget, options);
            // JS path may be skipped entirely if the converter deliberately
            // chose to do nothing (its result string is empty) - treat that
            // as complete only when the output file actually exists.
            if (fs.existsSync(outputPath)) return outputPath;
        } catch (jsError: any) {
            if (!options.quiet && !options.json) {
                console.warn(chalk.yellow(`\nℹ️  Built-in converter could not process this .docx (${jsError.message});\n   Falling back to Pandoc.\n`));
            }
            // Remove any *_media dir the JS converter may have left behind so
            // Pandoc starts from a clean slate (it re-extracts to the same dir).
            const jsm = path.join(parsed.dir, parsed.name) + '_media';
            try { if (fs.existsSync(jsm)) fs.rmSync(jsm, { recursive: true, force: true }); } catch { /* ignore */ }
        }
    }

    if (ext === '.pdf') {
        // Standard Local Pandoc Execution is not used for PDF; handled above.
        return outputPath;
    } else {
        // Standard Local Pandoc Execution for Word, PPT, etc.
        try {
            const pandocArgs = [inputFile, '-o', outputPath];
            if (normalizedTarget === 'md' && (ext === '.docx' || ext === '.doc')) {
                // Without --extract-media, pandoc's docx->md conversion still
                // writes an image reference (e.g. media/rId9.png) into the
                // markdown, but never actually extracts the embedded media -
                // producing a dead link. Extract alongside the output file.
                const mediaDir = path.join(parsed.dir, parsed.name) + '_media';
                pandocArgs.push('--extract-media', mediaDir);
            }
            if (normalizedTarget === 'pdf') {
                pandocArgs.push(
                    '--pdf-engine=xelatex',
                    // 0.75in margins give ~7in text width on letter paper → much better
                    // page coverage than the old 1in default (6.5in text width).
                    '-V', 'geometry:top=0.75in,bottom=0.75in,left=0.9in,right=0.9in',
                    '-V', 'fontsize=12pt',
                    // Slightly open line-spacing improves readability on dense text files.
                    '-V', 'linestretch=1.15'
                );
            }
            await new Promise<void>((resolve, reject) => {
                execFile('pandoc', pandocArgs, (error) => {
                    if (error) reject(error);
                    else resolve();
                });
            });
        } catch (e: any) {
            if (e.code === 'ENOENT') {
                throw new Error(
                    "Pandoc is not installed on your system.\n" + 
                    "Please install it (brew install pandoc / apt install pandoc),\n" + 
                    "OR run with --refine to let AI convert it without Pandoc."
                );
            }
            throw new Error(`Pandoc error: ${e.message}`);
        }
    }
    
    return outputPath;
}

async function compressPdf(inputFile: string, outputPath: string, options: ProcessOptions) {
    const existingPdfBytes = fs.readFileSync(inputFile);
    const { PDFDocument } = await import('pdf-lib');
    
    // Load the PDF
    const pdfDoc = await PDFDocument.load(existingPdfBytes);
    
    // Strip metadata to save space
    pdfDoc.setCreator('OmniCommand');
    pdfDoc.setProducer('OmniCommand');
    
    // pdf-lib's 'useObjectStreams' is the primary way to compress the internal structure
    // It groups objects into streams, which is much more efficient than the default flat structure
    const pdfBytes = await pdfDoc.save({ 
        useObjectStreams: true,
        addDefaultPage: false
    });
    
    fs.writeFileSync(outputPath, pdfBytes);
    
    // Log the reduction for the user if not in JSON mode
    if (!options.quiet && !options.json) {
        const oldSize = existingPdfBytes.length;
        const newSize = pdfBytes.length;
        const reduction = ((oldSize - newSize) / oldSize * 100).toFixed(1);
        if (oldSize > newSize) {
            console.log(chalk.dim(`  Optimized structure. Reduced size by ${reduction}% (${(oldSize/1024).toFixed(0)}KB → ${(newSize/1024).toFixed(0)}KB)`));
        } else {
            console.log(chalk.dim(`  File is already highly optimized.`));
        }
    }

    return outputPath;
}

// Presentation-form ligatures that some PDF fonts embed as single glyphs.
// pdf.js extracts these as their own codepoint, which downstream tools
// (spellcheck, search, markdown renderers) don't expect - expand them back
// to their constituent letters.
const LIGATURE_MAP: Record<string, string> = {
    'ﬀ': 'ff',
    'ﬁ': 'fi',
    'ﬂ': 'fl',
    'ﬃ': 'ffi',
    'ﬄ': 'ffl',
};

function expandLigatures(text: string): string {
    return text.replace(/[ﬀ-ﬄ]/g, (ch) => LIGATURE_MAP[ch] ?? ch);
}

interface PdfItem { str: string; x0: number; x1: number; y: number; }
interface PdfWord { text: string; x0: number; x1: number; }
interface PdfLine { y: number; words: PdfWord[]; from: number; to: number; }

// Group glyph runs into word-cells (join abutting runs, split on real gaps),
// then into visual lines, preserving word geometry for table detection.
export function buildPdfLines(items: PdfItem[]): PdfLine[] {
    const groups = new Map<number, PdfItem[]>();
    for (const it of items) {
        const key = Math.round(it.y * 2) / 2;
        const arr = groups.get(key);
        if (arr) arr.push(it); else groups.set(key, [it]);
    }
    const lines: PdfLine[] = [];
    for (const [key, arr] of groups) {
        arr.sort((a, b) => a.x0 - b.x0);
        const words: PdfWord[] = [];
        let cur: PdfWord | null = null;
        for (const it of arr) {
            const text = it.str.trim();
            // Whitespace-only runs are just separators between words; close the
            // current word so the next real word starts a fresh cell. Words are
            // stored trimmed so joining them with ' ' yields exactly one space
            // ("São" + "Paulo" -> "São Paulo", not "São  Paulo").
            if (text === '') { cur = null; continue; }
            if (cur && it.x0 - cur.x1 <= 1) {
                cur.text += text;
                cur.x1 = Math.max(cur.x1, it.x1);
            } else {
                cur = { text, x0: it.x0, x1: it.x1 };
                words.push(cur);
            }
        }
        lines.push({ y: key, words, from: 0, to: 0 });
    }
    lines.sort((a, b) => a.y - b.y);
    lines.forEach((l, i) => { l.from = i; l.to = i; });
    return lines;
}

// Merge physical lines that are vertically very close (e.g. different-script
// cells with slightly different baselines) into one logical table row, and
// remember which physical lines each row spanned.
const PDF_ROW_Y_TOL = 8;
export function mergePdfRows(lines: PdfLine[]): PdfLine[] {
    const rows: PdfLine[] = [];
    for (const line of lines) {
        const last = rows[rows.length - 1];
        if (last && line.y - last.y <= PDF_ROW_Y_TOL) {
            last.words.push(...line.words);
            last.words.sort((a, b) => a.x0 - b.x0);
            last.to = line.to;
            last.y = Math.max(last.y, line.y);
        } else {
            rows.push({ y: line.y, words: line.words.slice(), from: line.from, to: line.to });
        }
    }
    return rows;
}

export const PDF_COL_X_TOL = 3;
const PDF_MIN_TABLE_ROWS = 3;

// Column x-positions: cluster every word's left edge, then keep only clusters
// "supported" by >=3 different lines (a real repeating column). Prose and
// two-column layouts don't put every row across every column.
export function findPdfColumns(lines: PdfLine[]): number[] {
    const xs: number[] = [];
    for (const l of lines) for (const w of l.words) if (w.text.trim() !== '') xs.push(w.x0);
    xs.sort((a, b) => a - b);
    const seeds: number[] = [];
    for (const x of xs) {
        const last = seeds[seeds.length - 1];
        if (last !== undefined && x - last <= PDF_COL_X_TOL) seeds[seeds.length - 1] = last;
        else seeds.push(x);
    }
    const cols: number[] = [];
    for (const c of seeds) {
        let support = 0;
        for (const l of lines) if (l.words.some((w) => w.text.trim() !== '' && Math.abs(w.x0 - c) <= PDF_COL_X_TOL)) support++;
        if (support >= PDF_MIN_TABLE_ROWS) cols.push(c);
    }
    return cols;
}

function lineHitsAllColumns(line: PdfLine, cols: number[]): boolean {
    for (const c of cols) if (!line.words.some((w) => Math.abs(w.x0 - c) <= PDF_COL_X_TOL)) return false;
    return true;
}

// Detect maximal runs of >=3 consecutive lines that each span across ALL
// detected columns (a genuine table row). A line in two-column prose occupies
// only one column, so it does not satisfy this.
export function findPdfTables(lines: PdfLine[]): Array<{ start: number; end: number; columns: number[] }> {
    const cols = findPdfColumns(lines);
    if (cols.length < 2) return [];
    const tables: Array<{ start: number; end: number; columns: number[] }> = [];
    let i = 0;
    while (i < lines.length) {
        if (!lineHitsAllColumns(lines[i], cols)) { i++; continue; }
        let j = i;
        while (j < lines.length && lineHitsAllColumns(lines[j], cols)) j++;
        if (j - i >= PDF_MIN_TABLE_ROWS) { tables.push({ start: i, end: j - 1, columns: cols }); i = j; }
        else i++;
    }
    return tables;
}

// Split a table row's words into cells by mapping each word to the column it
// starts under. Multi-word (and broken-glyph) cells are joined correctly.
export function pdfRowCells(line: PdfLine, cols: number[]): string[] {
    const cells: string[] = cols.map(() => '');
    for (const w of line.words) {
        let col = cols.length - 1;
        for (let k = 0; k < cols.length; k++) {
            col = k;
            if (w.x0 < cols[k]) { col = Math.max(0, k - 1); break; }
        }
        cells[col] = (cells[col] ? cells[col] + ' ' : '') + w.text;
    }
    return cells;
}

export function renderMarkdownTable(rows: string[][]): string {
    const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
    if (cols === 0) return '';
    const esc = (s: string) => (s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
    let out = '| ' + Array.from({ length: cols }, (_, c) => esc(rows[0][c] ?? '')).join(' | ') + ' |\n';
    out += '| ' + Array.from({ length: cols }, () => '---').join(' | ') + ' |\n';
    for (let r = 1; r < rows.length; r++) out += '| ' + Array.from({ length: cols }, (_, c) => esc(rows[r][c] ?? '')).join(' | ') + ' |\n';
    return out;
}

function toPageText(items: PdfItem[], asMarkdown: boolean): string {
    const lines = buildPdfLines(items);
    if (!asMarkdown) return lines.map((l) => l.words.map((w) => w.text).join(' ')).join('\n') + '\n';
    const logical = mergePdfRows(lines);
    const tables = findPdfTables(logical);
    let out = '';
    let t = 0;
    for (let ri = 0; ri < logical.length; ri++) {
        if (t < tables.length && ri === tables[t].start) {
            const rows: string[][] = [];
            for (let r = tables[t].start; r <= tables[t].end; r++) rows.push(pdfRowCells(logical[r], tables[t].columns));
            out += '\n' + renderMarkdownTable(rows) + '\n\n';
            ri = tables[t].end;
            t++;
        } else {
            // Non-table: reproduce the original physical lines of this logical row.
            for (let p = logical[ri].from; p <= logical[ri].to; p++) out += lines[p].words.map((w) => w.text).join(' ') + '\n';
        }
    }
    return out;
}

async function extractTextFromPdf(filepath: string, asMarkdown: boolean, quiet = false, json = false): Promise<string> {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const data = new Uint8Array(fs.readFileSync(filepath));
    const doc = await getDocument({ data, useSystemFonts: true }).promise;
    let fullText = "";

    for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const content = await page.getTextContent();
        const items: PdfItem[] = [];
        for (const item of content.items) {
            if (!('str' in item)) continue;
            const t = 'transform' in item ? item.transform : null;
            const w = 'width' in item ? item.width : 0;
            const x = t ? t[4] : NaN, y = t ? t[5] : NaN;
            if (Number.isNaN(x) || Number.isNaN(y)) continue;
            items.push({ str: item.str, x0: x, x1: x + w, y });
        }
        fullText += toPageText(items, asMarkdown) + "\n";
    }

    // NUL bytes mean the PDF font had no ToUnicode mapping for some glyphs
    // (common with Hindi conjuncts / CJK / Arabic in printed PDFs). Detect
    // before stripping so we can warn.
    const hasLostGlyphs = fullText.includes(' ') || fullText.includes('�');
    fullText = fullText.replace(/[ �]/g, '');

    // Map Arabic contextual presentation forms back to base characters,
    // then normalize to NFC and expand Latin ligatures.
    fullText = fullText.replace(/[ﭐ-﷿ﹰ-﻿]/g, (ch) => ch.normalize('NFKC'));
    fullText = expandLigatures(fullText.normalize('NFC'));

    const charsPerPage = fullText.length / doc.numPages;
    if ((hasLostGlyphs || charsPerPage < 20) && !quiet && !json) {
        console.warn(chalk.yellow(
            "\n⚠️ Warning: Some characters could not be extracted from this PDF\n" +
            "  (missing font-to-unicode mappings, common with Hindi/Chinese/Arabic text).\n" +
            "  Consider using --refine to let AI reconstruct the full content."
        ));
    }

    return fullText;
}

export async function preflightPDF(filepath: string, options: Pick<ProcessOptions, 'quiet' | 'json' | 'targetFormat'> & { refine?: boolean }): Promise<boolean> {
    if (options.refine) {
        if (!options.quiet && !options.json) {
            console.log(chalk.cyan(`\nℹ️ --refine flag detected. Bypassing Pandoc and routing to AI Vision OCR...`));
        }
        return true; 
    }

    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const data = new Uint8Array(fs.readFileSync(filepath));
    const doc = await getDocument({ data, useSystemFonts: true }).promise;
    
    let totalChars = 0;
    const xPositions: number[] = [];
    const pagesToCheck = Math.min(doc.numPages, 3);
    
    for (let i = 1; i <= pagesToCheck; i++) { 
        const page = await doc.getPage(i);
        const content = await page.getTextContent();
        
        content.items.forEach((item) => {
            if ('str' in item && item.str) totalChars += item.str.length;
            if ('transform' in item && item.transform) {
                xPositions.push(Math.round(item.transform[4])); 
            }
        });
    }

    if (totalChars < 50) {
        throw new Error(
            "✗ This PDF appears to be a scanned image (no selectable text).\n" +
            "  Local conversion cannot read images.\n\n" +
            "  Fix: Run with --refine to use AI Vision OCR.\n" +
            `  $ omx convert ${filepath} to ${options.targetFormat || 'markdown'} --refine`
        );
    }

    let isTwoColumn = false;
    if (xPositions.length > 50) {
        let buckets = new Set<number>();
        xPositions.forEach(x => buckets.add(Math.floor(x / 50) * 50));
        
        const uniqueX = [...buckets].sort((a, b) => a - b);
        for (let i = 1; i < uniqueX.length; i++) {
            if (uniqueX[i] - uniqueX[i-1] >= 200) {
                isTwoColumn = true;
                break;
            }
        }
    }

    if (isTwoColumn && !options.quiet && !options.json) {
        console.warn(chalk.yellow(
            "\n⚠️ Warning: This PDF appears to use a two-column layout.\n" +
            "  Local text extraction may disrupt the layout.\n" +
            "  Consider using --refine to let AI reconstruct the document structure."
        ));
    }

    return true;
}
