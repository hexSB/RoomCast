// RoomCast's short-lived, single-display helper. stdout is a private, framed pipe.
// No desktop enumeration, permission check or prompt runs when this file is loaded.
#import <Cocoa/Cocoa.h>
#import <ColorSync/ColorSync.h>
#import <CoreImage/CoreImage.h>
#import <ImageIO/ImageIO.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <unistd.h>

enum { RCFailure=1, RCUsage=2, RCDenied=3, RCUnsafe=4, RCGone=5 };
static NSString *const RCEquibop=@"org.equicord.equibop";

static CGDirectDisplayID displayNumber(const char *p) {
    if (!p || *p<'1' || *p>'9') return 0;
    uint32_t id=0;
    for (; *p; ++p) {
        if (*p<'0' || *p>'9') return 0;
        uint32_t digit=(uint32_t)(*p-'0');
        if (id>(UINT32_MAX-digit)/10) return 0;
        id=id*10+digit;
    }
    return id;
}

static CGSize fitVideo(CGSize display) {
    if (!isfinite(display.width) || !isfinite(display.height) || display.width<2 || display.height<2)
        return CGSizeZero;
    double scale=fmin(1,fmin(1440/display.width,900/display.height));
    return CGSizeMake(2*floor(display.width*scale/2),2*floor(display.height*scale/2));
}

static NSDictionary *screenEntry(CGDirectDisplayID number, NSString *label, CGSize size, NSUInteger order, BOOL builtIn) {
    if (!number || CGSizeEqualToSize(fitVideo(size),CGSizeZero)) return nil;
    NSString *clean=[[label componentsSeparatedByCharactersInSet:NSCharacterSet.controlCharacterSet]
                     componentsJoinedByString:@" "];
    if (clean.length>65) clean=[clean substringWithRange:[clean rangeOfComposedCharacterSequencesForRange:NSMakeRange(0,65)]];
    NSString *name=[NSString stringWithFormat:@"%lu · %@",(unsigned long)order,clean.length?clean:@"Display"];
    return @{@"id":@(number).stringValue,@"name":name,@"builtIn":@(builtIn),
             @"width":@(llround(size.width)),@"height":@(llround(size.height))};
}

static BOOL sendBytes(int fd, const void *data, size_t count) {
    const uint8_t *p=data;
    while (count) {
        ssize_t n=write(fd,p,count);
        if (n>0) { p+=n; count-=n; continue; }
        if (n<0 && errno==EINTR) continue;
        if (n<0 && (errno==EAGAIN || errno==EWOULDBLOCK)) {
            struct pollfd writable={fd,POLLOUT,0};
            if (poll(&writable,1,450)>0 && writable.revents==POLLOUT) continue;
        }
        return NO;
    }
    return YES;
}

static BOOL packet(int fd, NSData *jpeg, BOOL clear) {
    if (jpeg && (clear || !jpeg.length || jpeg.length>=UINT32_MAX)) return NO;
    uint32_t header=htonl(clear ? UINT32_MAX : (uint32_t)jpeg.length);
    return sendBytes(fd,&header,sizeof(header)) && (!jpeg || sendBytes(fd,jpeg.bytes,jpeg.length));
}

static BOOL privateApp(NSString *bundle,NSString *name) {
    if (!bundle.length || !name.length) return YES;
    NSString *identity=[NSString stringWithFormat:@"%@ %@",bundle.lowercaseString,name.lowercaseString];
    static NSArray *blocked;
    static dispatch_once_t once;
    dispatch_once(&once,^{
        blocked=@[@"equibop",@"equicord",@"roomcast",@"discord",@"vesktop",@"vencord",
                  @"zoom.us",@"us.zoom",@"zoom workplace",@"facetime",@"photo booth",@"photobooth",
                  @"quicktime",@"camera",@"webcam",@"continuitycapture",@"obsproject",@"obs studio",
                  @"streamlabs",@"streamyard",@"camo studio",@"reincubate",@"ecamm",@"elgato",
                  @"presenteroverlay",@"easyeffects",@"mmhmm",@"capto",@"manycam",@"logitune",
                  @"logioptions",@"logitech",@"cleanshot",@"screencapture",@"screenflow",
                  @"webex",@"slack",@"skype",@"teams",@"msteams",@"google meet",@"meet.google",
                  @"gomeet",@"meeting",@"jitsi",@"whatsapp",@"telegram",@"signal-desktop",@"loom",
                  @"screenstudio",@"screen studio",@"descript",@"riverside",@"around.co",@"krisp",
                  @"notificationcenter",@"controlcenter",@"loginwindow",@"screensaver",@"windowmanager"];
    });
    for (NSString *entry in blocked) if ([identity containsString:entry]) return YES;
    return [name.lowercaseString isEqual:@"obs"] || [name.lowercaseString isEqual:@"zoom"] ||
           [name.lowercaseString isEqual:@"signal"];
}

