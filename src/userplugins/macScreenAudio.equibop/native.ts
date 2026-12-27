/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";
import { BrowserWindow, desktopCapturer, DesktopCapturerSource, ipcMain, IpcMainEvent, IpcMainInvokeEvent, session, Streams, WebFrameMain } from "electron";

import { denyCapture, isDiscord, prepareRoomCast, protectCamera } from "./roomCast";
import { patchRoomCastPicker } from "./roomCastPicker";

const logger = new Logger("MacScreenAudio");
const rendererEvent = "VCD_GET_RENDERER_SCRIPT";
const audioControl = /\b[A-Za-z_$][\w$]*&&(?=[A-Za-z_$][\w$]*\([A-Za-z_$][\w$]*\.FormSwitch,\{title:"Stream With Audio")/g;

interface Picker {
    frame: WebFrameMain;
    audioRequested: boolean;
    sources?: DesktopCapturerSource[];
    preview?: ReturnType<typeof prepareRoomCast>;
    revision: number;
}

let picker: Picker | undefined;
let live: ReturnType<typeof prepareRoomCast> | undefined;

function pending(event: IpcMainInvokeEvent) {
    const frame = event.senderFrame;
    if (frame && picker?.frame === frame && !frame.isDestroyed() && isDiscord(frame.url)) return picker;
}

export async function openRoomCast(event: IpcMainInvokeEvent) {
    const current = pending(event);
    if (!current) return false;
    if (!current.preview) {
        current.revision++;
        current.sources = undefined;
        const room = prepareRoomCast(current.frame, () => {
            if (live === room) live = undefined;
            if (current.preview === room) current.preview = undefined;
        });
        current.preview = room;
    }
    if (!await current.preview.ready) return false;
    return current.audioRequested ? true : "video-only";
}

export async function waitForRoomCastClose(event: IpcMainInvokeEvent) {
    await pending(event)?.preview?.ended;
}

export function closeRoomCast(event: IpcMainInvokeEvent) {
    const current = pending(event);
    if (!current) return;
    current.revision++;
    current.preview?.close();
}

export async function listSources(event: IpcMainInvokeEvent) {
    const current = pending(event);
    if (!current || current.preview) return [];
    const revision = ++current.revision;
    try {
        const sources = await desktopCapturer.getSources({
            types: ["window", "screen"],
            thumbnailSize: { width: 176, height: 99 }
        });
        if (current !== picker || current.revision !== revision) return [];
        current.sources = sources;
        return sources.map(({ id, name, thumbnail }) => ({ id, name, url: thumbnail.toDataURL() }));
    } catch {
        return [];
    }
}

function installCaptureHandler() {
    session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
        const { frame } = request;
        if (!frame || frame !== frame.top || !isDiscord(frame.url) || !isDiscord(request.securityOrigin) ||
            !request.videoRequested || picker || live) return denyCapture(callback);

        const current: Picker = { frame, audioRequested: request.audioRequested, revision: 0 };
        picker = current;
        let streams: Streams | undefined;
        try {
            const choice: unknown = await frame.executeJavaScript("Equibop.Components.ScreenShare.openScreenSharePicker([], false)");
            if (frame.isDestroyed() || frame.detached || !isDiscord(frame.url) ||
                !choice || typeof choice !== "object" || !("id" in choice) || typeof choice.id !== "string") return;

            const shareAudio = request.audioRequested && "audio" in choice && choice.audio === true;
            const roomCast = choice.id === "roomcast:scene";
            let ownWindow = false;
            if (roomCast) {
                const room = current.preview;
                if (!room || !await room.ready || current.preview !== room) return;
                const video = room.take(shareAudio);
                if (!video) return;
                live = room;
                current.preview = undefined;
                streams = { video };
            } else if (!current.preview) {
                const source = current.sources?.find(({ id }) => id === choice.id);
                if (!source) return;
                streams = { video: source };
                if (shareAudio) ownWindow = BrowserWindow.getAllWindows().some(window => window.getMediaSourceId() === source.id);
            }
            if (streams && shareAudio) {
                // @ts-expect-error Electron supports loopbackWithoutChrome but omits it from its types.
                streams.audio = roomCast || ownWindow ? "loopback" : "loopbackWithoutChrome";
            }
        } catch (error) {
            if (error !== "Aborted") logger.error("Screen sharing could not start.");
        } finally {
            current.preview?.close();
            picker = undefined;
            if (streams) callback(streams);
            else denyCapture(callback);
        }
    });
}

if (IS_EQUIBOP && process.platform === "darwin") {
    protectCamera();
    const listeners = ipcMain.listeners(rendererEvent);
    const original = listeners[0] as ((event: IpcMainEvent, ...args: unknown[]) => void) | undefined;

    if (listeners.length !== 1 || !original) {
        logger.error("Could not find Equibop's screen picker loader.");
    } else {
        let installed = false;
        ipcMain.removeListener(rendererEvent, original);
        ipcMain.on(rendererEvent, (event: IpcMainEvent, ...args: unknown[]) => {
            original(new Proxy(event, {
                get: (target, key) => Reflect.get(target, key, target),
                set(target, key, value: unknown) {
                    if (key === "returnValue" && typeof value === "string") {
                        if ([...value.matchAll(audioControl)].length === 1) {
                            const script = patchRoomCastPicker(value.replace(audioControl, "").replace(
                                'title:"Stream With Audio"',
                                'title:"Share System Audio",description:"Includes system sound. For screens and windows, only sharing an Equibop window includes call audio."'
                            ));
                            if (script) {
                                value = script;
                                if (!installed) {
                                    installCaptureHandler();
                                    installed = true;
                                    logger.info("RoomCast picker ready. Direct Discord camera access is blocked.");
                                }
                            } else {
                                logger.error("This version of the screen picker does not support RoomCast.");
                            }
                        } else {
                            logger.error("Equibop's screen picker changed. System audio was not enabled.");
                        }
                    }
                    return Reflect.set(target, key, value, target);
                }
            }), ...args);
        });
    }
}
