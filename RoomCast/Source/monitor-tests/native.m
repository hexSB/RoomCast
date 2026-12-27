// No monitorMain or live acquisition code is compiled into this test.
// Fixtures use only synthetic app identities, pixel buffers, and anonymous pipes.
#define ROOMCAST_MONITOR_SYNTHETIC 1
#import "../monitor.m"
#include <assert.h>
#include <stdio.h>

@interface TestApp : NSObject
@property (copy) NSString *bundleIdentifier;
@property (copy) NSString *applicationName;
@property pid_t processID;
@property pid_t processIdentifier;
@property NSApplicationActivationPolicy activationPolicy;
@property (getter=isTerminated) BOOL terminated;
@end
@implementation TestApp
@end

@interface TestWindow : NSObject
@property CGWindowID windowID;
@property (copy) NSString *title;
@property (strong) id owningApplication;
@end
@implementation TestWindow
@end

static id app(pid_t pid,NSString *bundle,NSString *name) {
    TestApp *a=[TestApp new];
    a.processID=pid; a.processIdentifier=pid; a.bundleIdentifier=bundle; a.applicationName=name;
    return a;
}

static id win(id owner, NSString *title) {
    TestWindow *window=[TestWindow new];
    window.title=title; window.owningApplication=owner;
    return window;
}

static void testIDs(void) {
    const char *bad[]={NULL,"","+15","0","-20","01","123a","1 ","1.0"," 1","4294967296","999999999999999999999999999"};
    for (size_t i=0;i<sizeof(bad)/sizeof(*bad);++i) assert(!displayNumber(bad[i]));
    assert(displayNumber("42")==42 && displayNumber("4294967295")==UINT32_MAX);
    assert(!screenEntry(0,@"Fake",CGSizeMake(300,200),1,NO));
    NSDictionary *d=screenEntry(17,@"Blue\nDisplay",CGSizeMake(1920,1080),2,YES);
    assert([d[@"id"] isEqual:@"17"] && [d[@"width"] isEqual:@1920] && [d[@"height"] isEqual:@1080] && d.count==5);
    assert([d[@"builtIn"] isEqual:@YES]);
    assert([screenEntry(12,@"External",CGSizeMake(1280,720),1,NO)[@"builtIn"] isEqual:@NO]);
    assert([d[@"name"] isEqual:@"2 · Blue Display"]);
    assert([NSJSONSerialization isValidJSONObject:@[d]]);
    assert(CGSizeEqualToSize(fitVideo(CGSizeMake(1920,1080)),CGSizeMake(1440,810)));
    assert(CGSizeEqualToSize(fitVideo(CGSizeMake(2560,1600)),CGSizeMake(1440,900)));
    assert(CGSizeEqualToSize(fitVideo(CGSizeMake(1080,1920)),CGSizeMake(506,900)));
    assert(CGSizeEqualToSize(fitVideo(CGSizeMake(800,600)),CGSizeMake(800,600)));
    assert(CGSizeEqualToSize(fitVideo(CGSizeMake(NAN,600)),CGSizeZero));
}

