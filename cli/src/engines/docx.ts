// Pure-JS DOCX → Markdown / plain-text conversion.
//
// Pipeline: mammoth turns the .docx into clean semantic HTML, then the
// rehype/remark (unified) stack converts that HTML into GFM Markdown. Unlike
// Pandoc (an external binary) this path has zero system dependencies, so
// `docx → markdown` works out-of-the-box for anyone who installs the npm
// package. It reads the OOXML run text directly (preserving unicode, emoji,
// scripts and symbols exactly as stored) and renders tables as clean, aligned
// GFM pipe tables. Embedded images are extracted to a *_media dir.

import mammoth from 'mammoth';
import { unified } from 'unified';
import rehypeParse from 'rehype-parse';
import rehypeRemark from 'rehype-remark';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';
import fs from 'fs';
import path from 'path';
import type { ProcessOptions } from '../types.js';

const markdownProcessor = unified()
    .use(rehypeParse, { fragment: true })
    .use(rehypeRemark)
    .use(remarkGfm)
    .use(remarkStringify, { bullet: '*', fences: true });

// Normalize the final markdown: drop empty-link lines that Pandoc's heading
// anchors become (`[]()` on their own line), collapse runs of blank lines,
// trim the edges and end with a single newline. Line-anchored on purpose so
// literal `[]()` inside code/tables is never touched.
function tidyMarkdown(markdown: string): string {
    let out = markdown
        .replace(/^\[\]\s*\(\)[ \t]*$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return out ? out + '\n' : out;
}

export function toMarkdown(html: string): string {
    return tidyMarkdown(String(markdownProcessor.processSync(html)));
}

// mammoth's default image handling inlines each image as a base64 data URI
// (`![alt](data:image/png;base64,....)`). Persist those embedded blobs to a
// `<stem>_media/` directory next to the markdown and rewrite the reference to
// a real relative path, so users get an actual file and an openable link.
function persistEmbeddedImages(markdown: string, dir: string, stem: string): string {
    const mediaDir = path.join(dir, `${stem}_media`);
    // Only create/litter the media dir when the document actually has an image
    // that we successfully decode/write.
    if (!/!\[[^\]\n]*\]\(data:[^)\s]+\)/.test(markdown)) return markdown;
    let createdDir = false;

    let index = 0;
    const dataUri = /!\[([^\]\n]*)\]\((data:[^)\s]+)\)/g;
    return markdown.replace(dataUri, (match, alt: string, uri: string) => {
        const comma = uri.indexOf(',');
        const meta = uri.slice(5, comma);            // "image/png;base64"
        const payload = uri.slice(comma + 1);
        const mime = (meta.split(';')[0] || 'application/octet-stream').toLowerCase();
        const isBase64 = meta.split(';')[1] === 'base64';

        let buffer: Buffer;
        try {
            buffer = isBase64
                ? Buffer.from(payload, 'base64')
                : Buffer.from(decodeURIComponent(payload), 'utf8');
        } catch {
            return match; // un-decodable blob: keep the data URI as-is
        }

        const rawExt = mime.split('/')[1] || 'bin';
        const ext = rawExt.replace('jpeg', 'jpg').replace('svg+xml', 'svg');
        const filename = `image-${index}.${ext}`;
        index += 1;
        if (!createdDir) {
            fs.mkdirSync(mediaDir, { recursive: true });
            createdDir = true;
        }
        fs.writeFileSync(path.join(mediaDir, filename), buffer);
        return `![${alt || ''}](${stem}_media/${filename})`;
    });
}

export async function convertDocxToMarkdown(inputFile: string, outputMarkdownPath: string): Promise<string> {
    const { dir, name } = path.parse(inputFile);
    const result = await mammoth.convertToHtml({ path: inputFile });
    const markdown = persistEmbeddedImages(toMarkdown(result.value), dir, name);
    fs.writeFileSync(outputMarkdownPath, markdown, 'utf-8');
    return outputMarkdownPath;
}

export async function convertDocxToText(inputFile: string, outputTextPath: string): Promise<string> {
    const text = await mammoth.extractRawText({ path: inputFile });
    fs.writeFileSync(outputTextPath, text.value ?? '', 'utf-8');
    return outputTextPath;
}

// Unified entry point used by processDocument for `.docx` sources.
export async function convertDocx(
    inputFile: string,
    outputPath: string,
    targetFormat: string,
    _options: ProcessOptions,
): Promise<string> {
    if (targetFormat === 'txt' || targetFormat === 'text') {
        return convertDocxToText(inputFile, outputPath);
    }
    return convertDocxToMarkdown(inputFile, outputPath);
}
