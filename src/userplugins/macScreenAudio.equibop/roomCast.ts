/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { spawn } from "child_process";
import { app, BrowserWindow, session, Streams, systemPreferences, WebFrameMain } from "electron";
import { join } from "path";
import { createInterface } from "readline";

export function isDiscord(url: string) {
    return /^https:\/\/(?:(?:canary|ptb)\.)?discord\.com(?:\/|$)/.test(url);
}

export function denyCapture(reply: (streams: Streams) => void) {
    // @ts-expect-error Electron 45 accepts null for cancellation and rejects an empty stream.
    reply(null);
}

export function protectCamera() {
    session.defaultSession.setPermissionCheckHandler((_contents, permission, origin, details) =>
        isDiscord(details.embeddingOrigin ?? origin) && (permission !== "media" || details.mediaType !== "video")
    );
    session.defaultSession.setPermissionRequestHandler((contents, permission, reply, details) => {
        if (!isDiscord(contents.getURL())) return reply(false);
        if (permission !== "media") return reply(true);
        if (!("mediaTypes" in details) || details.mediaTypes?.length !== 1 || details.mediaTypes[0] !== "audio") return reply(false);
        void systemPreferences.askForMediaAccess("microphone").then(reply, () => reply(false));
    });
}

export function prepareRoomCast(owner: WebFrameMain, onEnd: () => void) {
    const executable = join(app.getPath("home"), "Documents", "local_exports", "RoomCast", "RoomCast.app", "Contents", "MacOS", "RoomCast");
    // Only the Discord window that requested this share may appear on the desk.
    const host = BrowserWindow.getAllWindows().find(win => win.webContents.mainFrame === owner);
    const windowId = /^window:([1-9][0-9]*):[0-9]+$/.exec(host?.getMediaSourceId() ?? "")?.[1];
    const server = spawn(executable, ["--equibop"], {
        stdio: ["pipe", "pipe", "ignore"],
        env: { ...process.env, ROOMCAST_EQUIBOP_WINDOW: windowId ?? "", ROOMCAST_EQUIBOP_PID: String(process.pid) }
    });
    const lines = createInterface({ input: server.stdout });
    let controls: BrowserWindow | undefined;
    let output: BrowserWindow | undefined;
    let closed = false;
    let started = false;
    let observer: NodeJS.Timeout | undefined;
    let resolveReady: (ready: boolean) => void;
    const ready = new Promise<boolean>(resolve => resolveReady = resolve);
    let resolveEnd: () => void;
    const ended = new Promise<void>(resolve => resolveEnd = resolve);
    let origin = "";

    function close() {
        if (closed) return;
        closed = true;
        clearTimeout(timeout);
        clearInterval(observer);
        lines.close();
        server.stdin.end();
        if (!server.killed && server.exitCode === null) server.kill();
        if (controls && !controls.isDestroyed()) controls.destroy();
        if (output && !output.isDestroyed()) output.destroy();
        onEnd();
        resolveEnd();
        resolveReady(false);
    }

    async function connect(line: string) {
        const data: unknown = JSON.parse(line);
        if (closed || !data || typeof data !== "object" ||
            !("port" in data) || typeof data.port !== "number" || !Number.isInteger(data.port) || data.port < 1024 || data.port > 65535 ||
            !("ticket" in data) || typeof data.ticket !== "string" || !/^[0-9a-f-]{36}$/.test(data.ticket)) return close();
        const { ticket } = data;
        // Every shown screen holds two open streams. Chromium allows six per host.
        app.commandLine.appendSwitch("ignore-connections-limit", "127.0.0.1");
        origin = "http://127.0.0.1:" + data.port;
        const local = session.fromPartition("roomcast-" + ticket, { cache: false });
        const controlUrl = origin + "/control";
        const cleanUrl = origin + "/clean";
        local.setPermissionCheckHandler((contents, permission, url, details) =>
            permission === "media" && details.mediaType === "video" && contents === controls?.webContents &&
            contents?.getURL() === controlUrl && url === origin
        );
        local.setPermissionRequestHandler((contents, permission, reply, details) => {
            if (closed || permission !== "media" || contents !== controls?.webContents || contents.getURL() !== controlUrl ||
                !("mediaTypes" in details) || details.mediaTypes?.length !== 1 || details.mediaTypes[0] !== "video") return reply(false);
            void systemPreferences.askForMediaAccess("camera").then(allowed => reply(!closed && allowed), () => reply(false));
        });
        local.setDisplayMediaRequestHandler((_request, reply) => denyCapture(reply));
        local.webRequest.onBeforeSendHeaders((request, reply) => {
            if (closed || !request.url.startsWith(origin + "/")) return reply({ cancel: true });
            if (request.resourceType === "mainFrame") {
                const onlyPage = request.webContentsId === controls?.webContents.id ? controlUrl :
                    request.webContentsId === output?.webContents.id ? cleanUrl : "";
                if (request.url !== onlyPage) return reply({ cancel: true });
            }
            if (request.url === origin + "/desk-input" && request.webContentsId !== controls?.webContents.id) return reply({ cancel: true });
            reply({ requestHeaders: { ...request.requestHeaders, "X-RoomCast-Session": ticket } });
        });
        const prefs = {
            session: local, backgroundThrottling: false, sandbox: true, contextIsolation: true,
            nodeIntegration: false, webSecurity: true, devTools: false, disableDialogs: true
        };
        controls = new BrowserWindow({
            width: 1220, height: 850, minWidth: 550, minHeight: 465, show: false, backgroundColor: "#111317",
            title: "RoomCast private controls", webPreferences: prefs
        });
        controls.setContentProtection(true);
        output = new BrowserWindow({
            width: 1920, height: 1080, useContentSize: true, enableLargerThanScreen: true,
            show: false, frame: false, focusable: false, resizable: false, skipTaskbar: true,
            backgroundColor: "#000000", title: "RoomCast render", webPreferences: prefs
        });
        for (const win of [controls, output]) {
            win.once("closed", close);
            win.once("unresponsive", close);
            const page = win.webContents;
            page.setWindowOpenHandler(() => ({ action: "deny" }));
            page.on("will-navigate", event => event.preventDefault());
            page.on("will-redirect", event => event.preventDefault());
            page.once("render-process-gone", close);
            page.once("destroyed", close);
            page.once("did-finish-load", () => page.once("did-start-navigation", close));
        }
        await Promise.all([controls.loadURL(controlUrl), output.loadURL(cleanUrl)]);
        if (closed) return;
        const ok = await Promise.all([controls, output].map(win => win.webContents.executeJavaScript("window.roomCastReady")));
        if (closed || !ok.every(result => result === true) || output.webContents.getURL() !== cleanUrl ||
            controls.webContents.getURL() !== controlUrl) return close();
        clearTimeout(timeout);
        // Background throttling must stay off for tracking and scene delivery.
        // Only suspend drawing the private canvas while it cannot be seen.
        const preview = controls.webContents;
        const setPreview = (visible: boolean) => {
            if (!closed) void preview.executeJavaScript(`window.roomCastPreview?.(${visible})`).catch(close);
        };
        controls.on("minimize", () => setPreview(false));
        controls.on("restore", () => setPreview(true));
        controls.showInactive();
        resolveReady(true);
    }

    function take(shareAudio: boolean) {
        if (closed || started || !controls || controls.isDestroyed() || !output || output.isDestroyed() || output.webContents.getURL() !== origin + "/clean") return;
        started = true;
        const frame = output.webContents.mainFrame;
        let captured = false;
        const deadline = Date.now() + 12000;
        observer = setInterval(() => {
            if (owner.isDestroyed() || owner.detached || !output || output.isDestroyed()) return close();
            if (output.webContents.isBeingCaptured()) {
                if (!captured) void controls?.webContents.executeJavaScript(`window.roomCastSharing(${shareAudio})`).catch(close);
                captured = true;
            }
            else if (captured || Date.now() >= deadline) close();
        }, 400);
        return frame;
    }

    const timeout = setTimeout(close, 20000);
    server.once("error", close);
    server.once("exit", close);
    lines.once("line", line => void connect(line).catch(close));
    return { close, ready, take, ended };
}
