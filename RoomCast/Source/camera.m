// Feeds the rendered room to OBS's signed camera extension. OBS itself never runs.
// stdin: uint32 length, type (0 avcC, 1 frame), H.264 payload. stdout: one status line.
#import <AVFoundation/AVFoundation.h>
#import <CoreMediaIO/CMIOHardware.h>
#import <Foundation/Foundation.h>
#import <VideoToolbox/VideoToolbox.h>
#include <arpa/inet.h>
#include <signal.h>
#include <unistd.h>

enum { RCWidth=1920, RCHeight=1080, RCMaxPacket=8<<20 };
static CMVideoFormatDescriptionRef encoded;
static VTDecompressionSessionRef decoder;

static int say(const char *status, int code) {
    printf("%s\n",status);
    fflush(stdout);
    return code;
}

#ifdef ROOMCAST_CAMERA_TEST
void deliver(CVPixelBufferRef image);
static void closeCamera(void) {}
#else
static CMIODeviceID device;
static CMIOStreamID sink;
static CMSimpleQueueRef queue;
static CMVideoFormatDescriptionRef raw;

static NSData *property(CMIOObjectID object, CMIOObjectPropertySelector selector) {
    CMIOObjectPropertyAddress at={selector,kCMIOObjectPropertyScopeGlobal,kCMIOObjectPropertyElementMain};
    UInt32 size=0,used=0;
    if (CMIOObjectGetPropertyDataSize(object,&at,0,NULL,&size) || !size) return nil;
    NSMutableData *data=[NSMutableData dataWithLength:size];
    if (CMIOObjectGetPropertyData(object,&at,0,NULL,size,&used,data.mutableBytes)) return nil;
    data.length=used;
    return data;
}

static BOOL findCamera(void) {
    NSData *devices=property(kCMIOObjectSystemObject,kCMIOHardwarePropertyDevices);
    const CMIODeviceID *ids=devices.bytes;
    for (NSUInteger i=0;i<devices.length/sizeof(*ids);i++) {
        NSData *name=property(ids[i],kCMIODevicePropertyDeviceUID);
        if (name.length!=sizeof(CFStringRef)) continue;
        NSString *uid=CFBridgingRelease(*(const CFStringRef *)name.bytes);
        // OBSCameraDeviceUUID in OBS's mac-virtualcam plugin.
        if ([uid caseInsensitiveCompare:@"7626645E-4425-469E-9D8B-97E0FA59AC75"]!=NSOrderedSame) continue;
        NSData *streams=property(ids[i],kCMIODevicePropertyStreams);
        // The extension publishes its source first and the sink second.
        if (streams.length<2*sizeof(CMIOStreamID)) return NO;
        device=ids[i];
        sink=((const CMIOStreamID *)streams.bytes)[1];
        return YES;
    }
    return NO;
}

static void drained(CMIOStreamID stream, void *token, void *context) { (void)stream; (void)token; (void)context; }

static BOOL openCamera(void) {
    if (!queue && (CMIOStreamCopyBufferQueue(sink,drained,NULL,&queue) || !queue)) return NO;
    return CMIODeviceStartStream(device,sink)==noErr;
}

static void closeCamera(void) { CMIODeviceStopStream(device,sink); }

static void deliver(CVPixelBufferRef image) {
    if (!raw && CMVideoFormatDescriptionCreateForImageBuffer(NULL,image,&raw)) return;
    CMSampleTimingInfo timing={kCMTimeInvalid,CMClockGetTime(CMClockGetHostTimeClock()),kCMTimeInvalid};
    CMSampleBufferRef sample=NULL;
    if (CMSampleBufferCreateReadyWithImageBuffer(NULL,image,raw,&timing,&sample)) return;
    // The camera releases queued samples. A full queue means this frame is late.
    if (CMSimpleQueueEnqueue(queue,sample)) CFRelease(sample);
}
#endif