// Only fixed RoomCast labels are compared. Neither titles nor app identities go on the wire.
static BOOL studioTitle(NSString *title) {
    if (!title.length) return NO;
    for (NSString *label in @[@"RoomCast • Studio",@"RoomCast • Private controls",@"RoomCast Live",
                              @"RoomCast render",@"RoomCast private controls",@"RoomCast"]) {
        if ([title isEqual:label] || [title hasPrefix:[label stringByAppendingString:@" - "]] ||
            [title hasPrefix:[label stringByAppendingString:@" — "]] ||
            [title hasPrefix:[label stringByAppendingString:@" – "]]) return YES;
    }
    return NO;
}

// A positive application snapshot avoids automatically including future apps.
// Equibop stays outside the app list. Only the requesting window is added below.
static BOOL sameApplication(SCRunningApplication *a,NSRunningApplication *live) {
    if (!live || live.terminated || live.processIdentifier!=a.processID ||
        ![live.bundleIdentifier isEqual:a.bundleIdentifier]) return NO;
    // A hidden Equibop menu-bar host may be an accessory. It is never included.
    return live.activationPolicy==NSApplicationActivationPolicyRegular ||
           [a.bundleIdentifier.lowercaseString isEqual:RCEquibop];
}

typedef BOOL (^RCMatchesRunningProcess)(SCRunningApplication *);
static NSArray<SCRunningApplication *> *eligibleApps(NSArray<SCRunningApplication *> *apps,
                                                      NSArray<SCWindow *> *windows,
                                                      RCMatchesRunningProcess matches) {
    NSMutableSet *denied=[NSMutableSet set];
    NSMutableDictionary *approved=[NSMutableDictionary dictionary];
    BOOL host=NO;
    for (SCRunningApplication *app in apps) {
        pid_t pid=app.processID;
        if (pid<=0) continue;
        NSString *bundle=app.bundleIdentifier.lowercaseString;
        if ([bundle isEqual:RCEquibop] && matches(app)) host=YES;
        if (privateApp(bundle,app.applicationName) || !matches(app)) {
            [denied addObject:@(pid)];
            continue;
        }
        if (approved[@(pid)]) [denied addObject:@(pid)];
        approved[@(pid)]=app;
    }
    if (!host) return nil;
    for (SCWindow *w in windows) {
        SCRunningApplication *owner=w.owningApplication;
        if (!owner || owner.processID<=0) {
            if (studioTitle(w.title)) return nil;
            continue;
        }
        NSNumber *pid=@(owner.processID);
        SCRunningApplication *app=approved[pid];
        if (!app) continue;
        if (![owner.bundleIdentifier isEqual:app.bundleIdentifier] ||
            privateApp(owner.bundleIdentifier,owner.applicationName) || studioTitle(w.title))
            [denied addObject:pid];
    }
    [approved removeObjectsForKeys:denied.allObjects];
    return approved.count ? approved.allValues : nil;
}

// ScreenCaptureKit adds exceptions owned by excluded apps. Never add a
// window based on its title alone, or include the whole Electron process.
static NSArray<SCWindow *> *hostWindows(NSArray<SCWindow *> *windows, uint32_t pid,
                                        CGWindowID windowID, RCMatchesRunningProcess matches) {
    if (!pid || !windowID) return @[];
    for (SCWindow *window in windows) {
        if (window.windowID!=windowID) continue;
        SCRunningApplication *owner=window.owningApplication;
        if (owner.processID>0 && (uint32_t)owner.processID==pid &&
            [owner.bundleIdentifier.lowercaseString isEqual:RCEquibop] &&
            matches(owner) && !studioTitle(window.title)) return @[window];
        break;
    }
    return @[];
}