static void testPolicy(void) {
    id host=app(1,RCEquibop,@"Equibop");
    id studio=app(2,@"com.google.Chrome",@"Google Chrome");
    id browser=app(3,@"com.google.Chrome",@"Google Chrome");
    id finder=app(4,@"com.apple.finder",@"Finder");
    id safari=app(5,@"com.apple.Safari",@"Safari");
    id untrusted=app(6,@"com.apple.Safari",@"Safari");
    id unnamed=app(7,nil,@"Unknown");
    TestApp *mirror=app(3,@"com.google.Chrome",@"Google Chrome");
    assert(sameApplication(browser,(id)mirror));
    mirror.activationPolicy=NSApplicationActivationPolicyAccessory;
    assert(!sameApplication(browser,(id)mirror));
    mirror.activationPolicy=NSApplicationActivationPolicyRegular;
    mirror.processIdentifier=22; assert(!sameApplication(browser,(id)mirror));
    mirror.processIdentifier=3; mirror.terminated=YES;
    assert(!sameApplication(browser,(id)mirror));
    mirror.terminated=NO; mirror.bundleIdentifier=@"org.unknown.test";
    assert(!sameApplication(browser,(id)mirror));
    assert(!sameApplication(browser,nil));
    RCMatchesRunningProcess ok=^BOOL(SCRunningApplication *a){ return a.processID!=6; };
    TestWindow *chat=win(host,@"Equibop"), *controls=win(host,@"RoomCast • Private controls");
    TestWindow *render=win(host,@"RoomCast");
    chat.windowID=40; controls.windowID=41; render.windowID=42;
    NSArray *sharedProcess=@[controls,render,chat];
    assert([hostWindows(sharedProcess,1,40,ok) isEqual:@[chat]]);
    assert(!hostWindows(sharedProcess,1,41,ok).count);
    assert(!hostWindows(sharedProcess,1,42,ok).count);
    assert(!hostWindows(sharedProcess,1,0,ok).count);
    assert(!hostWindows(sharedProcess,2,40,ok).count);
    chat.owningApplication=browser;
    assert(!hostWindows(sharedProcess,3,40,ok).count);
    chat.owningApplication=app(6,RCEquibop,@"Equibop");
    assert(!hostWindows(sharedProcess,6,40,ok).count);
    NSArray *candidates=@[host,studio,browser,finder,safari,untrusted,unnamed,
                          app(8,@"org.equicord.equibop.helper",@"GPU Helper"),
                          app(9,@"local.roomcast.studio",@"RoomCast"),
                          app(10,@"com.apple.FaceTime",@"FaceTime"),
                          app(11,@"com.apple.PhotoBooth",@"Photo Booth"),
                          app(12,@"com.apple.QuickTimePlayerX",@"QuickTime Player"),
                          app(13,@"us.zoom.xos",@"Zoom Workplace"),
                          app(14,@"com.microsoft.teams2",@"Teams"),
                          app(15,@"com.obsproject.obs-studio",@"OBS"),
                          app(16,@"com.apple.controlcenter",@"Control Center"),
                          app(17,@"com.other.test",@"Webcam Feed"),
                          app(18,@"com.apple.screensaver",@"Screen Saver"),
                          app(19,@"com.other.test",@"Equibop Helper")];
    NSArray *windows=@[win(host,@"RoomCast"),win(studio,@"RoomCast • Studio - Google Chrome"),
                       win(browser,@"My ordinary window"),win(safari,nil),win(unnamed,nil)];
    NSSet *allowed=[NSSet setWithArray:eligibleApps(candidates,windows,ok)];
    assert(allowed.count==3);
    assert([allowed containsObject:browser] && [allowed containsObject:safari] && [allowed containsObject:finder]);
    assert(!eligibleApps(@[browser],@[],ok)); // No Equibop process
    assert(!eligibleApps(@[app(6,RCEquibop,@"Equibop"),browser],@[],ok));
    assert(!eligibleApps(@[host],@[],ok)); // Empty list must not become a raw display
    assert(!eligibleApps(@[host,studio],@[win(nil,@"RoomCast Live")],ok));
    assert(!eligibleApps(@[host,browser],@[win(app(3,@"org.equicord.equibop",@"Equibop"),@"Other")],ok));
    assert(!eligibleApps(@[host,browser,app(3,@"local.roomcast.studio",@"Hidden")],@[],ok));
    assert(!eligibleApps(@[host,browser],@[win(browser,@"RoomCast • Private controls")],ok));
    assert(!eligibleApps(@[host,browser],@[win(browser,@"RoomCast Live — Google Chrome")],ok));
    assert(!studioTitle(@"Writing about RoomCast"));
}

