// RoomCast --track: reads webcam pictures from its input and writes one line of JSON for each.
// A picture is four little-endian numbers (width, height, track hands, time in ms) and its RGBA pixels.
#include "../Windows/tracker.h"
#import <Foundation/Foundation.h>
#include <vector>

extern "C" int trackMain(void) {
    @autoreleasepool {
        std::string error,folder=[NSBundle.mainBundle pathForResource:@"Studio/tracker" ofType:nil].UTF8String?:"";
        if (!trackerOpen(std::wstring(folder.begin(),folder.end()),true,error)) return 1;
    }
    uint32_t head[4];
    std::vector<uint8_t> pixels;
    while (fread(head,sizeof head,1,stdin)==1) {
        if (!head[0] || !head[1] || head[0]>4096 || head[1]>4096) return 1;
        pixels.resize(size_t(head[0])*head[1]*4);
        if (fread(pixels.data(),pixels.size(),1,stdin)!=1) break;
        @autoreleasepool { puts(trackerRun(pixels.data(),head[0],head[1],head[3],head[2]).c_str()); }
        if (fflush(stdout)) break;
    }
    trackerClose();
    return 0;
}
