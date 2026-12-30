/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

import { extractFile } from "@electron/asar";
import { build } from "esbuild";

const sourcePath = process.argv[2] ?? fileURLToPath(new URL("../src/userplugins/macScreenAudio.equibop/native.ts", import.meta.url));
const renderer = process.argv[3]
    ? await readFile(process.argv[3], "utf8")
    : extractFile("/Applications/equibop.app/Contents/Resources/app.asar", "dist/js/renderer.js").toString();

async function load(platform = "darwin", script = renderer) {
    const ipcMain = new EventEmitter();
    const sources = [
        { id: "screen:1", name: "Screen 1" },
        { id: "window:1:0", name: "Equibop" },
        { id: "window:2:0", name: "Discord" },
        { id: "window:3:0", name: "Other app" }
    ].map(source => ({ ...source, thumbnail: { toDataURL: () => "data:image/png;base64,AA==" } }));
    let handler;
    let enumerations = 0;
    const original = event => {
        assert.equal(event.senderFrame.url, "https://discord.com");
        event.returnValue = script;
    };
    ipcMain.on("VCD_GET_RENDERER_SCRIPT", original);
    const electron = {
        BrowserWindow: { getAllWindows: () => ["window:2:0", "window:3:0"].map(id => ({ getMediaSourceId: () => id })) },
        ipcMain,
        desktopCapturer: { getSources: async () => { enumerations++; return sources; } },
        session: { defaultSession: { setDisplayMediaRequestHandler: value => { handler = value; }, setPermissionCheckHandler() {}, setPermissionRequestHandler() {} } }
    };
    const { outputFiles } = await build({
        entryPoints: [sourcePath], bundle: true, platform: "node", format: "cjs", write: false, minify: true, external: ["electron"],
        plugins: [{
            name: "room-preview",
            setup(builder) {
                builder.onResolve({ filter: /^\.\/roomCast$/ }, ({ resolveDir }) => ({ path: resolveDir, namespace: "preview" }));
                builder.onLoad({ filter: /.*/, namespace: "preview" }, ({ path }) => ({
                    resolveDir: path,
                    contents: 'export * from "./roomCast.ts"; export const prepareRoomCast = mockPreview;'
                }));
            }
        }],
        define: { IS_EQUIBOP: "true", IS_REPORTER: "false", "process.platform": JSON.stringify(platform) }
    });
    const mod = { exports: {} };
    runInNewContext(outputFiles[0].text, {
        require: name => name === "electron" ? electron : {},
        mockPreview({ preview }, close) {
            preview.close = close;
            return {
                ready: Promise.resolve(preview.ready),
                take(audio) {
                    preview.audio = audio;
                    return preview.video;
                },
                close
            };
        },
        module: mod, process: { platform }, URL, console: { error() {}, info() {} }
    });
    const event = { senderFrame: { url: "https://discord.com" }, returnValue: "" };
    ipcMain.emit("VCD_GET_RENDERER_SCRIPT", event);
    return { plugin: mod.exports, ipcMain, original, event, sources, get handler() { return handler; }, get enumerations() { return enumerations; } };
}

const mac = await load();
assert.match(mac.event.returnValue, /Share System Audio/);
assert.match(mac.event.returnValue, /roomcast:scene/);
assert.match(mac.event.returnValue, /sharing an Equibop window includes call audio/);
assert.match(mac.event.returnValue, /Call audio and sounds from Equibop are left out/);
assert.equal(typeof mac.handler, "function");
assert.throws(() => mac.ipcMain.emit("VCD_GET_RENDERER_SCRIPT", { senderFrame: { url: "https://example.com" } }));

async function capture(choice, audioRequested = true, securityOrigin = "https://discord.com", preview) {
    let result, picker, ready;
    let calls = 0;
    const frame = {
        preview,
        url: securityOrigin,
        isDestroyed: () => false,
        executeJavaScript: async script => {
            picker = script;
            assert.equal((await mac.plugin.listSources({ senderFrame: { ...frame } })).length, 0);
            if (preview) {
                ready = await mac.plugin.openRoomCast({ senderFrame: frame });
            } else if (choice && choice.id !== "roomcast:scene") {
                assert.equal((await mac.plugin.listSources({ senderFrame: frame })).length, 4);
            }
            return choice;
        }
    };
    frame.top = frame;
    await mac.handler({ securityOrigin, audioRequested, videoRequested: true, frame }, streams => { result = streams; calls++; });
    assert.equal(calls, 1);
    assert.equal(picker, new URL(securityOrigin).origin === "https://discord.com" ? "Equibop.Components.ScreenShare.openScreenSharePicker([], false)" : undefined);
    if (preview) {
        assert.equal(ready, preview.ready && !audioRequested ? "video-only" : preview.ready);
        preview.close();
    }
    return result;
}

assert.equal((await capture({ id: "screen:1", audio: true })).audio, "loopbackWithoutChrome");
assert.equal((await capture({ id: "screen:1", audio: true }, true, "https://discord.com/")).audio, "loopbackWithoutChrome");
assert.equal((await capture({ id: "window:1:0", audio: true })).audio, "loopbackWithoutChrome");
assert.equal((await capture({ id: "window:2:0", audio: true })).audio, "loopback");
assert.equal((await capture({ id: "window:3:0", audio: true })).audio, "loopback");
assert.equal((await capture({ id: "screen:1", audio: false })).audio, undefined);
assert.equal((await capture({ id: "screen:1", audio: true }, false)).audio, undefined);
assert.equal(await capture(null), null);
assert.equal(await capture({ id: "roomcast:scene", audio: true }), null);
assert.equal(await capture({ id: "unknown", audio: true }), null);
assert.equal(await capture({ id: "screen:1", audio: true }, true, "https://example.com"), null);
assert.equal(mac.enumerations, 8);

const video = Object.freeze({ name: "RoomCast clean frame" });
const scene = { id: "roomcast:scene" };
for (const [choice, requested, expected] of [
    [scene, true, undefined],
    [{ ...scene, audio: true }, true, "loopbackWithoutChrome"],
    [{ ...scene, audio: false }, true, undefined],
    [{ ...scene, audio: "true" }, true, undefined],
    [{ ...scene, audio: 1 }, true, undefined],
    [{ ...scene, audio: true }, false, undefined]
]) {
    const preview = { ready: true, video };
    const streams = await capture(choice, requested, undefined, preview);
    assert.equal(streams.video, video);
    assert.equal(streams.audio, expected);
    assert.equal(preview.audio, expected !== undefined);
}
assert.equal(await capture({ ...scene, audio: true }, true, undefined, { ready: false, video }), null);
assert.equal(await capture({ ...scene, audio: true }, true, undefined, { ready: true, video: undefined }), null);
assert.equal(mac.enumerations, 8);

const windows = await load("win32");
assert.equal(windows.event.returnValue, renderer);
assert.equal(windows.handler, undefined);
const changedPicker = await load("darwin", "different renderer");
assert.equal(changedPicker.event.returnValue, "different renderer");
assert.equal(changedPicker.handler, undefined);
console.log("MacScreenAudio checks passed for RoomCast clean video and opt-in system sound, window and display audio, cancellation, source and origin validation, and platform isolation.");