static void testFramePolicy(void) {
    assert(classifyFrame(@[@{SCStreamFrameInfoStatus:@(SCFrameStatusStarted)}],NO)==RCIdle);
    assert(classifyFrame(@[@{SCStreamFrameInfoStatus:@(SCFrameStatusComplete)}],NO)==RCIdle);
    assert(classifyFrame(@[@{SCStreamFrameInfoStatus:@(SCFrameStatusBlank)}],NO)==RCClear);
    assert(classifyFrame(@[@{SCStreamFrameInfoStatus:@(SCFrameStatusSuspended)}],NO)==RCClear);
    assert(classifyFrame(nil,YES)==RCPrivacy);
    assert(classifyFrame(@[@{}],YES)==RCPrivacy);
    assert(classifyFrame(@[@{SCStreamFrameInfoStatus:@(SCFrameStatusComplete)}],YES)==RCImage);
    assert(classifyFrame(@[@{SCStreamFrameInfoStatus:@(SCFrameStatusStarted)}],YES)==RCImage);
    assert(classifyFrame(@[@{SCStreamFrameInfoStatus:@(SCFrameStatusIdle)}],YES)==RCIdle);
    assert(classifyFrame(@[@{SCStreamFrameInfoStatus:@(SCFrameStatusBlank)}],YES)==RCClear);
    assert(classifyFrame(@[@{SCStreamFrameInfoStatus:@(SCFrameStatusSuspended)}],YES)==RCClear);
    assert(classifyFrame(@[@{SCStreamFrameInfoStatus:@(SCFrameStatusStopped)}],YES)==RCEnd);
    assert(classifyFrame(@[@{SCStreamFrameInfoStatus:@999}],YES)==RCPrivacy);
    assert(!overlayPresent(nil));
    assert(!overlayPresent([NSValue valueWithRect:NSZeroRect]));
    assert(!overlayPresent(CFBridgingRelease(CGRectCreateDictionaryRepresentation(CGRectNull))));
    assert(!overlayPresent(@{@"X":@(INFINITY),@"Y":@(INFINITY),@"Width":@0,@"Height":@0}));
    assert(overlayPresent(@{@"X":@(INFINITY),@"Y":@(INFINITY),@"Width":@15,@"Height":@10}));
    assert(overlayPresent([NSValue valueWithRect:NSMakeRect(10,15,0,0)]));
    assert(overlayPresent([NSValue valueWithRect:NSMakeRect(0,0,1920,1080)]));
    assert(overlayPresent(@{}));
    assert(overlayPresent(@0));
    if (@available(macOS 14.2,*)) {
        for (id val in @[(id)CFBridgingRelease(CGRectCreateDictionaryRepresentation(CGRectMake(0,0,1440,900))),
                         (id)CFBridgingRelease(CGRectCreateDictionaryRepresentation(CGRectMake(7,30,200,100))),@{}]) {
            NSDictionary *d=@{SCStreamFrameInfoStatus:@(SCFrameStatusComplete),SCStreamFrameInfoPresenterOverlayContentRect:val};
            assert(classifyFrame(@[d],YES)==RCPrivacy);
        }
    }
}

static void testEncoderAndPipe(void) {
    CVPixelBufferRef pixel=NULL;
    assert(CVPixelBufferCreate(NULL,64,48,kCVPixelFormatType_32BGRA,NULL,&pixel)==kCVReturnSuccess);
    CVPixelBufferLockBaseAddress(pixel,0);
    for (int y=0;y<48;y++) {
        uint8_t *row=(uint8_t *)CVPixelBufferGetBaseAddress(pixel)+y*CVPixelBufferGetBytesPerRow(pixel);
        for (int x=0;x<64;x++) {
            row[4*x]=x*3; row[4*x+1]=y*4; row[4*x+2]=255; row[4*x+3]=255;
        }
    }
    CVPixelBufferUnlockBaseAddress(pixel,0);
    CGColorSpaceRef colors=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CIContext *context=[CIContext contextWithOptions:@{kCIContextUseSoftwareRenderer:@YES}];
    assert(!encodeFrame(context,NULL,colors));
    NSData *jpg=encodeFrame(context,pixel,colors);
    CVPixelBufferRelease(pixel); CGColorSpaceRelease(colors);
    assert(jpg.length>32 && jpg.length<4096);
    const uint8_t *bytes=jpg.bytes;
    assert(bytes[0]==255 && bytes[1]==216 && bytes[jpg.length-2]==255 && bytes[jpg.length-1]==217);
    CGImageSourceRef src=CGImageSourceCreateWithData((__bridge CFDataRef)jpg,NULL);
    assert(src);
    CGImageRef decoded=CGImageSourceCreateImageAtIndex(src,0,NULL);
    assert(decoded && CGImageGetWidth(decoded)==64 && CGImageGetHeight(decoded)==48);
    CGImageRelease(decoded); CFRelease(src);
    int fds[2]; assert(pipe(fds)==0);
    assert(!packet(fds[1],NSData.data,NO));
    assert(!packet(fds[1],jpg,YES));
    assert(packet(fds[1],nil,NO));
    assert(packet(fds[1],jpg,NO));
    assert(packet(fds[1],nil,YES));
    uint32_t n=1; assert(read(fds[0],&n,4)==4 && n==0);
    assert(read(fds[0],&n,4)==4 && ntohl(n)==jpg.length);
    uint8_t body[4096];
    assert(read(fds[0],body,jpg.length)==(ssize_t)jpg.length);
    assert(!memcmp(jpg.bytes,body,jpg.length));
    assert(read(fds[0],&n,4)==4 && n==UINT32_MAX);
    close(fds[0]); signal(SIGPIPE,SIG_IGN);
    assert(!packet(fds[1],nil,NO)); close(fds[1]);
}

int main(void) {
    @autoreleasepool {
        testIDs(); testPolicy(); testFramePolicy(); testEncoderAndPipe();
        puts("PASS · Display ID and dimensions, fixture app exclusions, overlay/blank handling, JPEG round trip and framed pipe");
    }
    return 0;
}
