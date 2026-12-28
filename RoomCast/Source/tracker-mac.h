// Lets ../Windows/tracker.cpp and tracker-gpu.cpp build on the Mac. There is no libmediapipe here:
// without the graphics chip they report an error and the page uses its own tracker.
#pragma once
#include <cstdio>
#include <cstring>
#include <string>
#include <strings.h>
using HMODULE=void *;
inline HMODULE LoadLibraryW(const wchar_t *) { return nullptr; }
inline void *GetProcAddress(HMODULE,const char *) { return nullptr; }
inline void FreeLibrary(HMODULE) {}
// The paths are UTF-8 with one byte in each character.
inline FILE *_wfopen(const wchar_t *path,const wchar_t *) {
    std::string bytes;
    for (;*path;path++) bytes+=*path=='\\'?'/':char(*path);
    return fopen(bytes.c_str(),"rb");
}
