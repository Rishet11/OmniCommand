// Minimal ambient typings for the pure-JS document deps we consume. mammoth
// ships no types and has no @types package. These declare just the slice of
// the API used by engines/docx.ts so `tsc` stays green without an extra type
// package (the rehype/remark/unified stack ships its own types).

declare module 'mammoth' {
    export interface IImage {
        contentType: string | null | undefined;
        read: (format: 'base64' | 'binary') => Promise<Buffer>;
    }
    export interface MammothImages {
        imgElement: (
            handler: (image: IImage) => { src: string } | Promise<{ src: string }>,
        ) => unknown;
    }
    export interface ConvertOptions {
        convertImage?: unknown;
        includeDefaultStyleMap?: boolean;
        styleMap?: string[];
    }
    export interface ConversionResult {
        value: string;
        messages: Array<{ type?: string; message: string }>;
    }
    export const images: MammothImages;
    export function convertToHtml(
        input: { path: string } | { buffer: Buffer },
        options?: ConvertOptions,
    ): Promise<ConversionResult>;
    export function extractRawText(
        input: { path: string } | { buffer: Buffer },
    ): Promise<ConversionResult>;

    const mammoth: {
        images: MammothImages;
        convertToHtml: typeof convertToHtml;
        extractRawText: typeof extractRawText;
    };
    export default mammoth;
}
