/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

import { build, transform } from "esbuild";
import puppeteer from "puppeteer-core";

const [, , rendererPath, reactModules, screenshots] = process.argv;
assert(rendererPath && reactModules, "Pass the extracted renderer.js path and an isolated node_modules directory containing React and ReactDOM. An optional third argument saves preview PNGs in that directory.");
const root = fileURLToPath(new URL("../", import.meta.url));
const source = await readFile(join(root, "src/userplugins/macScreenAudio.equibop/roomCastPicker.ts"), "utf8");
const { code } = await transform(source, { loader: "ts", format: "cjs", minify: true });
const context = { module: { exports: {} } };
runInNewContext(code, context);
const { patchRoomCastPicker } = context.module.exports;
const original = await readFile(rendererPath, "utf8");
const audio = original.replace(/\b[\w$]+&&(?=[\w$]+\([\w$]+\.FormSwitch,\{title:"Stream With Audio")/g, "")
    .replace('title:"Stream With Audio"', 'title:"Share System Audio",description:"System audio"');
const patched = patchRoomCastPicker(audio);
assert(patched);
for (const changed of [original, audio + audio, patched, ...["Go Live", "Back", "Cancel", "getLargeThumbnail", "What you're streaming", "Share System Audio"].map(key => audio.replaceAll(key, key + "!"))])
    assert.equal(patchRoomCastPicker(changed), null);

const exported = patched.match(/var ([\w$]+)=\{\};[\w$]+\(\1,\{cleanupScreenShareSubscriptions:/)[1];
const initializer = patched.match(/([\w$]+)=[\w$]+\(\(\)=>\{"use strict";.{0,300}?"vcd-screen-picker-"/)[1];
const end = patched.indexOf("})});function ", patched.indexOf('"vcd-screen-picker-"'));
assert(end > 0);
const picker = patched.slice(0, end + 5) + `${initializer}();return ${exported};})();`;
const { outputFiles } = await build({
    stdin: {
        resolveDir: root,
        loader: "jsx",
        contents: `
import React from "react";
import { createRoot } from "react-dom/client";
import { Button } from "./src/components/Button";
import { Card } from "./src/components/Card";
import { Flex } from "./src/components/Flex";
import { FormSwitch } from "./src/components/FormSwitch";
import { Heading } from "./src/components/Heading";
import { ShieldIcon } from "./src/components/Icons";
import { Paragraph } from "./src/components/Paragraph";
import { Span } from "./src/components/Span";
import { Margins, generateMarginCss } from "./src/components/margins";
import { generateTextCss } from "./src/components/Text";
import { classNameFactory } from "@utils/css";
const root = createRoot(document.body.appendChild(document.createElement("main")));
const tabs = React.createContext(null);
const TabBar = props => <tabs.Provider value={props}><nav className={props.className}>{props.children}</nav></tabs.Provider>;
TabBar.Item = ({ id, children, className }) => {
    const tab = React.useContext(tabs);
    return <Button role="tab" className={className} aria-selected={tab.selectedItem === id} onClick={() => tab.onItemSelect(id)}>{children}</Button>;
};
const Modal = ({ actions, children, title }) => <section role="dialog">
    <Heading tag="h2">{title}</Heading>
    {children}
    <footer>{actions.map(({ text, ...props }) => <Button key={text} {...props}>{text}</Button>)}</footer>
</section>;
const test = globalThis.test = { css: generateMarginCss() + generateTextCss(), calls: [], open: [], list: [], close: [] };
const native = Object.fromEntries([["openRoomCast","open"],["listSources","list"],["closeRoomCast","close"]].map(([name,key]) =>
    [name, () => new Promise(resolve => { test.calls.push(key); test[key].push(resolve); })]));
native.waitForRoomCastClose = () => new Promise(resolve => { test.endPreview = resolve; });
const VencordNative = { pluginHelpers: { MacScreenAudio: native } };
const VesktopNative = {
    settings: { get: () => ({}) },
    app: { getPlatformSpoofInfo: () => ({originalPlatform:"macOS"}) },
    capturer: { getLargeThumbnail: async id => { test.calls.push("thumbnail " + id); return test.sources[0].url; } }
};
const Vencord = {
    Components: { Card, Button, Heading, Flex, Paragraph, ShieldIcon, Span, Margins, FormSwitch },
    Api: { Styles: { classNameFactory } },
    Util: { Logger: class {}, useAwaiter(fn, {deps, fallbackValue}) {
        React.useEffect(() => { fn(); }, deps);
        return [fallbackValue];
    }},
    Webpack: { Common: { ...React, React, TabBar, Modal, openModal(render, callbacks) {
        test.escape = callbacks.onCloseRequest;
        root.render(render({ onClose: () => { root.render(null); callbacks.onCloseCallback(); } }));
    }, closeModal: () => root.render(null) } }
};
test.storage = { EquibopState: JSON.stringify({ screenshareQuality: { resolution: "1080", frameRate: "60" } }) };
const vendor = (window => { ${picker} return Equibop; })({ localStorage: {
    getItem: key => test.storage[key] ?? null,
    setItem: (key, value) => { test.storage[key] = value; }
} });
test.sources = [{id:"window:1:0", name:"Synthetic window", url:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="}];
test.start = (supplied, skip) => {
    test.result = null;
    vendor.openScreenSharePicker(supplied ? test.sources : [], skip).then(value => {
        test.settings = vendor.currentSettings;
        test.result = value;
    }, error => test.result = error);
};`
    },
    bundle: true,
    nodePaths: [resolve(reactModules)],
    alias: { "@webpack/common": "react" },
    define: { "process.env.NODE_ENV": '"production"' },
    jsx: "automatic",
    outdir: "unused",
    write: false,
    plugins: [{
        name: "offline-equicord",
        setup(builder) {
            builder.onResolve({ filter: /^@utils\/(misc|discord)$/ }, args => ({ path: args.path, namespace: "ui" }));
            builder.onLoad({ filter: /.*/, namespace: "ui" }, () => ({ contents: 'export const classes=(...values)=>values.filter(Boolean).join(" "), getIntlMessage=()=>"";' }));
        }
    }]
});

const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true, args: ["--disable-background-networking"]
});
try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setOfflineMode(true);
    await page.setViewport({ width: 690, height: 780, deviceScaleFactor: 2 });
    page.setDefaultTimeout(3000);
    await page.addScriptTag({ content: outputFiles.find(f => f.path.endsWith(".js")).text });
    const css = await readFile(join(dirname(rendererPath), "renderer-components_screenSharePicker.css"), "utf8");
    const tabs = await readFile(join(root, "src/components/settings/tabs/styles.css"), "utf8");
    await page.addStyleTag({ content: [outputFiles.find(f => f.path.endsWith(".css")).text, css, tabs.split(".vc-settings-discordinvite")[0], await page.evaluate(() => test.css), `
        body {margin:0;background:#141419;color:#f1f1f5;font:15px -apple-system,BlinkMacSystemFont,sans-serif;--font-primary:inherit;--background-secondary:#292930;--card-background-default:#292930;--text-default:#ededf2;--brand-500:#5865f2;--primary-800:#404047;--border-subtle:#424249;--control-primary-background-default:#5865f2;--control-primary-border-default:transparent;--control-secondary-border-default:transparent;--control-primary-text-default:#fff;--control-secondary-text-default:#f5f5fb;--control-secondary-background-default:#37373e;--radius-sm:8px}
        main {padding:22px} main::before {display:block;content:"RoomCast picker  ·  Offline test with simulated Discord controls";font-size:13px;color:#b4b4c0;margin-bottom:12px}
        section[role=dialog] {background:#202026;border:1px solid #393941;border-radius:16px;padding:22px}
        nav, footer {display:flex} footer{justify-content:end;gap:10px;padding-top:12px;border-top:1px solid var(--border-subtle)}
        nav [role=tab]{background:none;border:0;border-radius:0;padding:0 0 10px 0;min-height:26px;min-width:0;font-weight:600;color:#adadb7}
        nav [aria-selected=true]{color:white;border-bottom:3px solid var(--brand-500)}
        .vcd-screen-picker-option-radio{padding:.3em .2em;font-size:13px}
        .vc-form-switch {--text-strong:#fff;--text-subtle:#c0c0cb;--radius-lg:14px;--switch-background-default:#62626c;--switch-background-selected-default:var(--brand-500);--switch-background-hover:var(--switch-background-default);--switch-background-selected-hover:var(--brand-500);--switch-thumb-background-default:#fff;--switch-thumb-background-selected-default:#fff;--switch-border-default:transparent;--switch-border-selected-default:transparent;--switch-border-hover:transparent;--switch-border-selected-hover:transparent}
        .vc-switch-indicator, .vc-switch-thumb {transition:none}
    `].join("\n") });
    const show = (supplied = false, skip = false) => page.evaluate((a, b) => test.start(a, b), supplied, skip);
    const click = label => page.evaluate(text => Array.from(document.getElementsByTagName("button")).find(el => el.textContent === text).click(), label);
    const see = text => page.waitForFunction(value => document.body.innerText.includes(value), {}, text);
    const finish = (key, result) => page.evaluate((k, value) => test[k].shift()(k === "list" ? test.sources : value), key, result);
    const calls = () => page.evaluate(() => test.calls);
    const checkLive = async enabled => assert.equal(await page.evaluate(() => Array.from(document.getElementsByTagName("button")).find(el => el.textContent === "Go Live").disabled), !enabled);
    const checkAudio = async value => assert.deepEqual(await page.$$eval("input[type=checkbox]", inputs => inputs.map(input => input.checked)), value == null ? [] : [value]);
    const checkPreferences = async hint => {
        const selected = await page.$$eval("label[data-checked=true]", labels => labels.map(label => label.textContent));
        assert.deepEqual(selected, ["1080", "60", hint === "detail" ? "Prefer Clarity" : "Prefer Smoothness"]);
    };
    const enableAudio = async () => {
        await checkAudio(false);
        await page.click("input[role=switch]");
        await checkAudio(true);
    };
    const shot = async name => {
        if (screenshots) await (await page.$("main")).screenshot({ path: join(screenshots, "picker-fixture-" + name + ".png") });
    };
    const result = async () => {
        await page.waitForFunction(() => test.result !== null && !document.getElementsByTagName("button").length);
        const submitted = await page.evaluate(() => test.result);
        if (submitted.id) assert.equal(await page.evaluate(() => test.settings.contentHint), submitted.contentHint);
        return submitted;
    };

    await show();
    await see("Open RoomCast");
    await see("Viewers can see displays you show in Desk setup.");
    await checkLive(false);
    await checkAudio(null);
    assert.deepEqual(await calls(), []);
    await shot("initial");
    await click("Open RoomCast");
    await see("Opening RoomCast");
    await click("RoomCast");
    await checkLive(false);
    await checkAudio(null);
    assert.deepEqual(await calls(), ["open"]);
    await finish("open", true);
    await see("Your avatar is ready");
    await checkLive(true);
    await see("Share System Audio");
    await see("Includes Discord voices and sounds from other apps, even when hidden. People in the call may hear themselves.");
    await checkAudio(false);
    assert.equal(await page.$("img"), null);
    await checkPreferences("detail");
    await shot("ready");
    await click("Go Live");
    assert.deepEqual(await result(), { id: "roomcast:scene", audio: false, includeSources: "None", contentHint: "detail" });
    assert.equal(await page.evaluate(() => test.settings.audio), false);
    assert.deepEqual(await calls(), ["open"]);

    await show();
    await see("Open RoomCast");
    await click("RoomCast");
    await click("Screens & windows");
    assert.deepEqual(await calls(), ["open", "open", "close"]);
    await finish("open", true);
    await finish("close");
    await finish("list");
    await see("Synthetic window");
    await checkLive(false);
    await checkAudio(null);
    await page.click("label:has(input[name=screen])");
    await see("Share System Audio");
    await checkAudio(true);
    await checkPreferences("motion");
    await click("Back");
    await see("Synthetic window");
    await checkAudio(null);
    await page.click("label:has(input[name=screen])");
    await see("Share System Audio");
    await checkAudio(true);
    await page.click("input[type=checkbox]");
    await checkAudio(false);
    await checkPreferences("motion");
    await click("Go Live");
    assert.deepEqual(await result(), { id: "window:1:0", audio: false, contentHint: "motion", includeSources: "None" });

    await show();
    await see("Open RoomCast");
    await click("Screens & windows");
    await click("RoomCast");
    await finish("list");
    await finish("open", false);
    await see("RoomCast could not open");
    await checkLive(false);
    await checkAudio(null);
    assert.equal(await page.$("img"), null);
    await click("Open RoomCast");
    await finish("close");
    await finish("open", true);
    await see("Your avatar is ready");
    await enableAudio();
    await checkPreferences("detail");
    await page.click("label:has(input[value=motion])");
    await click("Back");
    await finish("close");
    await see("Open RoomCast");
    await checkAudio(null);
    await click("Open RoomCast");
    await finish("open", true);
    await see("Your avatar is ready");
    await enableAudio();
    await checkPreferences("motion");
    await page.click("label:has(input[value=detail])");
    await checkPreferences("detail");
    await click("Screens & windows");
    await finish("close");
    await finish("list");
    await see("Synthetic window");
    await checkAudio(null);
    await page.click("label:has(input[name=screen])");
    await see("Share System Audio");
    await checkPreferences("motion");
    await page.click("label:has(input[value=detail])");
    await checkPreferences("detail");
    await click("RoomCast");
    await finish("open", true);
    await see("Your avatar is ready");
    await checkAudio(false);
    await checkPreferences("detail");
    await page.click("label:has(input[value=motion])");
    await checkPreferences("motion");
    await click("Screens & windows");
    await finish("close");
    await finish("list");
    await see("Synthetic window");
    await page.click("label:has(input[name=screen])");
    await see("Share System Audio");
    await checkPreferences("detail");
    await click("RoomCast");
    await finish("open", true);
    await see("Your avatar is ready");
    await checkPreferences("motion");
    await click("Back");
    await finish("close");
    await see("Open RoomCast");
    await click("Cancel");
    assert.equal(await result(), "Aborted");

    await show();
    await see("Open RoomCast");
    await click("Open RoomCast");
    await page.evaluate(() => test.escape());
    assert.equal(await result(), "Aborted");
    await finish("open", true);
    await show();
    await see("Open RoomCast");
    await click("Open RoomCast");
    await finish("open", true);
    await see("Your avatar is ready");
    await click("Screens & windows");
    await see("Loading screens and windows");
    await checkLive(false);
    await checkAudio(null);
    await click("Cancel");
    assert.equal(await result(), "Aborted");
    const beforeClose = await calls();
    await finish("close");
    assert.deepEqual(await calls(), beforeClose);

    await show();
    await see("Open RoomCast");
    await click("RoomCast");
    await click("Screens & windows");
    await click("RoomCast");
    await finish("open", true);
    await checkLive(false);
    await finish("close");
    await finish("open", true);
    await see("Your avatar is ready");
    assert.deepEqual((await calls()).slice(-3), ["open", "close", "open"]);
    await enableAudio();
    await checkPreferences("detail");
    await shot("audio");
    await click("Go Live");
    const live = await result();
    assert.deepEqual(live, { id: "roomcast:scene", audio: true, contentHint: "detail", includeSources: "None" });
    if (screenshots) await writeFile(join(screenshots, "picker-selected.json"), JSON.stringify(live));
    assert.equal(await page.evaluate(() => test.settings.audio), true);

    await show();
    await see("Open RoomCast");
    await click("Open RoomCast");
    await finish("open", true);
    await see("Your avatar is ready");
    await enableAudio();
    await page.evaluate(() => test.endPreview());
    await see("Preview closed");
    await checkLive(false);
    await checkAudio(null);
    await click("Open RoomCast");
    await finish("open", true);
    await see("Your avatar is ready");
    await checkPreferences("detail");
    await page.click("label:has(input[value=motion])");
    await enableAudio();
    await page.click("input[role=switch]");
    await checkAudio(false);
    await checkPreferences("motion");
    await click("Go Live");
    assert.deepEqual(await result(), { id: "roomcast:scene", audio: false, contentHint: "motion", includeSources: "None" });

    await show();
    await see("Open RoomCast");
    await click("Open RoomCast");
    await finish("open", "video-only");
    await see("Your avatar is ready");
    await see("System audio is unavailable for this share.");
    await checkAudio(null);
    await checkLive(true);
    await checkPreferences("detail");
    await click("Go Live");
    assert.deepEqual(await result(), { id: "roomcast:scene", audio: false, contentHint: "detail", includeSources: "None" });
    assert.equal(await page.evaluate(() => test.settings.audio), false);

    for (const skip of [false, true]) {
        await show(true, skip);
        await see("Synthetic window");
        if (!skip) await page.click("label:has(input[name=screen])");
        await see("Share System Audio");
        await checkAudio(true);
        await checkPreferences("motion");
        assert.equal(await page.$("[role=tab]"), null);
        await click("Go Live");
        assert.deepEqual(await result(), { id: "window:1:0", audio: true, contentHint: "motion", includeSources: "None" });
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => JSON.parse(test.storage.EquibopState).screenshareQuality), { resolution: "1080", frameRate: "60" });
    assert.deepEqual((await calls()).filter(c => c.startsWith("thumbnail")), Array(5).fill("thumbnail window:1:0"));
    console.log("RoomCast picker passed on the extracted renderer with offline APIs and synthetic sources.");
} finally {
    await browser.close();
}