static BOOL overlayPresent(id value) {
    if (!value) return NO;
    CGRect r;
    if ([value isKindOfClass:NSDictionary.class]) {
        if (!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)value,&r)) return YES;
    } else if ([value isKindOfClass:NSValue.class] && !strcmp([value objCType],@encode(CGRect))) {
        [value getValue:&r size:sizeof(r)];
    } else return YES;
    // ScreenCaptureKit uses CGRectNull for no overlay on this Mac. A
    // positive area, malformed rectangle or unknown sentinel stays blocked.
    if (r.size.width!=0 || r.size.height!=0) return YES;
    return !(CGPointEqualToPoint(r.origin,CGPointZero) ||
             (r.origin.x==CGRectNull.origin.x && r.origin.y==CGRectNull.origin.y));
}

typedef NS_ENUM(NSInteger, RCFrame) { RCIdle, RCImage, RCClear, RCEnd, RCPrivacy };
static RCFrame classifyFrame(NSArray *attachments, BOOL ready) {
    if (attachments.count!=1 || ![attachments.firstObject isKindOfClass:NSDictionary.class]) return RCPrivacy;
    NSDictionary *info=attachments.firstObject;
    if (@available(macOS 14.2,*)) {
        if (overlayPresent(info[SCStreamFrameInfoPresenterOverlayContentRect])) return RCPrivacy;
    }
    NSNumber *status=info[SCStreamFrameInfoStatus];
    if (![status isKindOfClass:NSNumber.class]) return RCPrivacy;
    switch ((SCFrameStatus)status.integerValue) {
        case SCFrameStatusComplete: case SCFrameStatusStarted:return ready ? RCImage : RCIdle;
        case SCFrameStatusIdle:return RCIdle;
        case SCFrameStatusBlank: case SCFrameStatusSuspended:return RCClear;
        case SCFrameStatusStopped:return RCEnd;
        default:return RCPrivacy;
    }
}

static NSData *encodeFrame(CIContext *context, CVPixelBufferRef pixel, CGColorSpaceRef space) {
    if (!pixel || CVPixelBufferGetPixelFormatType(pixel)!=kCVPixelFormatType_32BGRA ||
        CVPixelBufferGetWidth(pixel)>1440 || CVPixelBufferGetHeight(pixel)>900) return nil;
    CIImage *input=[CIImage imageWithCVPixelBuffer:pixel];
    CIImage *matte=[[CIImage imageWithColor:[CIColor colorWithRed:.09 green:.13 blue:.20 alpha:1]]
                    imageByCroppingToRect:input.extent];
    CIImage *opaque=[[input imageByCompositingOverImage:matte] imageBySettingProperties:@{}];
    return [context JPEGRepresentationOfImage:opaque colorSpace:space
                                      options:@{(__bridge NSString *)kCGImageDestinationLossyCompressionQuality:@.78}];
}

#ifndef ROOMCAST_MONITOR_SYNTHETIC

// A display number may belong to a different monitor after reconnecting.
static NSString *displayKey(CGDirectDisplayID number) {
    CFUUIDRef uuid=CGDisplayCreateUUIDFromDisplayID(number);
    if (!uuid) return nil;
    NSString *key=CFBridgingRelease(CFUUIDCreateString(NULL,uuid));
    CFRelease(uuid);
    return key;
}

