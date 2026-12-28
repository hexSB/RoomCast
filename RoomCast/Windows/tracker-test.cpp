// Feeds raw RGBA frames to the tracker. tracker-test.mjs compares the output with the browser's.
// x86_64-w64-mingw32-g++ -std=c++17 -O2 -DUNICODE -municode -isystem <DirectML include folder> -static tracker-test.cpp tracker{,-gpu,-net}.cpp -lpsapi -lwinmm -o tracker-test.exe
// tracker-test.exe <folder> <frames.rgba> <width> <height> <out.jsonl> <fps, 0 for flat out> [loops] [gpu]
#include "tracker.h"
#include <windows.h>
#include <psapi.h>
#include <algorithm>
#include <cstdio>
#include <vector>

static double cpuMs() {
    FILETIME made,ended,kernel,user;
    GetProcessTimes(GetCurrentProcess(),&made,&ended,&kernel,&user);
    auto ms=[](FILETIME t){ return ((uint64_t(t.dwHighDateTime)<<32)|t.dwLowDateTime)/1e4; };
    return ms(kernel)+ms(user);
}

static double now() {
    LARGE_INTEGER t,f;
    QueryPerformanceCounter(&t);
    QueryPerformanceFrequency(&f);
    return 1000.*t.QuadPart/f.QuadPart;
}

int wmain(int argc,wchar_t **argv) {
    if (argc<7) return 2;
    int width=_wtoi(argv[3]),height=_wtoi(argv[4]),fps=_wtoi(argv[6]),loops=argc>7?_wtoi(argv[7]):1;
    std::string error;
    double begin=now();
    if (!trackerOpen(argv[1],argc>8 && !wcscmp(argv[8],L"gpu"),error)) return fprintf(stderr,"%s\n",error.c_str()),1;
    double opened=now()-begin;
    FILE *in=_wfopen(argv[2],L"rb"),*out=_wfopen(argv[5],L"wb");
    if (!in || !out) return 2;
    std::vector<std::vector<uint8_t>> frames;
    for (std::vector<uint8_t> frame(width*height*4);fread(frame.data(),1,frame.size(),in)==frame.size();) frames.push_back(frame);
    timeBeginPeriod(1);
    int count=0;
    double slowest=0,wall=0,cpu=0,first=0;
    double next=now();
    for (int loop=0;loop<loops;loop++) for (auto &frame:frames) {
        double start=now();
        std::string line=trackerRun(frame.data(),width,height,count*33+1,true)+"\n";
        double took=now()-start;
        if (!count++) first=took,cpu=cpuMs(),next=now();
        else wall+=took,slowest=std::max(slowest,took);
        if (!loop) fwrite(line.data(),1,line.size(),out);
        next+=fps?1000./fps:0;
        if (fps && next>now()) Sleep(DWORD(next-now()));
    }
    cpu=cpuMs()-cpu;
    fclose(out);
    PROCESS_MEMORY_COUNTERS_EX memory{};
    GetProcessMemoryInfo(GetCurrentProcess(),reinterpret_cast<PROCESS_MEMORY_COUNTERS *>(&memory),sizeof memory);
    printf("{\"frames\":%d,\"openMs\":%.0f,\"firstMs\":%.0f,\"wallMs\":%.2f,\"slowestMs\":%.2f,\"cpuMs\":%.2f,\"privateMiB\":%.0f}\n",count,opened,first,
        wall/(count-1),slowest,cpu/(count-1),(memory.PrivateUsage-double(frames.size())*width*height*4)/(1<<20));
    trackerClose();
    return 0;
}
