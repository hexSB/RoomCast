"""Run the two physical sources concurrently through a copy of the installed local relay.
The temporary helper is restricted to the generated window process before compilation.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
from contextlib import contextmanager, ExitStack
from http.client import HTTPConnection
from io import BytesIO
from PIL import Image
import json,plistlib,re,shutil,subprocess,struct,time

panels=r'''
#import <Cocoa/Cocoa.h>
int main(void){
 @autoreleasepool{
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
    NSArray *screens=NSScreen.screens;
    if(screens.count!=2)return 2;
    NSMutableArray *windows=[NSMutableArray new];
    for (int i=0;i<2;i++){
        NSRect r=[(NSScreen *)screens[i] frame];
        NSWindow *panel=[[NSWindow alloc] initWithContentRect:NSMakeRect(r.origin.x+70,r.origin.y+70,170,110)
          styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
        panel.opaque=YES;
        panel.hasShadow=NO;
        unsigned display=[[(NSScreen *)screens[i] deviceDescription][@"NSScreenNumber"] unsignedIntValue];
        panel.backgroundColor=!CGDisplayIsBuiltin(display)?[NSColor colorWithSRGBRed:1 green:.57 blue:.02 alpha:1]:
                                [NSColor colorWithSRGBRed:.03 green:.84 blue:.66 alpha:1];
        panel.ignoresMouseEvents=YES;
        panel.level=NSNormalWindowLevel-1;
        [panel orderBack:nil];
        [panel display];
        [windows addObject:panel];
    }
    [NSApp finishLaunching];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,32*NSEC_PER_SEC),dispatch_get_global_queue(0,0),^{_exit(36);});
    CFRunLoopRun();
 }
}
'''
@contextmanager
def child(exe,*args):
    p=subprocess.Popen([exe,*args],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
    try:yield p
    finally:
        p.stdin.close()
        if not args:p.terminate()
        try:p.wait(timeout=3)
        except subprocess.TimeoutExpired:p.kill();p.wait()
        p.stdout.close()

def receive(res,i):
    for _ in range(5):
        n,=struct.unpack(">I",res.read(4))
        if not n:continue
        assert n<8*1024*1024,("Unexpected terminal status",n)
        image=Image.open(BytesIO(res.read(n)))
        pixels=list(image.convert('RGB').resize((160,90)).getdata())
        counts=[sum(r<65 and g>158 and b>119 for r,g,b in pixels),sum(r>193 and 76<g<185 and b<65 for r,g,b in pixels)]
        if counts[i]>4 and not counts[1-i]:return image.size
    raise AssertionError("Test pattern missing")

def relay(app):
    with child(app,'--equibop') as server,ExitStack() as stack:
        keys=json.loads(server.stdout.readline())
        host="127.0.0.1:"+str(keys["port"])
        tokens={}
        def request(path,role=None,expected=200):
            conn=HTTPConnection(host,timeout=8)
            stack.callback(conn.close)
            headers={'X-RoomCast-Session':keys['ticket']}
            if role:
                headers.update({'Origin':'http://'+host,'Sec-Fetch-Site':'same-origin','X-RoomCast-Monitor':tokens[role]})
            else:headers.update({'Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'})
            conn.request("POST" if role else "GET",('/monitors/' if role else '/')+path,headers=headers)
            result=conn.getresponse()
            assert result.status==expected,(path.split('/')[0],result.status)
            return result
        for role in ('control','clean'):
            tokens[role]=re.search(r'name="roomcast-monitor" content="([^"]+)"',request(role).read().decode()).group(1)
        displays=json.load(request('list','control'))
        displays.sort(key=lambda d:not d['builtIn'])
        assert [d['builtIn'] for d in displays]==[True,False]
        for i,d in enumerate(displays):request('preview/'+str(1-i)+'/'+d['id'],'control',403).read()
        feeds=[request('preview/'+str(i)+'/'+d['id'],'control') for i,d in enumerate(displays)]
        ids=[f.getheader('x-roomcast-feed') for f in feeds]
        size=[receive(f,i) for i,f in enumerate(feeds)]
        for k in ids:request('live/'+k,'clean',403).read()
        for k in ids:request('show/'+k,'control',204).read()
        outputs=[request('live/'+k,'clean') for k in ids]
        shown=[receive(f,i) for i,f in enumerate(outputs)]
        assert shown==size and len(set(ids))==2
        for k in ids:
            request('hide/'+k,'control',204).read()
            request('live/'+k,'clean',403).read()
            request('stop/'+k,'control',204).read()
        print('PASS simultaneous physical displays, generated test patches only, private previews, separate publication, hide and stop',size)

def test(root,restricted):
    assert 'CGRequestScreenCaptureAccess' not in restricted
    assert restricted.count('includingApplications:')==1 and 'includingApplications:@[only]' in restricted
    assert 'excludingApplications:' not in restricted and 'excludingWindows:' not in restricted
    assert 'config.showsCursor=NO' in restricted and restricted.count('getpid()')==3
    def compile_app(name,source,extra=()):
        project=folder/(name+'.app')/'Contents'
        (project/'MacOS').mkdir(parents=True)
        (project/'Info.plist').write_bytes(plistlib.dumps(dict(CFBundleIdentifier='local.test.'+name,CFBundleName=name,CFBundleExecutable=name,CFBundlePackageType='APPL')))
        exe=project/'MacOS'/name
        src=folder/(name+'.m');src.write_text(source)
        args=['clang','-mmacosx-version-min=13.0','-Os','-fobjc-arc',src,*extra,'-o',exe]
        for f in ['Cocoa','CoreGraphics','ColorSync','CoreMedia','CoreImage','CoreVideo','ScreenCaptureKit','ImageIO']:
            args+=['-framework',f]
        subprocess.run(args,check=True)
        return exe
    with TemporaryDirectory() as tmp:
        folder=Path(tmp)
        with child(compile_app('DeskPixels',panels)) as window:
            exe=compile_app('RoomCast',restricted.replace('getpid()',str(window.pid))+'\nint trackMain(void){return 1;} int cameraMain(void){return 1;}',[root/'activity.c',root/'launch.m'])
            resources=exe.parents[1]/'Resources'
            (resources/'Studio').mkdir(parents=True)
            installed=root.parent/'RoomCast.app'/'Contents'/'Resources'
            for f in ['server.cjs','monitor-service.cjs','room-service.cjs','Studio/index.html','Studio/clean.html']:
                shutil.copyfile(installed/f,resources/f)
            time.sleep(.55)
            assert window.poll() is None
            relay(exe)
