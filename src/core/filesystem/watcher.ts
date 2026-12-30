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

import chokidar, { FSWatcher } from "chokidar";
import { Minimatch } from "minimatch";

import { ConfigManager } from "../config/configManager.js";
import { DEBUG } from "../constants/dev.js";
import { BEHAVIOUR_PACK_PATH, IGNORE_PATHS, RESOURCE_PACK_PATH } from "../constants/paths.js";
import { Logger } from "../logger/logger.js";
import { ModuleManager } from "../modules/moduleManager.js";
import { FileHandler } from "./fileHandler.js";
import { LocalTransport } from "./transport/localTransport.js";

export class Watcher {
    private watcher: FSWatcher | null;
    private fileHandler: FileHandler;
    private cleanUpIsRunning = false;
    public lastTransfer: number = -1;

    public constructor(sourceDir: string, destDirBP: string, destDirRP: string) {
        this.watcher = null;

        this.fileHandler = new FileHandler(
            sourceDir,
            new LocalTransport(destDirBP),
            new LocalTransport(destDirRP)
        );
    }

    public async startWatching(): Promise<void> {
        const watchFolders: string[] = [];

        const bpFolder = BEHAVIOUR_PACK_PATH;
        const rpFolder = RESOURCE_PACK_PATH;

        if (fs.existsSync(bpFolder)) {
            watchFolders.push(bpFolder);
        }

        if (fs.existsSync(rpFolder)) {
            watchFolders.push(rpFolder);
        }

        if (watchFolders.length === 0) {
            Logger.error("No BP or RP folder found. Exiting...");
            return;
        }

        const config = ConfigManager.readConfig();

        const matchers = IGNORE_PATHS.map((p) => new Minimatch(p, { dot: true }));
        this.watcher = chokidar.watch(watchFolders, {
            ignored: (filePath) => matchers.some((m) => m.match(filePath)),
            awaitWriteFinish: config.awaitWriteFinish ?? false,
        });

        const handleFileEvent = async (filePath: string, event: string): Promise<void> => {
            this.lastTransfer = Date.now();

            if (event === "unlink") {
                await this.fileHandler.deleteFile(filePath);
                return;
            }

            const shouldCancel = await ModuleManager.processFile(filePath, this.fileHandler);

            if (shouldCancel) {
                return;
            }

            if (event === "add" || event === "change") {
                await this.fileHandler.copyFile(filePath);
            }
        };

        this.watcher
            .on("add", (filePath: string) => handleFileEvent(filePath, "add"))
            .on("change", (filePath: string) => handleFileEvent(filePath, "change"))
            .on("unlink", (filePath: string) => handleFileEvent(filePath, "unlink"))
            .on("error", (error: unknown) => console.error(`Watcher error: ${error}`))
            .once("ready", () => {
                Logger.info(
                    `Synced ${this.fileHandler.logginDisabledFilesMoved} files. Watching for file changes...`
                );
                this.fileHandler.loggingEnabled = true;
            });

        if (!DEBUG) {
            const shutDown = async (): Promise<void> => {
                await this.stopWatching();
            };
            // any one of these will hopefully catch closing of the program :)
            process.on("exit", shutDown);
            process.on("SIGINT", shutDown);
            process.on("SIGUSR1", shutDown);
            process.on("SIGUSR2", shutDown);
            process.on("SIGTERM", shutDown);
            process.on("SIGHUP", shutDown);
            process.on("SIGBREAK", shutDown);
            process.on("beforeExit", shutDown);
        }
    }

    public async stopWatching(): Promise<void> {
        if (this.cleanUpIsRunning) {
            return;
        }
        this.cleanUpIsRunning = true;
        if (!this.watcher) {
            Logger.error("Watcher is not running.");
            return;
        }

        try {
            this.watcher.close();
            this.watcher = null;
        } catch (error) {
            Logger.error(`Error stopping the watcher: ${error}`);
        }

        await this.cleanUp();
    }

    private async cleanUp(): Promise<void> {
        Logger.delete("Cleaning up...");

        for (const module of ModuleManager.modules) {
            if (module.onExit) {
                // oxlint-disable-next-line no-await-in-loop
                await module.onExit();
            }
        }

        await this.fileHandler.removeDestinationDirectories();
        process.exit(0);
    }
}
