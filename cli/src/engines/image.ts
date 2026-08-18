import fs from 'fs';
import path from 'path';
import chalk from 'chalk';
import type { ProcessOptions } from '../types.js';

function normalizeImageFormat(targetFormat: string) {
    const format = targetFormat.toLowerCase().replace(/^\./, '');
    return format === 'jpeg' ? 'jpg' : format;
}

export async function processImage(inputFile: string, targetFormat: string, options: ProcessOptions) {
    const { dir, name } = path.parse(inputFile);
    const format = normalizeImageFormat(targetFormat);
    const outputPath = path.join(dir, `${name}_${options.actionType || 'conv'}.${format}`);
    const optionValues = options as ProcessOptions & { compressTarget?: string; targetSize?: string; width?: number; height?: number; quality?: number; sizeTargetBytes?: number };

    // PNG is lossless — PNG→PNG "compression" via zlib level can actually inflate files.
    // For compress actions on PNG, automatically route to WebP (typically 90%+ smaller).
    let effectiveFormat = format;
    let effectiveOutputPath = outputPath;
    const routedToWebp = options.actionType === 'compress' && format === 'png';
    if (routedToWebp) {
        effectiveFormat = 'webp';
        effectiveOutputPath = outputPath.replace(/\.png$/, '.webp');
    }

    if (options.dryRun) {
        // Pure preview: never validate existence/size, just report the intended
        // command (usable before the files exist). PNG compress routes to WebP,
        // so report the path that would actually be written.
        const target = String(optionValues.compressTarget || optionValues.targetSize || '').trim();
        const sizeSuffix = target ? ` [target: ${target}]` : '';
        if (!options.quiet && !options.json) {
            const inputKB = fs.existsSync(inputFile) ? (fs.statSync(inputFile).size / 1024).toFixed(0) : '?';
            const hint = routedToWebp ? ' (PNG is lossless — compressing to WebP)' : '';
            console.log(`Dry run: would execute sharp(${inputFile}).toFile(${effectiveOutputPath})${sizeSuffix} [current: ${inputKB}KB]${hint}`);
        }
        return effectiveOutputPath;
    }

    if (!fs.existsSync(inputFile)) {
        throw new Error(`File not found: ${inputFile}`);
    }

    if (options.actionType === 'compress' || options.actionType === 'resize') {
        const target = String(optionValues.compressTarget || optionValues.targetSize || '').toLowerCase();
        if (target.endsWith('%')) {
            const pct = Math.min(100, Math.max(1, parseInt(target.replace('%', ''))));
            // Scale quality proportionally: 100% → quality 90, 50% → quality 45, 10% → quality 9
            optionValues.quality = Math.max(1, Math.round(pct * 0.9));
        } else if (target.endsWith('mb') || target.endsWith('kb')) {
            // Absolute size target (e.g. "200kb", "2mb"). Record the byte
            // budget so the encode step can actually land at/under it instead
            // of just picking a fixed quality and hoping.
            const value = parseFloat(target);
            optionValues.quality = 85; // starting point for the search
            if (!Number.isNaN(value) && value > 0) {
                optionValues.sizeTargetBytes = Math.round(value * (target.endsWith('mb') ? 1024 * 1024 : 1024));
            }
        } else if (target.endsWith('px')) {
            optionValues.width = parseInt(target.replace('px', ''));
        }
    }

    if (!options.quiet && !options.json && routedToWebp) {
        console.log(chalk.cyan(`ℹ️  PNG is lossless — compressing as WebP instead (much smaller output).`));
    }

    if (fs.existsSync(effectiveOutputPath) && !options.overwrite) {
        throw new Error(`Output file ${effectiveOutputPath} already exists. Use --overwrite to bypass.`);
    }

    const imageOptions = optionValues;
    const inputSize = fs.statSync(inputFile).size;
    // Lazy-load sharp so a missing/broken native binding cannot crash commands
    // that never touch images (doctor, config, completion, batch dry-runs).
    const sharp = (await import('sharp')).default;

    // Run one full encode attempt to `outFile` at the given quality (or the
    // configured quality when `quality` is undefined).
    async function encodeOnce(quality: number | undefined, outFile: string) {
        let img = sharp(inputFile).rotate();  // apply EXIF orientation
        if (imageOptions.width || imageOptions.height) {
            img = img.resize({
                width: imageOptions.width ? parseInt(String(imageOptions.width)) : undefined,
                height: imageOptions.height ? parseInt(String(imageOptions.height)) : undefined,
                fit: 'inside',
                withoutEnlargement: true
            });
        }
        switch (effectiveFormat) {
            case 'jpeg':
            case 'jpg':
                await img.jpeg({ quality: quality ?? imageOptions.quality ?? 80 }).toFile(outFile);
                break;
            case 'png':
                // No palette:true — it inflates many PNGs
                await img.png({ compressionLevel: 9 }).toFile(outFile);
                break;
            case 'webp':
                await img.webp({ quality: quality ?? imageOptions.quality ?? 80 }).toFile(outFile);
                break;
            case 'avif':
                await img.avif({ quality: quality ?? imageOptions.quality ?? 50 }).toFile(outFile);
                break;
            case 'gif':
                await img.gif().toFile(outFile);
                break;
            default:
                throw new Error(`Unsupported image format: ${effectiveFormat}. Supported formats: jpg, png, webp, avif, gif`);
        }
    }

    const isLossy = effectiveFormat !== 'png' && effectiveFormat !== 'gif';
    const sizeTargetBytes = imageOptions.sizeTargetBytes;

    try {
        if (options.actionType === 'compress' && isLossy && sizeTargetBytes && sizeTargetBytes > 0) {
            // Binary-search the quality knob so the output actually lands at or
            // under the requested size (e.g. "200kb", "2mb") instead of using a
            // fixed quality guess. Cheap when the file is already small: a single
            // high-quality probe proves it and we stop.
            const probeFile = effectiveOutputPath + '.omx-size-probe';
            const probeSizeAt = async (q: number) => {
                await encodeOnce(q, probeFile);
                return fs.statSync(probeFile).size;
            };
            try {
                let finalQuality: number;
                if ((await probeSizeAt(100)) <= sizeTargetBytes) {
                    finalQuality = 100;
                } else {
                    let lo = 1, hi = 100;
                    finalQuality = -1;
                    while (lo <= hi) {
                        const mid = Math.floor((lo + hi) / 2);
                        if ((await probeSizeAt(mid)) <= sizeTargetBytes) {
                            finalQuality = mid;
                            lo = mid + 1;
                        } else {
                            hi = mid - 1;
                        }
                    }
                }
                await encodeOnce(finalQuality < 1 ? 1 : finalQuality, effectiveOutputPath);
                if (fs.statSync(effectiveOutputPath).size > sizeTargetBytes && !options.quiet && !options.json) {
                    console.warn(`\n⚠️  Could not reach ${(sizeTargetBytes / 1024).toFixed(0)}KB target — smallest achievable output is ${(fs.statSync(effectiveOutputPath).size / 1024).toFixed(0)}KB.`);
                    console.warn(`   The source is too detailed for this budget; try a larger target or a different format.`);
                }
            } finally {
                try { if (fs.existsSync(probeFile)) fs.unlinkSync(probeFile); } catch { /* ignore */ }
            }
        } else {
            await encodeOnce(undefined, effectiveOutputPath);
        }

        // Post-write size comparison for compress operations
        if (options.actionType === 'compress') {
            const outputSize = fs.statSync(effectiveOutputPath).size;
            if (outputSize >= inputSize && !options.quiet && !options.json) {
                console.warn(`\n⚠️  Output (${(outputSize / 1024).toFixed(0)}KB) is not smaller than input (${(inputSize / 1024).toFixed(0)}KB).`);
                console.warn(`   File may already be highly optimized.`);
            }
        }

        return effectiveOutputPath;
    } catch (err: any) {
        throw new Error(`Sharp Image Processing Error: ${err.message}`);
    }
}
