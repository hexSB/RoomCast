"""Check the native stream against an isolated test app. No real app is included.
No permission prompt, no disk output, no camera and no regular desktop pixels.
Requires Equibop to be running and an existing screen capture grant.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import plistlib,subprocess,sys
root=Path(__file__).resolve().parents[1]
source=(root/'monitor.m').read_text()
def replace(before,after):
    global source
    assert source.count(before)==1,before
    source=source.replace(before,after)
replace('!CGPreflightScreenCaptureAccess() && !CGRequestScreenCaptureAccess()', '!CGPreflightScreenCaptureAccess()')
replace('config.showsCursor=YES;', 'config.showsCursor=NO;')
replace('filter=[[SCContentFilter alloc] initWithDisplay:target excludingWindows:omit];','[self finish:RCUnsafe]; return;')
# Restrict the production allowlist further. Do not create a stream for any
# other application, even if many normal applications would be eligible.
replace('filter=[[SCContentFilter alloc] initWithDisplay:target includingApplications:allowed exceptingWindows:host];', '''
    SCRunningApplication *only=nil;
    for (SCRunningApplication *a in allowed) {
        if (a.processID==getpid() && [a.bundleIdentifier isEqual:@"local.test.DeskPixels"]) only=a;
    }
    if(!only) {fprintf(stderr,"Generated process unavailable\\n");_exit(27);}
    allowed=@[only];
    filter=[[SCContentFilter alloc] initWithDisplay:target includingApplications:@[only] exceptingWindows:@[]];
    if (@available(macOS 15.2,*)) {
        if(filter.includedApplications.count!=1||filter.includedApplications[0].processID!=getpid()) _exit(28);
        for(SCWindow *w in filter.includedWindows) if(w.owningApplication.processID!=getpid()) _exit(29);
    } else _exit(30);
''')
replace('if (!allowed.count) { [self finish:RCUnsafe]; return; }','if (!allowed.count) { fprintf(stderr,"No verified apps\\n");_exit(26); }')
restricted=source
replace('if (!packet(STDOUT_FILENO,jpeg,clear)) _exit(0);','''
    if(clear){fprintf(stderr,"Cleared\\n");_exit(31);}
    if(jpeg.length){
        CGImageSourceRef file=CGImageSourceCreateWithData((__bridge CFDataRef)jpeg,NULL);
        if(!file)_exit(34);
        CGImageRef image=CGImageSourceCreateImageAtIndex(file,0,NULL);
        if (!image)_exit(35);
        unsigned char sample[160*90*4]={0};
        CGContextRef canvas=CGBitmapContextCreate(sample,160,90,8,640,_space,(CGBitmapInfo)kCGImageAlphaPremultipliedLast);
        CGContextDrawImage(canvas,CGRectMake(0,0,160,90),image);
        int teal=0;
        for(int i=0;i<160*90*4;i+=4) if(sample[i]<65 && sample[i+1]>158 && sample[i+2]>119)teal++;
        if(teal>4){fprintf(stderr,"PASS test app only, one generated patch verified, JPEG %zux%zu\\n",CGImageGetWidth(image),CGImageGetHeight(image));_exit(0);}
        fprintf(stderr,"No test patch\\n");
        CGContextRelease(canvas);CGImageRelease(image);CFRelease(file);
    }
''')
assert 'CGRequestScreenCaptureAccess' not in source and source.count('includingApplications:')==1 and 'includingApplications:@[only]' in source
assert 'excludingApplications:' not in source and 'excludingWindows:' not in source
source=source.replace('[self finish:RCUnsafe]',r'[self finish:(fprintf(stderr,"Filter check L%d\n",__LINE__),RCUnsafe)]')
source=source.replace('return RCUnsafe;',r'return (fprintf(stderr,"Setup L%d\n",__LINE__),RCUnsafe);')
source=source.replace('return RCPrivacy;',r'return (fprintf(stderr,"Frame check L%d\n",__LINE__),RCPrivacy);')
source=source.replace('if (overlayPresent(info[SCStreamFrameInfoPresenterOverlayContentRect]))',r'if (overlayPresent(info[SCStreamFrameInfoPresenterOverlayContentRect])) NSLog(@"overlay check %@",info[SCStreamFrameInfoPresenterOverlayContentRect]); if (overlayPresent(info[SCStreamFrameInfoPresenterOverlayContentRect]))')
source+=r'''
static NSWindow *panel;
int main(int argc,const char **argv){
 @autoreleasepool{
    if(!CGPreflightScreenCaptureAccess()){fprintf(stderr,"Existing permission unavailable\n");return 22;}
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
    NSArray *screens=NSScreen.screens;
    int index=atoi(argv[1]);
    if(index<0||index>=screens.count)return 23;
    NSScreen *s=screens[index];
    unsigned display=[s.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
    NSRect r=s.frame;
    panel=[[NSWindow alloc] initWithContentRect:NSMakeRect(r.origin.x+80,r.origin.y+85,192,120)
      styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
    panel.opaque=YES;
    panel.hasShadow=NO;
    panel.backgroundColor=[NSColor colorWithSRGBRed:.03 green:.84 blue:.66 alpha:1.0];
    panel.ignoresMouseEvents=YES;
    panel.level=NSNormalWindowLevel-1;
    [panel orderBack:nil];
    [panel display];
    [NSApp finishLaunching];
    CFRunLoopRunInMode(kCFRunLoopDefaultMode,.68,false);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,6*NSEC_PER_SEC),dispatch_get_global_queue(0,0),^{_exit(36);});
    char number[14];snprintf(number,sizeof(number),"%u",display);
    const char *args[]={"DeskPixels","--monitor-stream",number};
    return monitorMain(3,args);
 }
}
'''
if sys.argv[1:]==['--relay']:
    from relay_probe import test
    test(root, restricted)
    sys.exit(0)

with TemporaryDirectory() as tmp:
    project=Path(tmp)/'DeskPixels.app/Contents'
    (project/'MacOS').mkdir(parents=True)
    (project/'Info.plist').write_bytes(plistlib.dumps(dict(CFBundleIdentifier='local.test.DeskPixels',CFBundleName='DeskPixels',CFBundleExecutable='DeskPixels',CFBundlePackageType='APPL')))
    exe=project/'MacOS'/'DeskPixels'
    src=Path(tmp)/'probe.m';src.write_text(source)
    args=['clang','-mmacosx-version-min=13.0','-Os','-fobjc-arc',src,'-o',exe]
    for framework in ['Cocoa','CoreGraphics','ColorSync','CoreMedia','CoreImage','CoreVideo','ScreenCaptureKit','ImageIO']:
        args+=['-framework',framework]
    subprocess.run(args,check=True)
    result=0
    for index in (0,1):
        with subprocess.Popen([exe,str(index)],stdin=subprocess.PIPE,stdout=subprocess.DEVNULL) as test:
            code=test.wait(timeout=9)
            print('Monitor',index+1,'status',code,flush=True)
            if code:result=code
    sys.exit(result)
