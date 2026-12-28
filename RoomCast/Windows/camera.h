// Shared memory between RoomCast.exe and the RoomCastCamera.dll inside each app that watches the camera.
// Change the number when the layout changes. An app can keep an old DLL loaded for days.
#pragma once
#include <windows.h>
#include <cstdint>
#define SHARED(name) L"RoomCast Camera 3/" name
// Frames: the mapping below. Next0 and Next1: set in turn, one per picture.
// Live: a mutex RoomCast holds while it sends, so a crash releases it.
// Watching: exists while any app streams. Arrived: tells RoomCast that one started.
struct Frames {
    static const int Width=1920,Height=1080,Size=Width*Height*3/2,Slots=3;
    volatile LONG64 count; // The newest picture is in slot count%Slots.
    uint8_t padding[56];
    uint8_t picture[Slots][Size]; // I420, BT.709 limited range
};