static void decoded(void *context, void *frame, OSStatus status, VTDecodeInfoFlags flags,
                    CVImageBufferRef image, CMTime at, CMTime duration) {
    (void)context; (void)frame; (void)flags; (void)at; (void)duration;
    if (status || !image) return;
    // OBS sends untagged pixels. Video colour tags would make some apps brighten the room.
    CVBufferRemoveAllAttachments(image);
    deliver(image);
}

static BOOL configure(NSData *avcC) {
    CMVideoFormatDescriptionRef next=NULL;
    NSDictionary *extensions=@{(__bridge NSString *)kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms:@{@"avcC":avcC}};
    if (CMVideoFormatDescriptionCreate(NULL,kCMVideoCodecType_H264,RCWidth,RCHeight,(__bridge CFDictionaryRef)extensions,&next)) return NO;
    if (decoder) { VTDecompressionSessionInvalidate(decoder); CFRelease(decoder); decoder=NULL; }
    if (encoded) CFRelease(encoded);
    encoded=next;
    // The extension's single format is 1080p BGRA.
    NSDictionary *pixels=@{(__bridge NSString *)kCVPixelBufferPixelFormatTypeKey:@(kCVPixelFormatType_32BGRA),
        (__bridge NSString *)kCVPixelBufferWidthKey:@(RCWidth),(__bridge NSString *)kCVPixelBufferHeightKey:@(RCHeight),
        (__bridge NSString *)kCVPixelBufferIOSurfacePropertiesKey:@{}};
    VTDecompressionOutputCallbackRecord output={decoded,NULL};
    return !VTDecompressionSessionCreate(NULL,encoded,NULL,(__bridge CFDictionaryRef)pixels,&output,&decoder);
}

static BOOL decode(NSData *data) {
    if (!decoder) return NO;
    CMBlockBufferRef block=NULL;
    CMSampleBufferRef sample=NULL;
    size_t size=data.length;
    BOOL ok=!CMBlockBufferCreateWithMemoryBlock(NULL,NULL,size,NULL,NULL,0,size,kCMBlockBufferAssureMemoryNowFlag,&block) &&
        !CMBlockBufferReplaceDataBytes(data.bytes,block,0,size) &&
        !CMSampleBufferCreateReady(NULL,block,encoded,1,0,NULL,1,&size,&sample) &&
        !VTDecompressionSessionDecodeFrame(decoder,sample,0,NULL,NULL);
    if (sample) CFRelease(sample);
    if (block) CFRelease(block);
    return ok;
}

static BOOL readAll(void *into, size_t size) { return fread(into,1,size,stdin)==size; }

// Returns when RoomCast closes the pipe, which also happens if it crashes.
static int receive(void) {
    uint32_t header;
    while (readAll(&header,sizeof(header))) {
        @autoreleasepool {
            uint32_t size=ntohl(header);
            uint8_t type;
            if (size<2 || size>RCMaxPacket || !readAll(&type,1)) return 1;
            NSMutableData *data=[NSMutableData dataWithLength:size-1];
            if (!readAll(data.mutableBytes,data.length)) return 1;
            if (type==0 ? !configure(data) : !decode(data)) return 1;
        }
    }
    return 0;
}

int cameraMain(void) {
    @autoreleasepool {
        signal(SIGPIPE,SIG_IGN);
#ifndef ROOMCAST_CAMERA_TEST
        if (!findCamera())
            return say([NSFileManager.defaultManager fileExistsAtPath:@"/Applications/OBS.app"] ? "approve" : "install",3);
        if (!openCamera()) {
            dispatch_semaphore_t answered=dispatch_semaphore_create(0);
            __block BOOL allowed=NO;
            [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL granted) {
                allowed=granted;
                dispatch_semaphore_signal(answered);
            }];
            dispatch_semaphore_wait(answered,DISPATCH_TIME_FOREVER);
            if (!allowed) return say("denied",4);
            if (!openCamera()) return say("failed",1);
        }
#endif
        say("live",0);
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE,0),^{
            int code=receive();
            if (decoder) VTDecompressionSessionWaitForAsynchronousFrames(decoder);
            closeCamera();
            exit(code);
        });
        CFRunLoopRun();
        // Without run loop sources, keep the process alive for the reader.
        dispatch_main();
    }
}