static int listDisplays(void) {
    NSMutableArray *items=[NSMutableArray array];
    NSMutableSet *seen=[NSMutableSet set];
    for (NSScreen *s in NSScreen.screens) {
        unsigned number=[s.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
        if ([seen containsObject:@(number)]) continue;
        NSDictionary *d=screenEntry(number,s.localizedName,[s convertRectToBacking:s.frame].size,
                                    items.count+1,CGDisplayIsBuiltin(number)!=0);
        if (d) {
            NSMutableDictionary *item=d.mutableCopy;
            item[@"key"]=displayKey(number) ?: @"";
            [items addObject:item];
            [seen addObject:@(number)];
        }
    }
    NSData *json=[NSJSONSerialization dataWithJSONObject:items options:0 error:nil];
    return json && sendBytes(STDOUT_FILENO,json.bytes,json.length) && sendBytes(STDOUT_FILENO,"\n",1) ? 0 : RCFailure;
}

static BOOL validSession(void) {
    NSDictionary *session=CFBridgingRelease(CGSessionCopyCurrentDictionary());
    return [session[(__bridge NSString *)kCGSessionOnConsoleKey] boolValue] &&
           [session[(__bridge NSString *)kCGSessionLoginDoneKey] boolValue] &&
           ![session[@"CGSSessionScreenIsLocked"] boolValue];
}

static BOOL activeDisplay(CGDirectDisplayID d) {
    return CGDisplayIsOnline(d) && CGDisplayIsActive(d) && !CGDisplayIsAsleep(d);
}

static int captureError(NSError *error) {
    switch (error.code) {
        case SCStreamErrorUserDeclined: case SCStreamErrorMissingEntitlements:
        case SCStreamErrorUserStopped:return RCDenied;
        case SCStreamErrorNoCaptureSource: case SCStreamErrorNoDisplayList:return RCGone;
        default:return RCFailure;
    }
}

static void endOnSignal(int signo) { (void)signo; _exit(0); }

@interface RCMonitor : NSObject <SCStreamOutput,SCStreamDelegate> {
    dispatch_queue_t _frames;
    dispatch_source_t _heartbeat;
    dispatch_source_t _input;
    SCStream *_capture;
    CIContext *_encoder;
    CGColorSpaceRef _space;
    CGDirectDisplayID _display;
    uint64_t _lastPacket;
    BOOL _inactive;
    BOOL _includesChrome;
    BOOL _standalone;
    NSString *_key;
}
- (void)begin:(CGDirectDisplayID)display key:(NSString *)key standalone:(BOOL)standalone;
- (void)finish:(int)reason;
@end

static void displayChanged(CGDirectDisplayID d,CGDisplayChangeSummaryFlags flags,void *user) {
    (void)d; (void)flags;
    [(__bridge RCMonitor *)user finish:RCGone];
}

@implementation RCMonitor

- (void)finish:(int)reason {
    // The relay revokes the feed on EOF and sends the terminal reason. A clear
    // packet here would hide the actual failure behind a transient pause.
    _exit(reason);
}

- (void)publish:(NSData *)jpeg clear:(BOOL)clear {
    if (!packet(STDOUT_FILENO,jpeg,clear)) _exit(0);
    _lastPacket=clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
}

- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)buffer ofType:(SCStreamOutputType)type {
    @autoreleasepool {
        if (type!=SCStreamOutputTypeScreen) return;
        if (!buffer || !CMSampleBufferIsValid(buffer)) { [self finish:RCUnsafe]; return; }
        CVPixelBufferRef image=CMSampleBufferGetImageBuffer(buffer);
        RCFrame action=classifyFrame((__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(buffer,false),
                                     image && CMSampleBufferDataIsReady(buffer));
        switch (action) {
            case RCPrivacy:[self finish:RCUnsafe]; return;
            case RCEnd:[self finish:RCFailure]; return;
            case RCIdle:return;
            case RCClear:[self publish:nil clear:YES]; return;
            case RCImage:break;
        }
        if (!validSession()) { [self finish:RCUnsafe]; return; }
        if (!activeDisplay(_display)) { [self finish:RCGone]; return; }
        if (_inactive) return;
        NSData *jpeg=encodeFrame(_encoder,image,_space);
        if (!jpeg.length) { [self finish:RCFailure]; return; }
        [self publish:jpeg clear:NO];
    }
}

- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
    [self finish:captureError(error)];
}

- (void)outputVideoEffectDidStartForStream:(SCStream *)stream { [self finish:RCUnsafe]; }
- (void)streamDidBecomeInactive:(SCStream *)stream {
    dispatch_async(_frames,^{
        self->_inactive=YES;
        [self publish:nil clear:YES];
    });
}

- (void)streamDidBecomeActive:(SCStream *)stream {
    dispatch_async(_frames,^{ self->_inactive=NO; });
}

