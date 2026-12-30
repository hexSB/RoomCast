// Native full displays only. A saved choice names the monitor's device
// interface, never the current primary screen, ordinal or desktop rectangle.
#include <vector>

struct Display {
    wstring device,key;
    int width,height;
};
static std::vector<Display> displays() {
    std::vector<Display> list;
    DISPLAY_DEVICEW adapter{},panel{};
    adapter.cb=panel.cb=sizeof(DISPLAY_DEVICEW);
    for (DWORD i=0;EnumDisplayDevicesW(nullptr,i,&adapter,0);++i) {
        if (!(adapter.StateFlags&DISPLAY_DEVICE_ATTACHED_TO_DESKTOP)) continue;
        DEVMODEW mode{};
        mode.dmSize=sizeof(mode);
        if (!EnumDisplaySettingsW(adapter.DeviceName,ENUM_CURRENT_SETTINGS,&mode) ||
            !mode.dmPelsWidth || !mode.dmPelsHeight) continue;
        for (DWORD j=0;EnumDisplayDevicesW(adapter.DeviceName,j,&panel,EDD_GET_DEVICE_INTERFACE_NAME);++j) {
            if (!(panel.StateFlags&DISPLAY_DEVICE_ACTIVE) || !*panel.DeviceID) continue;
            // Encode the UTF-16 path without embedding device text in JSON.
            wstring key;
            for (const wchar_t *p=panel.DeviceID;*p;++p)
                for (int bit=12;bit>=0;bit-=4) key+=L"0123456789ABCDEF"[(*p>>bit)&15];
            list.push_back({adapter.DeviceName,key,(int)mode.dmPelsWidth,(int)mode.dmPelsHeight});
        }
    }
    return list;
}

static const UINT DisplayMessage=WM_APP+2;
struct DisplayFeed {
    Display display;
    int slot=0,request=0,width=0,height=0;
    HANDLE stop=nullptr,next=nullptr,thread=nullptr;
    ICoreWebView2SharedBuffer *buffer=nullptr;
    BYTE *pixels=nullptr;
};
static DisplayFeed feeds[16];

static DWORD WINAPI grabDisplay(void *arg) {
    auto &f=*(DisplayFeed *)arg;
    // Bind the DC to this adapter. Never crop whatever happens to occupy
    // the old screen coordinates after a monitor is unplugged.
    HDC screen=CreateDCW(f.display.device.c_str(),f.display.device.c_str(),nullptr,nullptr);
    HDC memory=screen?CreateCompatibleDC(screen):nullptr;
    BITMAPINFO info{};
    info.bmiHeader={sizeof(BITMAPINFOHEADER),f.width,-f.height,1,32,BI_RGB,0,0,0,0,0};
    void *bits=nullptr;
    HBITMAP image=memory?CreateDIBSection(screen,&info,DIB_RGB_COLORS,&bits,nullptr,0):nullptr;
    HGDIOBJ old=image?SelectObject(memory,image):nullptr;
    HANDLE events[]={f.stop,f.next};
    if (old) {
        SetStretchBltMode(memory,HALFTONE);
        SetBrushOrgEx(memory,0,0,nullptr);
        while (WaitForMultipleObjects(2,events,FALSE,10000)==WAIT_OBJECT_0+1) {
            if (!StretchBlt(memory,0,0,f.width,f.height,screen,0,0,f.display.width,f.display.height,SRCCOPY|CAPTUREBLT)
                || !GdiFlush()) break;
            auto src=(BYTE *)bits;
            for (int i=0;i<f.width*f.height*4;i+=4) {
                f.pixels[i]=src[i+2];f.pixels[i+1]=src[i+1];f.pixels[i+2]=src[i];f.pixels[i+3]=255;
            }
            // No new frame until the page consumes this one.
            PostMessageW(studio.handle,DisplayMessage,f.slot,f.request);
        }
        SelectObject(memory,old);
    }
    if (image) DeleteObject(image);
    if (memory) DeleteDC(memory);
    if (screen) DeleteDC(screen);
    PostMessageW(studio.handle,DisplayMessage,f.slot,-f.request);
    return 0;
}

static void stopDisplay(DisplayFeed &f,bool notify) {
    if (!f.request) return;
    if (f.thread) {
        SetEvent(f.stop);
        WaitForSingleObject(f.thread,INFINITE);
        CloseHandle(f.thread);
    }
    if (f.next) CloseHandle(f.next);
    if (f.stop) CloseHandle(f.stop);
    unshare(f.buffer);
    if (notify) post(L"{\"type\":\"display-ended\",\"request\":"+std::to_wstring(f.request)+L"}");
    f={};
}
static void stopDisplays(bool notify) {
    for (auto &f:feeds) stopDisplay(f,notify);
}

static void displayMessage(const wstring &type,const wstring &json) {
    if (type==L"display-list") {
        wstring items;
        int n=0;
        for (auto &d:displays()) {
            if (n) items+=L",";
            items+=L"{\"name\":\"Display "+std::to_wstring(++n)+L"\",\"key\":\""+d.key+
                L"\",\"width\":"+std::to_wstring(d.width)+L",\"height\":"+std::to_wstring(d.height)+L"}";
        }
        return post(L"{\"type\":\"display-list\",\"items\":["+items+L"]}");
    }
    int slot=(int)number(json,L"slot"),request=(int)number(json,L"request");
    if (slot<0 || slot>=16 || request<=0) return;
    auto &f=feeds[slot];
    if (type==L"display-next" && request==f.request) { SetEvent(f.next); return; }
    if (type==L"display-stop" && request==f.request) return stopDisplay(f,false);
    if (type!=L"display-start") return;
    stopDisplay(f,true);
    f.slot=slot;f.request=request;
    const wchar_t *start=field(json,L"key");
    if (*start!=L'"') return stopDisplay(f,true);
    wstring key(start+1,wcscspn(start+1,L"\""));
    for (auto &d:displays()) if (d.key==key) {
        if (!f.display.key.empty()) return stopDisplay(f,true);
        f.display=d;
    }
    if (f.display.key.empty()) return stopDisplay(f,true);
    double scale=std::min({1.,1440./f.display.width,900./f.display.height});
    f.width=std::max(1,(int)(f.display.width*scale));
    f.height=std::max(1,(int)(f.display.height*scale));
    wstring info=L"{\"name\":\"display\",\"request\":"+std::to_wstring(request)+
        L",\"width\":"+std::to_wstring(f.width)+L",\"height\":"+std::to_wstring(f.height)+L"}";
    f.pixels=share(f.width*f.height*4,info.c_str(),&f.buffer);
    f.stop=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    f.next=CreateEventW(nullptr,FALSE,TRUE,nullptr);
    if (f.pixels && f.stop && f.next) f.thread=CreateThread(nullptr,0,grabDisplay,&f,0,nullptr);
    if (!f.thread) stopDisplay(f,true);
}
