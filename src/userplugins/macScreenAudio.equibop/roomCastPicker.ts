/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

function unique(script: string, pattern: string) {
    const matches = [...script.matchAll(new RegExp(pattern.replaceAll("\\i", "[a-zA-Z_$][\\w$]{0,11}"), "g"))];
    return matches.length === 1 ? matches[0] : null;
}

export function patchRoomCastPicker(script: string): string | null {
    const modal = unique(script, String.raw`function \i\(\{screens:(\i),modalProps:\i,submit:(\i),close:(\i),skipPicker:(\i)\}\)\{let\[(\i),(\i)\]=\(0,(\i)\.useState\)\(\4\?\1\[0\]\.id:void 0\),\[(\i),\i\]=\(0,\7\.useState\)\(\{contentHint:"motion",audio:!0,includeSources:"None"\}\);`);
    const actions = unique(script, String.raw`title:"Screen Share Picker",onClose:\i,actions:\[\{text:"Go Live",variant:"primary",disabled:!\i,onClick:\(\)=>\{(\i)=\i,\i\(\{id:\i,\.\.\.\i\}\),\i\(\)\}\},\i&&!\i\?\{text:"Back",variant:"secondary",onClick:\(\)=>\i\(void 0\)\}(?=:\{text:"Cancel",variant:"secondary",onClick:\i\}\])`);
    const body = unique(script, String.raw`(\i)\("div",\{className:\i\("modal"\)\},\i\?\1\((\i),\{source:\i\.find\(\i=>\i\.id===\i\),settings:(\i),setSettings:(\i),skipPicker:\i\}\):\1\(\i,\{screens:\i,chooseScreen:\i\}\)\)`);
    const thumbnail = unique(script, String.raw`function (\i)\(\{source:(\i),settings:\i,setSettings:\i,skipPicker:(\i)\}\)\{let \i=\i\(\),\i=\i\.store\.screenshareQuality,\[\i\]=\(0,\i\.useAwaiter\)\(\(\)=>\3\?Promise\.resolve\(\2\.url\):VesktopNative\.capturer\.getLargeThumbnail\(\2\.id\)`);
    const preview = unique(script, String.raw`((\i)\((\i)\.Heading,\{tag:"h4",className:\3\.Margins\.bottom8\},"What you're streaming"\)),(\2\(\3\.Card,\{className:\i\("card","preview"\)\},\2\("img",\{src:\i,alt:"",className:\i\(\i\?"preview-img-linux":"preview-img"\)\}\),\2\(\3\.Paragraph,null,\i\.name\)\))`);
    const audio = unique(script, String.raw`(\i)\((\i)\.FormSwitch,\{title:"Share System Audio",description:`);
    const capture = unique(script, String.raw`(\i)=(\i)\.getVideoTracks\(\)\[0\];(\i)\?\.contentHint&&\(\1\.contentHint=\3\.contentHint\);`);
    if (!modal || !actions || !body || !thumbnail || !preview || !audio || !capture || script.includes("roomcast:scene")) return null;

    if (preview.index <= thumbnail.index || preview.index - thumbnail.index > 500
        || audio.index <= preview.index || audio.index - preview.index > 1600
        || actions.index <= modal.index || actions.index - modal.index > 380
        || body.index <= actions.index || body.index - actions.index > 330) return null;

    const [, screens, submit, close, skip, selected, select, common, settings] = modal;
    const [, heading, jsx, components, card] = preview;
    const [, current] = actions;
    const [, video, stream, capturedSettings] = capture;
    const goLive = `${current}=${settings},${submit}({id:${selected},...${settings}}),${close}()`;
    if (capturedSettings !== current || body[1] !== jsx || body[2] !== thumbnail[1] || body[3] !== settings || audio[1] !== jsx || audio[2] !== components
        || !actions[0].includes(goLive) || !actions[0].endsWith(`=>${select}(void 0)}`)
        || !body[0].includes(`},${selected}?`) || !body[0].includes(`skipPicker:${skip}}`)) return null;

    const controls = `
const rcEnabled = !${skip} && ${screens}.length === 0;
const [rcSettings, rcSetSettings] = ${common}.useState({ ...${settings}, contentHint: "detail", audio: false });
const [rcPage, rcShow] = ${common}.useState({ tab: "room", sources: [] });
const rc = ${common}.useRef({ revision: 0 }).current;
${common}.useEffect(() => () => { rc.revision++; }, []);
const rcRoom = rcEnabled && rcPage.tab === "room";
const rcSelect = async (tab, back = false) => {
    if (tab === rc.pending || (!back && tab === rcPage.tab && ${selected})) return;
    const revision = ++rc.revision;
    rc.pending = tab;
    ${select}(void 0);
    rcShow({ tab, loading: true, sources: [] });
    try {
        const native = VencordNative.pluginHelpers.MacScreenAudio;
        if (rc.opened) {
            rc.opened = false;
            rc.closing = native.closeRoomCast();
        }
        if (rc.closing) await rc.closing;
        if (revision !== rc.revision) return;
        if (back) {
            rcShow({ tab, sources: [] });
        } else if (tab === "room") {
            rc.opened = true;
            const ready = await native.openRoomCast();
            if (revision !== rc.revision) return;
            const opened = ready === true || ready === "video-only";
            if (opened) {
                ${select}("roomcast:scene");
                const ended = () => {
                    if (revision !== rc.revision) return;
                    rc.opened = false;
                    ${select}(void 0);
                    rcShow({ tab, ended: true, sources: [] });
                };
                rc.closed = native.waitForRoomCastClose();
                rc.closed.then(ended, ended);
            }
            rcShow({ tab, failed: !opened, canShareAudio: ready === true, sources: [] });
        } else {
            const sources = await native.listSources();
            if (revision === rc.revision) rcShow({ tab, sources });
        }
    } catch {
        if (revision === rc.revision) rcShow({ tab, failed: true, sources: [] });
    } finally {
        if (revision === rc.revision) rc.pending = rc.closing = null;
    }
};
const rcTabs = rcEnabled ? ${jsx}(${common}.TabBar, {
    type: "top", look: "brand", className: "vc-settings-tab-bar",
    selectedItem: rcPage.tab, onItemSelect: tab => rcSelect(tab)
},
    ${jsx}(${common}.TabBar.Item, { id: "room", className: "vc-settings-tab-bar-item" }, "RoomCast"),
    ${jsx}(${common}.TabBar.Item, { id: "screens", className: "vc-settings-tab-bar-item" }, "Screens & windows")
) : null;
const rcCard = rcRoom ? ${jsx}(${components}.Card, { defaultPadding: true, className: ${components}.Margins.bottom16 },
    ${jsx}(${components}.Flex, { flexDirection: "column", gap: 10 },
        ${jsx}(${components}.Flex, { alignItems: "center", gap: 8 },
            ${jsx}(${components}.ShieldIcon, { width: 20, height: 20 }),
            ${jsx}(${components}.Heading, { tag: "h4", role: "status" }, ${selected} ? "Your avatar is ready" : "Share your 3D room")
        ),
        ${jsx}(${components}.Paragraph, null, "Your tracking camera and RoomCast controls stay private. Viewers can see displays you show in Desk setup."),
        !${selected} ? null : rcPage.canShareAudio ? ${jsx}(${components}.FormSwitch, {
            title: "Share System Audio",
            description: "Includes Discord voices and sounds from other apps, even when hidden. People in the call may hear themselves.",
            value: rcPage.audio === true,
            onChange: value => rcShow(page => ({ ...page, audio: value === true })),
            hideBorder: true
        }) : ${jsx}(${components}.Paragraph, { role: "status" }, "System audio is unavailable for this share."),
        rcPage.ended ? ${jsx}(${components}.Paragraph, { role: "status" }, "Preview closed. Open RoomCast again to share.") : null,
        rcPage.failed ? ${jsx}(${components}.Paragraph, { role: "alert", color: "text-danger" }, "RoomCast could not open. Try again.") : null,
        ${selected} ? null : ${jsx}(${components}.Button, { disabled: rcPage.loading, onClick: () => rcSelect("room") },
            rcPage.loading ? "Opening RoomCast…" : "Open RoomCast")
    )
) : null;
if (rcEnabled) ${screens} = rcRoom ? [{ id: "roomcast:scene", url: "" }] : rcPage.sources;
const rcEmpty = rcEnabled && !rcRoom && !${screens}.length ? ${jsx}(${components}.Paragraph, { role: "status" },
    rcPage.loading ? "Loading screens and windows…" : "No screens or windows available. Check screen recording access and try again."
) : null;
`;

    const start = `
if (!${selected} || rc.pending) return;
${current} = rcRoom ? { ...rcSettings, audio: rcPage.canShareAudio && rcPage.audio === true } : ${settings};
${submit}({ id: ${selected}, ...${current} });
if (rcRoom && ${current}.audio) ${current}.roomCastClosed = rc.closed;
${close}();
`;
    const stopSound = `
if (${current}?.roomCastClosed) {
    const audio = ${stream}.getAudioTracks();
    const silence = () => audio.forEach(track => track.stop());
    const stop = ${video}.stop.bind(${video});
    ${video}.stop = () => { silence(); stop(); };
    ${video}.addEventListener("ended", silence, { once: true });
    ${current}.roomCastClosed.then(silence, silence);
}
`;
    return script
        .replace(capture[0], () => capture[0] + stopSound)
        .replace(modal[0], () => modal[0] + controls)
        .replace(actions[0], () => actions[0]
            .replace(goLive, () => start)
            .replace(`=>${select}(void 0)`, () => `=>rcRoom?rcSelect("room",true):${select}(void 0)`))
        .replace(body[0], () => body[0]
            .replace(`},${selected}?`, () => `},rcTabs,rcEmpty??(!${selected}&&rcRoom?rcCard:${selected}?`)
            .replace(`settings:${settings},setSettings:${body[4]}`, () => `settings:rcRoom?rcSettings:${settings},setSettings:rcRoom?rcSetSettings:${body[4]}`)
            .replace(`skipPicker:${skip}}`, () => `skipPicker:rcRoom||${skip},roomCast:rcCard}`) + ")")
        .replace(preview[0], () => `arguments[0].roomCast??${heading},arguments[0].roomCast?null:${card}`)
        .replace(audio[0], () => "!arguments[0].roomCast&&" + audio[0]);
}