- (void)startWithContent:(SCShareableContent *)content {
    SCDisplay *target=nil;
    for (SCDisplay *display in content.displays) if (display.displayID==_display) {
        if (target) { [self finish:RCGone]; return; }
        target=display;
    }
    if (!target || !activeDisplay(_display)) { [self finish:RCGone]; return; }
    if (_key && ![_key isEqual:displayKey(_display)]) { [self finish:RCGone]; return; }
    SCContentFilter *filter;
    if (_standalone) {
        // A standalone share is a full display, just like the browser picker.
        NSMutableArray *omit=[NSMutableArray array];
        for (SCWindow *w in content.windows) if (studioTitle(w.title)) [omit addObject:w];
        filter=[[SCContentFilter alloc] initWithDisplay:target excludingWindows:omit];
        if (!filter) { [self finish:RCUnsafe]; return; }
    } else {
        RCMatchesRunningProcess matches=^BOOL(SCRunningApplication *app) {
            NSRunningApplication *live=[NSRunningApplication runningApplicationWithProcessIdentifier:app.processID];
            return sameApplication(app,live);
        };
        NSArray<SCRunningApplication *> *allowed=eligibleApps(content.applications,content.windows,matches);
        NSArray<SCWindow *> *host=hostWindows(content.windows,displayNumber(getenv("ROOMCAST_EQUIBOP_PID")),
                                            displayNumber(getenv("ROOMCAST_EQUIBOP_WINDOW")),matches);
        if (!allowed.count) { [self finish:RCUnsafe]; return; }
        for (SCRunningApplication *app in allowed)
            if ([app.bundleIdentifier.lowercaseString isEqual:@"com.google.chrome"]) _includesChrome=YES;
        filter=[[SCContentFilter alloc] initWithDisplay:target includingApplications:allowed exceptingWindows:host];
        if (!filter) { [self finish:RCUnsafe]; return; }
        if (@available(macOS 14.2,*)) filter.includeMenuBar=NO;
        if (@available(macOS 15.2,*)) {
            if (!filter.includedApplications.count) { [self finish:RCUnsafe]; return; }
            for (SCRunningApplication *e in filter.includedApplications) {
                BOOL exact=NO;
                for (SCRunningApplication *app in allowed) {
                    if (app.processID==e.processID && [app.bundleIdentifier isEqual:e.bundleIdentifier]) { exact=YES; break; }
                }
                if (!exact) { [self finish:RCUnsafe]; return; }
            }
        }
    }
    CGSize pixels=fitVideo(CGSizeMake(target.width,target.height));
    if (pixels.width<2 || pixels.height<2) { [self finish:RCGone]; return; }
    SCStreamConfiguration *config=[SCStreamConfiguration new];
    config.width=(size_t)pixels.width; config.height=(size_t)pixels.height;
    config.pixelFormat=kCVPixelFormatType_32BGRA;
    config.colorSpaceName=kCGColorSpaceSRGB;
    config.minimumFrameInterval=CMTimeMake(1,15);
    config.queueDepth=3; config.showsCursor=YES;
    config.capturesAudio=NO;
    if (@available(macOS 15.0,*)) config.captureMicrophone=NO;
    if (@available(macOS 14.2,*)) config.includeChildWindows=NO;
    if (@available(macOS 14.0,*)) {
        config.preservesAspectRatio=YES;
        config.presenterOverlayPrivacyAlertSetting=SCPresenterOverlayAlertSettingAlways;
    }
    _space=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    _encoder=[CIContext contextWithOptions:@{kCIContextCacheIntermediates:@NO}];
    if (!_space || !_encoder) { [self finish:RCFailure]; return; }
    _capture=[[SCStream alloc] initWithFilter:filter configuration:config delegate:self];
    NSError *err=nil;
    if (![_capture addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:_frames error:&err]) {
        [self finish:captureError(err)]; return;
    }
    [_capture startCaptureWithCompletionHandler:^(NSError *error) {
        if (error) { [self finish:captureError(error)]; return; }
        dispatch_source_set_timer(self->_heartbeat,dispatch_time(DISPATCH_TIME_NOW,NSEC_PER_SEC),NSEC_PER_SEC,50*NSEC_PER_MSEC);
    }];
}

