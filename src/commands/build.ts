/* SPDX-License-Identifier: LGPL-3.0-or-later
 * ============================================================================
 *  MC Tool - Minecraft Bedrock addon development tool
 *  Copyright (C) 2024-2026 jeanmajid and contributors
 *  https://github.com/jeanmajid/MCPE-Tool
 * ============================================================================
 *
 * This file is part of MC Tool.
 *
 * MC Tool is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Lesser General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * MC Tool is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with MC Tool. If not, see <https://www.gnu.org/licenses/>.
 */

import fs from "node:fs";

import type { ZipFile } from "yazl";

import { Command } from "../core/cli/command.js";
import { ConfigManager } from "../core/config/configManager.js";
import {
    BEHAVIOUR_PACK_PATH,
    IGNORE_PATHS,
    OUTPUT_BEHAVIOUR_PACK_PATH,
    OUTPUT_RESOURCE_PACK_PATH,
    RESOURCE_PACK_PATH,
} from "../core/constants/paths.js";
import { Watcher } from "../core/filesystem/watcher.js";
import { Logger } from "../core/logger/logger.js";

interface FileMapping {
    filePath: string;
    outputPath: string;
}

Command.command("build")
    .description("Build the project, based on the modules, into .mcpack or .mcaddon")
    .action(async () => {
        const config = ConfigManager.readConfig();
        if (!config.id) {
            Logger.error(
                'No config file found. Run "mc init" or if you already have a project run "mc repair".'
            );
            return;
        }

        const isRP: boolean = fs.existsSync(RESOURCE_PACK_PATH);
        const isBP: boolean = fs.existsSync(BEHAVIOUR_PACK_PATH);

        if (!isRP && !isBP) {
            Logger.error("No BP or RP folder found. Please create one of them.");
            return;
        }

        const watcher = (await Command.execute("watch", "", [])) as Watcher;

        let lastTransferNumber = watcher.lastTransfer;
        let stableStartTime = Date.now();

        while (true) {
            await new Promise((resolve) => setTimeout(resolve, 100));

            if (watcher.lastTransfer === lastTransferNumber) {
                // wait 5 seconds, bcs im too lazy rn to handle awaiting of ts module
                if (Date.now() - stableStartTime >= 5000) {
                    break;
                }
            } else {
                lastTransferNumber = watcher.lastTransfer;
                stableStartTime = Date.now();
            }
        }

        const { glob } = await import("glob");
        //const { glob } = await import("node:fs");
        const { ZipFile } = await import("yazl");

        fs.mkdirSync("dist", { recursive: true });

        function getPathsRelativeToRoot(paths: string[], rootName: string): string[] {
            return paths.map((path) => {
                const parts = path.split(/[/\\]/);
                const rootIndex = parts.indexOf(rootName);

                if (rootIndex !== -1 && rootIndex < parts.length - 1) {
                    return parts.slice(rootIndex + 1).join("/");
                }

                return path;
            });
        }

        if (isBP) {
            Logger.info("Creating BP .mcpack file...");

            // Not using path.join, as glob only accepts / and not \
            const bpFiles: string[] = await glob(OUTPUT_BEHAVIOUR_PACK_PATH + "/**/*", {
                ignore: IGNORE_PATHS,
                nodir: true,
            });
            const relativePaths = getPathsRelativeToRoot(bpFiles, config.name + "BP");

            const paths: FileMapping[] = relativePaths.map((file: string, index: number) => {
                return { filePath: bpFiles[index], outputPath: file };
            });

            const bpBuffer: Buffer = await zipFiles(paths, ZipFile);
            fs.writeFileSync(`./dist/${config.name}BP.mcpack`, bpBuffer);
        }

        if (isRP) {
            Logger.info("Creating RP .mcpack file...");

            // Not using path.join, as glob only accepts / and not \
            const rpFiles: string[] = await glob(OUTPUT_RESOURCE_PACK_PATH + "/**/*", {
                ignore: IGNORE_PATHS,
                nodir: true,
            });
            const relativePaths = getPathsRelativeToRoot(rpFiles, config.name + "RP");

            const paths: FileMapping[] = relativePaths.map((file: string, index: number) => {
                return { filePath: rpFiles[index], outputPath: file };
            });

            const rpBuffer: Buffer = await zipFiles(paths, ZipFile);
            fs.writeFileSync(`./dist/${config.name}RP.mcpack`, rpBuffer);
        }

        if (isBP && isRP) {
            Logger.info("Creating .mcaddon file...");

            const paths: FileMapping[] = [
                `./dist/${config.name}BP.mcpack`,
                `./dist/${config.name}RP.mcpack`,
            ].map((file: string) => {
                return { filePath: file, outputPath: file.slice(7) };
            });

            const addonBuffer: Buffer = await zipFiles(paths, ZipFile);
            fs.writeFileSync(`./dist/${config.name}.mcaddon`, addonBuffer);
        }

        watcher.stopWatching();
    });

function zipFiles(files: FileMapping[], Zip: typeof ZipFile): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const zip = new Zip();
        const buffers: Buffer[] = [];

        zip.outputStream.on("data", (data: Buffer) => buffers.push(data));
        zip.outputStream.on("end", () => resolve(Buffer.concat(buffers)));
        zip.on("error", (err: Error) => reject(err));
        zip.outputStream.on("error", (err: Error) => reject(err));

        for (const { filePath, outputPath } of files) {
            zip.addFile(filePath, outputPath, { compressionLevel: 9 });
        }

        zip.end();
    });
}