- (void)begin:(CGDirectDisplayID)d key:(NSString *)key standalone:(BOOL)standalone {
    _standalone=standalone;
    _key=key;
    _display=d;
    _frames=dispatch_queue_create("local.roomcast.monitor",DISPATCH_QUEUE_SERIAL);
    _input=dispatch_source_create(DISPATCH_SOURCE_TYPE_READ,STDIN_FILENO,0,dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0));
    dispatch_source_set_event_handler(_input,^{ _exit(0); });
    dispatch_resume(_input);
    _heartbeat=dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER,0,0,_frames);
    dispatch_source_set_event_handler(_heartbeat,^{
        @autoreleasepool {
            if (!CGPreflightScreenCaptureAccess()) { [self finish:RCDenied]; return; }
            if (!activeDisplay(d)) { [self finish:RCGone]; return; }
            if (!validSession()) { [self finish:RCUnsafe]; return; }
            if (clock_gettime_nsec_np(CLOCK_UPTIME_RAW)-self->_lastPacket>=900*NSEC_PER_MSEC)
                [self publish:nil clear:NO];
        }
    });
    dispatch_source_set_timer(_heartbeat,DISPATCH_TIME_FOREVER,NSEC_PER_SEC,0);
    dispatch_resume(_heartbeat);
    if (CGDisplayRegisterReconfigurationCallback(displayChanged,(__bridge void *)self)!=kCGErrorSuccess) {
        [self finish:RCUnsafe]; return;
    }
    NSNotificationCenter *workspace=NSWorkspace.sharedWorkspace.notificationCenter;
    for (NSString *event in @[NSWorkspaceSessionDidResignActiveNotification, NSWorkspaceWillSleepNotification,
                             NSWorkspaceScreensDidSleepNotification])
        [workspace addObserverForName:event object:nil queue:nil usingBlock:^(NSNotification *note){ [self finish:RCUnsafe]; }];
    [NSDistributedNotificationCenter.defaultCenter addObserverForName:@"com.apple.screenIsLocked" object:nil queue:nil
        usingBlock:^(NSNotification *note){ [self finish:RCUnsafe]; }];
    [workspace addObserverForName:NSWorkspaceDidTerminateApplicationNotification object:nil queue:nil usingBlock:^(NSNotification *note) {
        NSRunningApplication *app=note.userInfo[NSWorkspaceApplicationKey];
        if (!self->_standalone && [app.bundleIdentifier.lowercaseString isEqual:RCEquibop]) [self finish:RCUnsafe];
    }];
    [workspace addObserverForName:NSWorkspaceDidLaunchApplicationNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        NSRunningApplication *app=note.userInfo[NSWorkspaceApplicationKey];
        if (self->_includesChrome && [app.bundleIdentifier.lowercaseString isEqual:@"com.google.chrome"]) [self finish:RCUnsafe];
    }];
    if (!CGPreflightScreenCaptureAccess() && !CGRequestScreenCaptureAccess()) { [self finish:RCDenied]; return; }
    [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:NO
        completionHandler:^(SCShareableContent *content,NSError *error) {
            dispatch_async(dispatch_get_main_queue(),^{
                if (error || !content) { [self finish:captureError(error)]; return; }
                [self startWithContent:content];
            });
        }];
}
@end

int monitorMain(int argc,const char **argv) {
    @autoreleasepool {
        signal(SIGPIPE,SIG_IGN);
        if (argc==2 && !strcmp(argv[1],"--monitor-list")) return listDisplays();
        BOOL standalone=argc==4 && !strcmp(argv[1],"--studio-display");
        if (!standalone && ((argc!=3 && argc!=4) || strcmp(argv[1],"--monitor-stream"))) return RCUsage;
        CGDirectDisplayID id=displayNumber(argv[2]);
        if (!id) return RCUsage;
        NSString *key=argc==4 ? [NSString stringWithUTF8String:argv[3]] : nil;
        if (argc==4 && ![key isEqual:displayKey(id)]) return RCGone;
        signal(SIGTERM,endOnSignal);
        struct pollfd p={STDIN_FILENO,POLLIN,0};
        if (poll(&p,1,0)!=0) return 0;
        int flags=fcntl(STDOUT_FILENO,F_GETFL);
        if (flags<0 || fcntl(STDOUT_FILENO,F_SETFL,flags|O_NONBLOCK)<0) return RCFailure;
        if (!activeDisplay(id)) return RCGone;
        if (!validSession()) return RCUnsafe;
        // Sonoma 14.0 and 14.1 have Presenter Overlay but lack per-frame metadata.
        if (@available(macOS 14.2,*)) { }
        else if (@available(macOS 14.0,*)) return RCUnsafe;
        if (!standalone && ![NSRunningApplication runningApplicationsWithBundleIdentifier:RCEquibop].count) return RCUnsafe;
        RCMonitor *monitor=[RCMonitor new];
        [monitor begin:id key:key standalone:standalone];
        CFRunLoopRun();
        return RCFailure;
    }
}
#endif
